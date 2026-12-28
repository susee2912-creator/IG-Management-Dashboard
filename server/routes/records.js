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
  buildAnalyticsProjectionStage,
  createDepartmentAnalyticsAccumulator,
  createInventoryValuationAccumulator,
  resolveDateWindow,
} from '../services/dashboardService.js';

const router = express.Router({ mergeParams: true });

router.use(authenticate);

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CURSOR_BATCH_SIZE = 250;

function matchesSearchQuery(rec, searchLower) {
  if (!searchLower) return true;
  const dataValues = Object.values(rec?.data || {});
  return dataValues.some(
    (val) => val !== null && val !== undefined && String(val).toLowerCase().includes(searchLower),
  );
}

async function computeStreamingInventoryBasis(query, searchLower = '') {
  const invValAcc = createInventoryValuationAccumulator();
  const selectFields = searchLower
    ? 'canonical data'
    : { canonical: 1, 'data.Quantity': 1, 'data.Rate': 1, 'data.List Price': 1 };
  const cursor = DepartmentRecord.find(query)
    .select(selectFields)
    .lean()
    .cursor({ batchSize: CURSOR_BATCH_SIZE });

  for await (const rec of cursor) {
    if (searchLower && !matchesSearchQuery(rec, searchLower)) continue;
    invValAcc.add(rec);
  }
  return invValAcc.finalize();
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

      const department = await Department.findOne({ id: departmentId }).lean();
      if (!department) {
        return res.status(404).json({ error: 'Department not found.' });
      }

      const baseQuery = { departmentId, environment: APP_ENV };
      const dateWindow = resolveDateWindow(dateRange, startDate, endDate);
      if (dateWindow) {
        baseQuery.recordDate = dateWindow;
      }

      const filteredQuery = { ...baseQuery };
      if (status !== 'all') filteredQuery['canonical.status'] = status;
      if (category !== 'all') filteredQuery['canonical.category'] = category;
      if (location !== 'all') filteredQuery['canonical.location'] = location;

      const pageNum = Math.max(Number(page) || 1, 1);
      const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 200);
      const startIdx = (pageNum - 1) * pageSize;
      const searchLower = search.trim().toLowerCase();

      const [rawStatuses, rawCategories, rawLocations, recentUploads] = await Promise.all([
        DepartmentRecord.distinct('canonical.status', baseQuery),
        DepartmentRecord.distinct('canonical.category', baseQuery),
        DepartmentRecord.distinct('canonical.location', baseQuery),
        CsvUpload.find({
          departmentId,
          environment: APP_ENV,
        })
          .sort({ createdAt: -1 })
          .limit(5)
          .lean(),
      ]);

      const statusOptions = rawStatuses.filter(Boolean).sort();
      const categoryOptions = rawCategories.filter(Boolean).sort();
      const locationOptions = rawLocations.filter(Boolean).sort();

      const invBasis =
        departmentId === 'inventory'
          ? await computeStreamingInventoryBasis(filteredQuery, searchLower)
          : null;

      const analyticsAcc = createDepartmentAnalyticsAccumulator(department, { invBasis });
      let pagedRecords = [];
      let totalMatching = 0;

      if (!searchLower) {
        // Fetch only the requested page of full records while streaming stripped projections for analytics,
        // preventing 28k+ full documents from ever residing in Node.js heap simultaneously.
        const pagedPromise = DepartmentRecord.find(filteredQuery)
          .sort({ recordDate: -1, createdAt: -1, _id: -1 })
          .skip(startIdx)
          .limit(pageSize)
          .allowDiskUse(true)
          .lean();

        const analyticsCursor = DepartmentRecord.aggregate([
          { $match: filteredQuery },
          buildAnalyticsProjectionStage({ includeDataKeys: true }),
        ])
          .allowDiskUse(true)
          .cursor({ batchSize: CURSOR_BATCH_SIZE });

        const analyticsPromise = (async () => {
          for await (const projectedRec of analyticsCursor) {
            analyticsAcc.add(projectedRec);
          }
        })();

        [pagedRecords] = await Promise.all([pagedPromise, analyticsPromise]);
        totalMatching = analyticsAcc.getTotalCount();
      } else {
        const searchCursor = DepartmentRecord.find(filteredQuery)
          .sort({ recordDate: -1, createdAt: -1, _id: -1 })
          .allowDiskUse(true)
          .lean()
          .cursor({ batchSize: CURSOR_BATCH_SIZE });

        for await (const rec of searchCursor) {
          if (!matchesSearchQuery(rec, searchLower)) continue;
          if (totalMatching >= startIdx && pagedRecords.length < pageSize) {
            pagedRecords.push(rec);
          }
          totalMatching += 1;
          analyticsAcc.add(rec);
        }
      }

      const analytics = analyticsAcc.finalize();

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
          total: totalMatching,
          totalPages: Math.max(Math.ceil(totalMatching / pageSize), 1),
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
