import fs from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import express from 'express';
import mongoose from 'mongoose';
import { APP_ENV, MONGODB_URI_PROD, STORAGE_BASE_DIR } from '../config/env.js';
import { authenticate, authorizeRoles } from '../middleware/auth.js';
import { AuditLog } from '../models/AuditLog.js';
import { CsvUpload } from '../models/CsvUpload.js';
import { Department } from '../models/Department.js';
import { DepartmentRecord } from '../models/DepartmentRecord.js';
import { User, USER_ROLES } from '../models/User.js';
import { recordAudit } from '../services/auditService.js';

const router = express.Router();

router.use(authenticate, authorizeRoles('super_admin'));

function extractDbNameFromUri(uri) {
  try {
    const withoutQuery = uri.split('?')[0];
    const parts = withoutQuery.split('/');
    return parts[parts.length - 1] || '';
  } catch {
    return '';
  }
}

router.get('/system', async (_req, res, next) => {
  try {
    const [usersCount, departmentsCount, recordsCount, uploadsCount, auditCount] =
      await Promise.all([
        User.countDocuments(),
        Department.countDocuments(),
        DepartmentRecord.countDocuments({ environment: APP_ENV }),
        CsvUpload.countDocuments({ environment: APP_ENV }),
        AuditLog.countDocuments({ environment: APP_ENV }),
      ]);

    return res.json({
      appEnv: APP_ENV,
      dbName: mongoose.connection.name || null,
      counts: {
        users: usersCount,
        departments: departmentsCount,
        records: recordsCount,
        uploads: uploadsCount,
        auditLogs: auditCount,
      },
      canClearTestData: APP_ENV === 'test',
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/users', async (_req, res, next) => {
  try {
    const users = await User.find().sort({ createdAt: -1 });
    return res.json({ users: users.map((u) => u.toJSON()) });
  } catch (err) {
    return next(err);
  }
});

router.post('/users', async (req, res, next) => {
  try {
    const { name, email, password, role, assignedDepartments } = req.body || {};

    if (!name?.trim() || !email?.trim() || !password || !role) {
      return res.status(400).json({
        error: 'Name, email, password, and role are required.',
      });
    }

    if (!USER_ROLES.includes(role)) {
      return res.status(400).json({ error: 'Invalid role specified.' });
    }

    if (String(password).length < 8) {
      return res.status(400).json({
        error: 'Password must be at least 8 characters long.',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(409).json({ error: 'A user with this email already exists.' });
    }

    const departments =
      role === 'super_admin'
        ? ['*']
        : Array.isArray(assignedDepartments)
          ? assignedDepartments.map((d) => String(d).trim()).filter(Boolean)
          : [];

    if (role === 'department_staff' && departments.length === 0) {
      return res.status(400).json({
        error: 'Department Staff/Manager accounts must be assigned at least one department.',
      });
    }

    const passwordHash = await bcrypt.hash(String(password), 12);
    const created = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role,
      assignedDepartments: departments,
      isActive: true,
      createdBy: req.user._id,
    });

    await recordAudit({
      action: 'CREATE_USER',
      targetType: 'User',
      targetId: created._id,
      summary: `Created user ${created.email} with role ${created.role}`,
      details: {
        role: created.role,
        assignedDepartments: created.assignedDepartments,
      },
      user: req.user,
    });

    return res.status(201).json({ user: created.toJSON() });
  } catch (err) {
    return next(err);
  }
});

router.patch('/users/:userId', async (req, res, next) => {
  try {
    const { userId } = req.params;
    const target = await User.findById(userId);
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const { name, role, assignedDepartments, isActive, password } = req.body || {};

    if (role !== undefined && !USER_ROLES.includes(role)) {
      return res.status(400).json({ error: 'Invalid role specified.' });
    }

    // Prevent removing/deactivating the last active Super Admin
    const nextRole = role ?? target.role;
    const nextActive = typeof isActive === 'boolean' ? isActive : target.isActive;
    if (target.role === 'super_admin' && (nextRole !== 'super_admin' || !nextActive)) {
      const otherActiveAdmins = await User.countDocuments({
        _id: { $ne: target._id },
        role: 'super_admin',
        isActive: true,
      });
      if (otherActiveAdmins === 0) {
        return res.status(400).json({
          error: 'Cannot deactivate or demote the last active Super Admin account.',
        });
      }
    }

    if (name !== undefined && name.trim()) target.name = name.trim();
    if (role !== undefined) target.role = role;
    if (typeof isActive === 'boolean') target.isActive = isActive;

    if (target.role === 'super_admin') {
      target.assignedDepartments = ['*'];
    } else if (Array.isArray(assignedDepartments)) {
      const cleanDepts = assignedDepartments.map((d) => String(d).trim()).filter(Boolean);
      if (target.role === 'department_staff' && cleanDepts.length === 0) {
        return res.status(400).json({
          error: 'Department Staff/Manager must have at least one assigned department.',
        });
      }
      target.assignedDepartments = cleanDepts;
    }

    if (password !== undefined && String(password).length > 0) {
      if (String(password).length < 8) {
        return res.status(400).json({
          error: 'Password must be at least 8 characters long.',
        });
      }
      target.passwordHash = await bcrypt.hash(String(password), 12);
    }

    await target.save();

    await recordAudit({
      action: 'UPDATE_USER',
      targetType: 'User',
      targetId: target._id,
      summary: `Updated user ${target.email} (${target.role}, ${target.isActive ? 'Active' : 'Inactive'})`,
      details: {
        role: target.role,
        assignedDepartments: target.assignedDepartments,
        isActive: target.isActive,
      },
      user: req.user,
    });

    return res.json({ user: target.toJSON() });
  } catch (err) {
    return next(err);
  }
});

router.get('/audit-logs', async (req, res, next) => {
  try {
    const { action, departmentId, search, limit = 100 } = req.query;
    const query = { environment: APP_ENV };
    if (action && action !== 'all') query.action = action;
    if (departmentId && departmentId !== 'all') query.departmentId = departmentId;
    if (search && search.trim()) {
      const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [
        { summary: regex },
        { performedByName: regex },
        { performedByEmail: regex },
      ];
    }

    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const logs = await AuditLog.find(query)
      .sort({ createdAt: -1 })
      .limit(safeLimit);

    return res.json({ logs });
  } catch (err) {
    return next(err);
  }
});

router.post('/clear-test-data', async (req, res, next) => {
  try {
    if (APP_ENV !== 'test') {
      return res.status(403).json({
        error: 'Test data cleanup is strictly prohibited in production environment.',
      });
    }

    const prodDbName = extractDbNameFromUri(MONGODB_URI_PROD);
    if (prodDbName && mongoose.connection.name === prodDbName) {
      return res.status(403).json({
        error: 'Safety lock triggered: active database matches production database name.',
      });
    }

    const { confirmPhrase } = req.body || {};
    if (confirmPhrase !== 'CLEAR TEST DATA') {
      return res.status(400).json({
        error: 'Please enter the exact confirmation phrase: CLEAR TEST DATA',
      });
    }

    const [deletedRecords, deletedUploads, deletedLogs] = await Promise.all([
      DepartmentRecord.deleteMany({ environment: 'test' }),
      CsvUpload.deleteMany({ environment: 'test' }),
      AuditLog.deleteMany({ environment: 'test' }),
    ]);

    // Remove preserved test CSV files only under storage/test
    await fs.rm(STORAGE_BASE_DIR, { recursive: true, force: true });
    await fs.mkdir(STORAGE_BASE_DIR, { recursive: true });

    await recordAudit({
      action: 'CLEAR_TEST_DATA',
      summary: `Cleared TEST database records (${deletedRecords.deletedCount} records, ${deletedUploads.deletedCount} uploads, ${deletedLogs.deletedCount} prior logs)`,
      details: {
        deletedRecords: deletedRecords.deletedCount,
        deletedUploads: deletedUploads.deletedCount,
        deletedLogs: deletedLogs.deletedCount,
      },
      user: req.user,
    });

    return res.json({
      message: 'Test environment records, uploads, and test CSV files cleared.',
      deletedRecords: deletedRecords.deletedCount,
      deletedUploads: deletedUploads.deletedCount,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
