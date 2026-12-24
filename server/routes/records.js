import express from 'express';
import { APP_ENV } from '../config/env.js';
import {
  authenticate,
  authorizeDepartmentAccess,
  authorizeRoles,
} from '../middleware/auth.js';
import { CsvUpload } from '../models/CsvUpload.js';
import { Department } from '../models/Department.js';
import { DepartmentRecord } from '../models/DepartmentRecord.js';
import { recordAudit } from '../services/auditService.js';
import { buildCanonicalFields, computeRowHash } from '../services/csvService.js';
import {
  buildDepartmentAnalytics,
  resolveDateWindow,
} from '../services/dashboardService.js';

const router = express.Router({ mergeParams: true });

router.use(authenticate);

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getSortableTimestamp(value) {
  if (!value) return -Infinity;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? -Infinity : ms;
}

router.get(
  '/:departmentId/dashboard',
  authorizeDepartmentAccess('read'),
  async (req, res, next) => {
    try {
      const { departmentId } = req.params;
      const {
        dateRange = 'all',
        startDate,
        endDate,
        search = '',
        status = 'all',
        category = 'all',
        location = 'all',
        page = 1,
        limit = 50,
      } = req.query;

      const department = await Department.findOne({ id: departmentId });
      if (!department) {
        return res.status(404).json({ error: 'Department not found.' });
      }

      const baseQuery = { departmentId, environment: APP_ENV };
      const dateWindow = resolveDateWindow(dateRange, startDate, endDate);
      if (dateWindow) {
        baseQuery.recordDate = dateWindow;
      }

      // Sort in Node.js after lean fetch so large departments (e.g., 28k+ Logistics rows)
      // cannot trigger MongoDB's 32 MB unindexed in-memory sort limit (code 292).
      const dateFilteredRecords = await DepartmentRecord.find(baseQuery).lean();
      dateFilteredRecords.sort((a, b) => {
        const aRec = getSortableTimestamp(a.recordDate);
        const bRec = getSortableTimestamp(b.recordDate);
        if (bRec !== aRec) return bRec > aRec ? 1 : -1;
        const aCreated = getSortableTimestamp(a.createdAt);
        const bCreated = getSortableTimestamp(b.createdAt);
        if (bCreated !== aCreated) return bCreated > aCreated ? 1 : -1;
        return 0;
      });

      const statusOptions = Array.from(
        new Set(
          dateFilteredRecords
            .map((r) => r.canonical?.status)
            .filter(Boolean),
        ),
      ).sort();

      const categoryOptions = Array.from(
        new Set(
          dateFilteredRecords
            .map((r) => r.canonical?.category)
            .filter(Boolean),
        ),
      ).sort();

      const locationOptions = Array.from(
        new Set(
          dateFilteredRecords
            .map((r) => r.canonical?.location)
            .filter(Boolean),
        ),
      ).sort();

      const searchLower = search.trim().toLowerCase();
      const filteredRecords = dateFilteredRecords.filter((rec) => {
        if (status !== 'all' && rec.canonical?.status !== status) return false;
        if (category !== 'all' && rec.canonical?.category !== category) return false;
        if (location !== 'all' && rec.canonical?.location !== location) return false;

        if (!searchLower) return true;
        const dataValues = Object.values(rec.data || {});
        return dataValues.some(
          (val) => val !== null && val !== undefined && String(val).toLowerCase().includes(searchLower),
        );
      });

      const analytics = buildDepartmentAnalytics(filteredRecords, department);

      const pageNum = Math.max(Number(page) || 1, 1);
      const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 200);
      const startIdx = (pageNum - 1) * pageSize;
      const pagedRecords = filteredRecords.slice(startIdx, startIdx + pageSize);

      const recentUploads = await CsvUpload.find({
        departmentId,
        environment: APP_ENV,
      })
        .sort({ createdAt: -1 })
        .limit(5);

      return res.json({
        department,
        analytics,
        filters: {
          statusOptions,
          categoryOptions,
          locationOptions,
        },
        pagination: {
          page: pageNum,
          limit: pageSize,
          total: filteredRecords.length,
          totalPages: Math.max(Math.ceil(filteredRecords.length / pageSize), 1),
        },
        records: pagedRecords,
        recentUploads,
      });
    } catch (err) {
      return next(err);
    }
  },
);

