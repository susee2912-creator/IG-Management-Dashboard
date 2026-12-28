import express from 'express';
import { APP_ENV } from '../config/env.js';
import { authenticate, userHasDepartmentAccess } from '../middleware/auth.js';
import { AuditLog } from '../models/AuditLog.js';
import { CsvUpload } from '../models/CsvUpload.js';
import { Department } from '../models/Department.js';
import { DepartmentRecord } from '../models/DepartmentRecord.js';
import {
  buildAnalyticsProjectionStage,
  createCurrencyInferenceAccumulator,
  createInventoryValuationAccumulator,
  detectCurrencyFromRecord,
  extractContainerRef,
  getVerifiedInventoryRecordValue,
  isImportRowCanceled,
  normalizeProjectedRecord,
  resolveDateWindow,
} from '../services/dashboardService.js';

const router = express.Router();

router.use(authenticate);

const CURSOR_BATCH_SIZE = 250;
const UNSPECIFIED_CURRENCY_KEY = '__UNSPECIFIED__';

router.get('/', async (req, res, next) => {
  try {
    const { dateRange = 'all', startDate, endDate } = req.query;
    const allDepartments = await Department.find().sort({ code: 1 }).lean();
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

    const invBasisPromise = permittedIds.includes('inventory')
      ? (async () => {
          const invValAcc = createInventoryValuationAccumulator();
          const invCursor = DepartmentRecord.find({
            ...recordQuery,
            departmentId: 'inventory',
          })
            .select({ canonical: 1, 'data.Quantity': 1, 'data.Rate': 1, 'data.List Price': 1 })
            .lean()
            .cursor({ batchSize: CURSOR_BATCH_SIZE });
          for await (const rec of invCursor) {
            invValAcc.add(rec);
          }
          return invValAcc.hasRecords() ? invValAcc.finalize() : null;
        })()
      : Promise.resolve(null);

    const [invBasis, uploads, recentActivity] = await Promise.all([
      invBasisPromise,
      CsvUpload.find({
        environment: APP_ENV,
        departmentId: { $in: permittedIds },
      })
        .select('_id')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      AuditLog.find({
        environment: APP_ENV,
        $or: [
          { departmentId: { $in: permittedIds } },
          ...(req.user.role === 'super_admin' ? [{ departmentId: null }] : []),
        ],
      })
        .sort({ createdAt: -1 })
        .limit(12)
        .lean(),
    ]);

    const statsByDept = new Map();
    const currencyAccByDept = new Map();
    for (const dept of permittedDepartments) {
      currencyAccByDept.set(dept.id, createCurrencyInferenceAccumulator(dept.id));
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
        rawCurrencyTotals: new Map(),
        valuationConfirmed: dept.id === 'inventory' ? Boolean(invBasis?.confirmed) : true,
        lastRecordAt: null,
      });
    }

    const timelineMap = new Map();
    const overallContainerRefs = new Set();
    const overallCurrencyTotals = new Map();
    let totalQuantity = 0;
    let totalRecords = 0;

    // Stream lightweight projected records in batches instead of hydrating full Mongoose documents
    const recordCursor = DepartmentRecord.aggregate([
      { $match: recordQuery },
      buildAnalyticsProjectionStage({ includeDataKeys: false }),
    ])
      .allowDiskUse(true)
      .cursor({ batchSize: CURSOR_BATCH_SIZE });

    for await (const rawRec of recordCursor) {
      const rec = normalizeProjectedRecord(rawRec);
      totalRecords += 1;

      const deptStat = statsByDept.get(rec.departmentId);
      const currencyAcc = currencyAccByDept.get(rec.departmentId);
      if (currencyAcc) {
        currencyAcc.add(rec);
      }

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
          const curKey = detectCurrencyFromRecord(rec) || UNSPECIFIED_CURRENCY_KEY;
          deptStat.rawCurrencyTotals.set(
            curKey,
            (deptStat.rawCurrencyTotals.get(curKey) || 0) + effectiveAmt,
          );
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
      ({ containerRefs, rawCurrencyTotals, ...rest }) => {
        const curInfo = currencyAccByDept.get(rest.departmentId).finalize();
        const defaultCurrency = curInfo.currency;
        const resolvedFallback = defaultCurrency || 'INR';

        const currencyTotals = new Map();
        let amountSum = 0;
        for (const [rawCur, amt] of rawCurrencyTotals.entries()) {
          const cur = rawCur === UNSPECIFIED_CURRENCY_KEY ? resolvedFallback : rawCur;
          currencyTotals.set(cur, (currencyTotals.get(cur) || 0) + amt);
          overallCurrencyTotals.set(cur, (overallCurrencyTotals.get(cur) || 0) + amt);
          if (!curInfo.multiCurrency) {
            amountSum += amt;
          }
        }

        const totalsByCurrency = Array.from(currencyTotals.entries()).map(([currency, amount]) => ({
          currency,
          amount: Number(amount.toFixed(2)),
        }));
        const singleAmount =
          curInfo.multiCurrency || !rest.valuationConfirmed
            ? null
            : Number(amountSum.toFixed(2));
        return {
          ...rest,
          multiCurrency: curInfo.multiCurrency,
          currency: curInfo.multiCurrency ? null : defaultCurrency,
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
        totalRecords,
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
