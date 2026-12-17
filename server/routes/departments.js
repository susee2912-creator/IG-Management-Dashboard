import express from 'express';
import {
  authenticate,
  authorizeDepartmentAccess,
  authorizeRoles,
  userHasDepartmentAccess,
} from '../middleware/auth.js';
import { Department } from '../models/Department.js';
import { recordAudit } from '../services/auditService.js';

const router = express.Router();

router.use(authenticate);

router.get('/', async (req, res, next) => {
  try {
    const allDepartments = await Department.find().sort({ code: 1 });
    const permitted = allDepartments.filter((dept) =>
      userHasDepartmentAccess(req.user, dept.id, 'read'),
    );
    return res.json({ departments: permitted });
  } catch (err) {
    return next(err);
  }
});

router.post('/', authorizeRoles('super_admin'), async (req, res, next) => {
  try {
    const { name, shortName, code, description, csvFormatName } = req.body || {};
    if (!name?.trim()) {
      return res.status(400).json({ error: 'Department name is required.' });
    }

    const slugBase = name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    const id = slugBase || `dept-${Date.now()}`;

    const existing = await Department.findOne({ id });
    if (existing) {
      return res.status(409).json({ error: `Department "${id}" already exists.` });
    }

    const count = await Department.countDocuments();
    const dept = await Department.create({
      id,
      name: name.trim(),
      shortName: shortName?.trim() || name.trim(),
      code: code?.trim() || `DEPT-0${count + 1}`,
      route: `/${id}`,
      icon: 'Building2',
      csvFormatName: csvFormatName?.trim() || `${name.trim()} CSV`,
      description: description?.trim() || '',
      enabled: true,
    });

    await recordAudit({
      action: 'CREATE_DEPARTMENT',
      departmentId: dept.id,
      targetType: 'Department',
      targetId: dept.id,
      summary: `Created department ${dept.name} (${dept.code})`,
      user: req.user,
    });

    return res.status(201).json({ department: dept });
  } catch (err) {
    return next(err);
  }
});

router.patch('/:departmentId', authorizeRoles('super_admin'), async (req, res, next) => {
  try {
    const { departmentId } = req.params;
    const dept = await Department.findOne({ id: departmentId });
    if (!dept) {
      return res.status(404).json({ error: 'Department not found.' });
    }

    const { name, shortName, code, description, enabled, csvFormatName, csvMapping } =
      req.body || {};

    if (name !== undefined && name.trim()) dept.name = name.trim();
    if (shortName !== undefined && shortName.trim()) dept.shortName = shortName.trim();
    if (code !== undefined && code.trim()) dept.code = code.trim();
    if (description !== undefined) dept.description = String(description).trim();
    if (typeof enabled === 'boolean') dept.enabled = enabled;
    if (csvFormatName !== undefined && csvFormatName.trim()) {
      dept.csvFormatName = csvFormatName.trim();
    }
    if (csvMapping && typeof csvMapping === 'object') {
      dept.csvMapping = {
        ...dept.csvMapping.toObject(),
        ...csvMapping,
      };
    }

    await dept.save();

    await recordAudit({
      action: 'UPDATE_DEPARTMENT',
      departmentId: dept.id,
      targetType: 'Department',
      targetId: dept.id,
      summary: `Updated department configuration for ${dept.name}`,
      details: { enabled: dept.enabled, name: dept.name, code: dept.code },
      user: req.user,
    });

    return res.json({ department: dept });
  } catch (err) {
    return next(err);
  }
});

router.put(
  '/:departmentId/mapping',
  authorizeRoles('super_admin', 'department_staff'),
  authorizeDepartmentAccess('write'),
  async (req, res, next) => {
    try {
      const { departmentId } = req.params;
      const dept = await Department.findOne({ id: departmentId });
      if (!dept) {
        return res.status(404).json({ error: 'Department not found.' });
      }

      const incoming = req.body?.csvMapping || req.body || {};
      dept.csvMapping = {
        dateColumn: String(incoming.dateColumn || ''),
        primaryKeyColumn: String(incoming.primaryKeyColumn || ''),
        categoryColumn: String(incoming.categoryColumn || ''),
        statusColumn: String(incoming.statusColumn || ''),
        locationColumn: String(incoming.locationColumn || ''),
        quantityColumn: String(incoming.quantityColumn || ''),
        amountColumn: String(incoming.amountColumn || ''),
        secondaryMetricColumn: String(incoming.secondaryMetricColumn || ''),
        secondaryMetricLabel:
          String(incoming.secondaryMetricLabel || '').trim() || 'Secondary Metric',
        duplicateKeyColumns: Array.isArray(incoming.duplicateKeyColumns)
          ? incoming.duplicateKeyColumns.map((c) => String(c))
          : [],
      };

      await dept.save();

      await recordAudit({
        action: 'UPDATE_MAPPING',
        departmentId: dept.id,
        targetType: 'Department',
        targetId: dept.id,
        summary: `Updated CSV column mapping for ${dept.name}`,
        details: dept.csvMapping,
        user: req.user,
      });

      return res.json({ department: dept });
    } catch (err) {
      return next(err);
    }
  },
);

export default router;
