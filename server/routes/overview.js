import express from 'express';
import { APP_ENV } from '../config/env.js';
import { authenticate, userHasDepartmentAccess } from '../middleware/auth.js';
import { AuditLog } from '../models/AuditLog.js';
import { CsvUpload } from '../models/CsvUpload.js';
import { Department } from '../models/Department.js';
import { DepartmentRecord } from '../models/DepartmentRecord.js';
import {
  detectCurrencyFromRecord,
  extractContainerRef,
  getVerifiedInventoryRecordValue,
  inferCurrencyFromRecords,
  isImportRowCanceled,
  resolveDateWindow,
  verifyInventoryValuationBasis,
} from '../services/dashboardService.js';

const router = express.Router();

router.use(authenticate);

router.get('/', async (req, res, next) => {
  try {
    const { dateRange = 'all', startDate, endDate } = req.query;
    const allDepartments = await Department.find().sort({ code: 1 });
    const permittedDepartments = allDepartments.filter((dept) =>
      userHasDepartmentAccess(req.user, dept.id, 'read'),
    );
    const permittedIds = permittedDepartments.map((d) => d.id);

    const recordQuery = {
      environment: APP_ENV,
      departmentId: { $in: permittedIds },
    };
    const dateWindow = resolveDateWindow(dateRange, startDate, endDate);
    if (dateWindow) {
      recordQuery.recordDate = dateWindow;
    }

    const [records, uploads, recentActivity] = await Promise.all([
      DepartmentRecord.find(recordQuery).select(
        'departmentId recordDate canonical createdAt data',
      ),
      CsvUpload.find({
        environment: APP_ENV,
        departmentId: { $in: permittedIds },
      })
        .sort({ createdAt: -1 })
        .limit(20),
      AuditLog.find({
        environment: APP_ENV,
        $or: [
          { departmentId: { $in: permittedIds } },
          ...(req.user.role === 'super_admin' ? [{ departmentId: null }] : []),
        ],
      })
        .sort({ createdAt: -1 })
        .limit(12),
    ]);

    const invRecords = records.filter((r) => r.departmentId === 'inventory');
    const invBasis = invRecords.length > 0 ? verifyInventoryValuationBasis(invRecords) : null;

    const deptRecordsMap = new Map();
    for (const rec of records) {
      if (!deptRecordsMap.has(rec.departmentId)) deptRecordsMap.set(rec.departmentId, []);
      deptRecordsMap.get(rec.departmentId).push(rec);
    }

    const statsByDept = new Map();
    for (const dept of permittedDepartments) {
      const deptRecs = deptRecordsMap.get(dept.id) || [];
      const curInfo = inferCurrencyFromRecords(deptRecs, dept.id);
      statsByDept.set(dept.id, {
        departmentId: dept.id,
        name: dept.name,
        shortName: dept.shortName,
        code: dept.code,
        route: dept.route,
        enabled: dept.enabled,
        description: dept.description,
        recordCount: 0,
        activeRecordsCount: 0,
        canceledRecordsCount: 0,
        quantitySum: 0,
        containerRefs: new Set(),
        amountSum: 0,
        multiCurrency: curInfo.multiCurrency,
        defaultCurrency: curInfo.currency,
        currencyTotals: new Map(),
        valuationConfirmed: dept.id === 'inventory' ? Boolean(invBasis?.confirmed) : true,
        lastRecordAt: null,
      });
    }

    const timelineMap = new Map();
    const overallContainerRefs = new Set();
    const overallCurrencyTotals = new Map();
    let totalQuantity = 0;

    for (const rec of records) {
      const deptStat = statsByDept.get(rec.departmentId);
      const isImports = rec.departmentId === 'import-procurement';
      const isCanceled = isImports && isImportRowCanceled(rec);
      const containerRef = extractContainerRef(rec, rec.departmentId);
      if (containerRef && !isCanceled) {
        overallContainerRefs.add(containerRef);
        if (deptStat) {
          deptStat.containerRefs.add(containerRef);
        }
      }
      if (deptStat) {
        deptStat.recordCount += 1;
        if (isImports) {
          if (isCanceled) deptStat.canceledRecordsCount += 1;
          else deptStat.activeRecordsCount += 1;
        } else {
          deptStat.activeRecordsCount += 1;
        }

        if (!isCanceled && typeof rec.canonical?.quantity === 'number') {
          deptStat.quantitySum += rec.canonical.quantity;
          totalQuantity += rec.canonical.quantity;
        }

        const effectiveAmt =
          rec.departmentId === 'inventory'
            ? getVerifiedInventoryRecordValue(rec, invBasis)
            : typeof rec.canonical?.amount === 'number' && Number.isFinite(rec.canonical.amount)
              ? rec.canonical.amount
              : null;

        if (!isCanceled && typeof effectiveAmt === 'number' && Number.isFinite(effectiveAmt)) {
          const cur =
            detectCurrencyFromRecord(rec) ||
            deptStat.defaultCurrency ||
            'INR';
          deptStat.currencyTotals.set(cur, (deptStat.currencyTotals.get(cur) || 0) + effectiveAmt);
          overallCurrencyTotals.set(cur, (overallCurrencyTotals.get(cur) || 0) + effectiveAmt);
          if (!deptStat.multiCurrency) {
            deptStat.amountSum += effectiveAmt;
          }
        }

        const recTime = rec.recordDate || rec.createdAt;
        if (
          recTime &&
          (!deptStat.lastRecordAt || new Date(recTime) > new Date(deptStat.lastRecordAt))
        ) {
          deptStat.lastRecordAt = recTime;
        }
      }

      const daySource = rec.recordDate || rec.createdAt;
      if (daySource) {
        const day = new Date(daySource).toISOString().slice(0, 10);
        const bucket = timelineMap.get(day) || { period: day, records: 0 };
        bucket.records += 1;
        timelineMap.set(day, bucket);
      }
    }

    const departmentSummaries = Array.from(statsByDept.values()).map(
      ({ containerRefs, currencyTotals, defaultCurrency, ...rest }) => {
        const totalsByCurrency = Array.from(currencyTotals.entries()).map(([currency, amount]) => ({
          currency,
          amount: Number(amount.toFixed(2)),
        }));
        const singleAmount =
          rest.multiCurrency || !rest.valuationConfirmed
            ? null
            : Number(rest.amountSum.toFixed(2));
        return {
          ...rest,
          currency: rest.multiCurrency ? null : defaultCurrency,
          amountSum: singleAmount,
          totalsByCurrency,
          containerCount: containerRefs.size,
        };
      },
    );
    const enabledCount = permittedDepartments.filter((d) => d.enabled).length;
    const departmentsWithData = departmentSummaries.filter(
      (d) => d.recordCount > 0,
    ).length;

    const totalsByCurrency = Array.from(overallCurrencyTotals.entries())
      .map(([currency, amount]) => ({
        currency,
        amount: Number(amount.toFixed(2)),
      }))
      .sort((a, b) => b.amount - a.amount);
    const inrTotal = totalsByCurrency.find((c) => c.currency === 'INR')?.amount || 0;

    return res.json({
      appEnv: APP_ENV,
      summary: {
        permittedDepartments: permittedDepartments.length,
        enabledDepartments: enabledCount,
        departmentsWithData,
        totalRecords: records.length,
        totalUploads: uploads.length,
        totalQuantity: Number(totalQuantity.toFixed(2)),
        numberOfContainers: overallContainerRefs.size,
        currency: 'INR',
        totalAmount: inrTotal,
        totalsByCurrency,
      },
      departmentSummaries,
      timelineChart: Array.from(timelineMap.values()).sort((a, b) =>
        a.period.localeCompare(b.period),
      ),
      recentActivity,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
