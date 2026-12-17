import bcrypt from 'bcryptjs';
import express from 'express';
import { APP_ENV } from '../config/env.js';
import { authenticate, signToken } from '../middleware/auth.js';
import { Department } from '../models/Department.js';
import { User } from '../models/User.js';
import { ensureDefaultDepartments, recordAudit } from '../services/auditService.js';

const router = express.Router();

router.get('/status', async (_req, res, next) => {
  try {
    const userCount = await User.countDocuments();
    return res.json({
      initialized: userCount > 0,
      appEnv: APP_ENV,
    });
  } catch (err) {
    return next(err);
  }
});

// One-time bootstrap endpoint: only allowed when zero users exist in the database.
router.post('/setup', async (req, res, next) => {
  try {
    const existingCount = await User.countDocuments();
    if (existingCount > 0) {
      return res.status(403).json({
        error: 'System is already initialized. Ask a Super Admin to create additional accounts.',
      });
    }

    const { name, email, password } = req.body || {};
    if (!name?.trim() || !email?.trim() || !password) {
      return res.status(400).json({
        error: 'Name, email, and password are required.',
      });
    }

    if (String(password).length < 8) {
      return res.status(400).json({
        error: 'Password must be at least 8 characters long.',
      });
    }

    await ensureDefaultDepartments();

    const passwordHash = await bcrypt.hash(String(password), 12);
    const user = await User.create({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      passwordHash,
      role: 'super_admin',
      assignedDepartments: ['*'],
      isActive: true,
      lastLoginAt: new Date(),
    });

    await recordAudit({
      action: 'SETUP_ADMIN',
      targetType: 'User',
      targetId: user._id,
      summary: `Initial Super Admin account created (${user.email})`,
      user,
    });

    const token = signToken(user);
    return res.status(201).json({
      token,
      user: user.toJSON(),
      appEnv: APP_ENV,
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email?.trim() || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() });
    if (!user || !user.isActive) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const matches = await bcrypt.compare(String(password), user.passwordHash);
    if (!matches) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    user.lastLoginAt = new Date();
    await user.save();

    await recordAudit({
      action: 'LOGIN',
      targetType: 'User',
      targetId: user._id,
      summary: `User signed in (${user.email})`,
      user,
    });

    const token = signToken(user);
    return res.json({
      token,
      user: user.toJSON(),
      appEnv: APP_ENV,
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/me', authenticate, async (req, res, next) => {
  try {
    const departments = await Department.find().sort({ code: 1 });
    return res.json({
      user: req.user.toJSON(),
      appEnv: APP_ENV,
      departmentsCount: departments.length,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