router.get(
  '/:departmentId/records/:recordId',
  authorizeDepartmentAccess('read'),
  async (req, res, next) => {
    try {
      const { departmentId, recordId } = req.params;
      const record = await DepartmentRecord.findOne({
        _id: recordId,
        departmentId,
        environment: APP_ENV,
      }).populate('uploadId', 'originalFilename createdAt uploadedByName');

      if (!record) {
        return res.status(404).json({ error: 'Record not found.' });
      }
      return res.json({ record });
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/:departmentId/records',
  authorizeRoles('super_admin', 'department_staff'),
  authorizeDepartmentAccess('write'),
  async (req, res, next) => {
    try {
      const { departmentId } = req.params;
      const department = await Department.findOne({ id: departmentId });
      if (!department) {
        return res.status(404).json({ error: 'Department not found.' });
      }

      const rawData = req.body?.data;
      if (!rawData || typeof rawData !== 'object' || Object.keys(rawData).length === 0) {
        return res.status(400).json({ error: 'Record fields (data) are required.' });
      }

      const cleanData = {};
      for (const [k, v] of Object.entries(rawData)) {
        const key = String(k).trim();
        if (key) cleanData[key] = v === null || v === undefined ? '' : String(v).trim();
      }

      const mapping = department.csvMapping?.toObject
        ? department.csvMapping.toObject()
        : {};
      const { recordDate, canonical } = buildCanonicalFields(cleanData, mapping);
      if (req.body.recordDate) {
        const explicitDate = new Date(req.body.recordDate);
        if (!Number.isNaN(explicitDate.getTime())) {
          // Allow explicit recordDate override when adding manually
        }
      }

      const effectiveDate =
        req.body.recordDate && !Number.isNaN(new Date(req.body.recordDate).getTime())
          ? new Date(req.body.recordDate)
          : recordDate;

      const rowHash = computeRowHash(cleanData, mapping.duplicateKeyColumns || []);
      const existing = await DepartmentRecord.findOne({
        departmentId,
        environment: APP_ENV,
        rowHash,
      });

      if (existing) {
        return res.status(409).json({
          error: 'An identical record already exists in this department. Duplicate records are not overwritten.',
        });
      }

      const created = await DepartmentRecord.create({
        departmentId,
        environment: APP_ENV,
        recordDate: effectiveDate,
        canonical,
        data: cleanData,
        rowHash,
        sourceType: 'manual',
        createdBy: req.user._id,
        createdByName: req.user.name,
      });

      await recordAudit({
        action: 'CREATE_RECORD',
        departmentId,
        targetType: 'DepartmentRecord',
        targetId: created._id,
        summary: `Added manual record in ${department.name}${canonical.primaryId ? ` (${canonical.primaryId})` : ''}`,
        details: { data: cleanData },
        user: req.user,
      });

      return res.status(201).json({ record: created });
    } catch (err) {
      return next(err);
    }
  },
);

router.put(
  '/:departmentId/records/:recordId',
  authorizeRoles('super_admin', 'department_staff'),
  authorizeDepartmentAccess('write'),
  async (req, res, next) => {
    try {
      const { departmentId, recordId } = req.params;
      const department = await Department.findOne({ id: departmentId });
      if (!department) {
        return res.status(404).json({ error: 'Department not found.' });
      }

      const record = await DepartmentRecord.findOne({
        _id: recordId,
        departmentId,
        environment: APP_ENV,
      });
      if (!record) {
        return res.status(404).json({ error: 'Record not found.' });
      }

      const rawData = req.body?.data;
      if (!rawData || typeof rawData !== 'object' || Object.keys(rawData).length === 0) {
        return res.status(400).json({ error: 'Updated record fields are required.' });
      }

      const cleanData = {};
      for (const [k, v] of Object.entries(rawData)) {
        const key = String(k).trim();
        if (key) cleanData[key] = v === null || v === undefined ? '' : String(v).trim();
      }

      const mapping = department.csvMapping?.toObject
        ? department.csvMapping.toObject()
        : {};
      const { recordDate, canonical } = buildCanonicalFields(cleanData, mapping);
      const effectiveDate =
        req.body.recordDate !== undefined
          ? req.body.recordDate
            ? new Date(req.body.recordDate)
            : null
          : recordDate;

      const rowHash = computeRowHash(cleanData, mapping.duplicateKeyColumns || []);
      const duplicate = await DepartmentRecord.findOne({
        _id: { $ne: record._id },
        departmentId,
        environment: APP_ENV,
        rowHash,
      });

      if (duplicate) {
        return res.status(409).json({
          error: 'Another record with these exact duplicate key values already exists.',
        });
      }

      const previousData = record.data;
      record.data = cleanData;
      record.canonical = canonical;
      record.recordDate =
        effectiveDate && !Number.isNaN(effectiveDate.getTime()) ? effectiveDate : null;
      record.rowHash = rowHash;
      record.updatedBy = req.user._id;
      record.updatedByName = req.user.name;

      await record.save();

      await recordAudit({
        action: 'UPDATE_RECORD',
        departmentId,
        targetType: 'DepartmentRecord',
        targetId: record._id,
        summary: `Edited record ${record._id} in ${department.name}`,
        details: { previousData, updatedData: cleanData },
        user: req.user,
      });

      return res.json({ record });
    } catch (err) {
      return next(err);
    }
  },
);

router.delete(
  '/:departmentId/records/:recordId',
  authorizeRoles('super_admin', 'department_staff'),
  authorizeDepartmentAccess('write'),
  async (req, res, next) => {
    try {
      const { departmentId, recordId } = req.params;
      const department = await Department.findOne({ id: departmentId });

      const record = await DepartmentRecord.findOneAndDelete({
        _id: recordId,
        departmentId,
        environment: APP_ENV,
      });

      if (!record) {
        return res.status(404).json({ error: 'Record not found.' });
      }

      await recordAudit({
        action: 'DELETE_RECORD',
        departmentId,
        targetType: 'DepartmentRecord',
        targetId: recordId,
        summary: `Deleted record ${recordId} from ${department?.name || departmentId}`,
        details: { deletedData: record.data },
        user: req.user,
      });

      return res.json({ message: 'Record deleted successfully.', deletedId: recordId });
    } catch (err) {
      return next(err);
    }
  },
);

export default router;
