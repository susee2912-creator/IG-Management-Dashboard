import express from 'express';
import { authenticate } from '../middleware/auth.js';
import {
  analyzeDepartmentData,
  compareDepartmentPeriods,
  discoverAvailableDatasets,
  getCompanyWideSummary,
  getDepartmentRecordCounts,
  getDepartmentSchema,
  getDepartmentSummary,
  getDepartmentTrends,
  getFinanceSummary,
  getHrWorkforceSummary,
  getImportContainerCount,
  getImportDataQuality,
  getImportDocumentStatusSummary,
  getImportFinancialSummary,
  getImportShipmentBreakdown,
  getInventoryBreakdown,
  getInventorySummary,
  getLogisticsSummary,
  getSalesByCategory,
  getSalesByCustomerType,
  getSalesByZone,
  getSalesEmployeeSummary,
  getSalesRecordCounts,
  getSalesSummary,
  getSalesTopProducts,
  getTopCustomersBySales,
  queryDepartmentAnalytics,
  searchDepartmentData,
} from '../services/aiDataService.js';
import { createAiChatResponse, getAiStatus } from '../services/aiService.js';
import { answerQuestionFromDatabaseFallback } from '../services/nlQueryFallback.js';
import knowledgeRoutes from './knowledge.js';

const router = express.Router();

router.get('/health', (_req, res) => {
  return res.json(getAiStatus());
});

router.use('/documents', knowledgeRoutes);

router.post('/chat', authenticate, async (req, res, next) => {
  try {
    const message = req.body?.message ?? req.body?.question;
    const history = Array.isArray(req.body?.history) ? req.body.history : [];
    const result = await createAiChatResponse({
      message,
      history,
      user: req.user,
    });
    return res.json(result);
  } catch (err) {
    if (err?.status === 400 || err?.status === 401) {
      return next(err);
    }
    const fallback = await answerQuestionFromDatabaseFallback({
      message: String(req.body?.message ?? req.body?.question ?? ''),
      history: Array.isArray(req.body?.history) ? req.body.history : [],
      user: req.user,
      notice:
        'Answered directly from the live database query engine because the AI phrasing service encountered a temporary error.',
    }).catch(() => null);
    if (fallback) {
      return res.json(fallback);
    }
    return res.status(200).json({
      reply:
        'I encountered a temporary issue while processing your request, and could not complete that query. Please try rephrasing or specifying the department name.',
      model: 'resilient-fallback',
      provider: 'direct-database-engine',
      degradedMode: true,
      toolsUsed: [],
      sources: [],
    });
  }
});

router.use('/data', authenticate);

router.get('/data/discover', async (req, res, next) => {
  try {
    const result = await discoverAvailableDatasets({ user: req.user });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.post('/data/query', async (req, res, next) => {
  try {
    const body = req.body || {};
    const result = await queryDepartmentAnalytics({
      user: req.user,
      departmentId: body.departmentId,
      documentId: body.documentId,
      filters: body.filters,
      filterLogic: body.filterLogic,
      groupBy: body.groupBy,
      metricFields: body.metricFields,
      distinctField: body.distinctField,
      sortBy: body.sortBy,
      sortOrder: body.sortOrder,
      dateRange: body.dateRange,
      startDate: body.startDate,
      endDate: body.endDate,
      dateField: body.dateField,
      trendGranularity: body.trendGranularity,
      limit: body.limit,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

function extractCommonParams(req) {
  return {
    user: req.user,
    dateRange: req.query.dateRange,
    startDate: req.query.startDate,
    endDate: req.query.endDate,
    dateField: req.query.dateField,
    limit: req.query.limit,
    sortBy: req.query.sortBy,
  };
}

router.get('/data/company-summary', async (req, res, next) => {
  try {
    const result = await getCompanyWideSummary(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/department-counts', async (req, res, next) => {
  try {
    const result = await getDepartmentRecordCounts(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/search', async (req, res, next) => {
  try {
    const result = await searchDepartmentData({
      ...extractCommonParams(req),
      query: req.query.q ?? req.query.query,
      departmentId: req.query.departmentId,
      field: req.query.field,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/departments/:departmentId/summary', async (req, res, next) => {
  try {
    const result = await getDepartmentSummary({
      ...extractCommonParams(req),
      departmentId: req.params.departmentId,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/departments/:departmentId/schema', async (req, res, next) => {
  try {
    const result = await getDepartmentSchema({
      user: req.user,
      departmentId: req.params.departmentId,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/departments/:departmentId/analyze', async (req, res, next) => {
  try {
    const result = await analyzeDepartmentData({
      ...extractCommonParams(req),
      departmentId: req.params.departmentId,
      groupByField: req.query.groupByField,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/departments/:departmentId/compare', async (req, res, next) => {
  try {
    const result = await compareDepartmentPeriods({
      user: req.user,
      departmentId: req.params.departmentId,
      periodType: req.query.periodType,
      currentStart: req.query.currentStart,
      currentEnd: req.query.currentEnd,
      previousStart: req.query.previousStart,
      previousEnd: req.query.previousEnd,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/departments/:departmentId/trends', async (req, res, next) => {
  try {
    const result = await getDepartmentTrends({
      ...extractCommonParams(req),
      departmentId: req.params.departmentId,
      granularity: req.query.granularity,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/import/containers', async (req, res, next) => {
  try {
    const result = await getImportContainerCount(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/import/status-summary', async (req, res, next) => {
  try {
    const result = await getImportDocumentStatusSummary(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/import/financials', async (req, res, next) => {
  try {
    const result = await getImportFinancialSummary(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/import/breakdown', async (req, res, next) => {
  try {
    const result = await getImportShipmentBreakdown({
      ...extractCommonParams(req),
      groupBy: req.query.groupBy,
      includeCanceled: req.query.includeCanceled,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/import/quality', async (req, res, next) => {
  try {
    const result = await getImportDataQuality(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/inventory/summary', async (req, res, next) => {
  try {
    const result = await getInventorySummary(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/inventory/breakdown', async (req, res, next) => {
  try {
    const result = await getInventoryBreakdown({
      ...extractCommonParams(req),
      groupBy: req.query.groupBy,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/sales/counts', async (req, res, next) => {
  try {
    const result = await getSalesRecordCounts(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/sales/summary', async (req, res, next) => {
  try {
    const result = await getSalesSummary(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/sales/by-zone', async (req, res, next) => {
  try {
    const result = await getSalesByZone(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/sales/by-customer-type', async (req, res, next) => {
  try {
    const result = await getSalesByCustomerType({
      ...extractCommonParams(req),
      groupBy: req.query.groupBy,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/sales/by-category', async (req, res, next) => {
  try {
    const result = await getSalesByCategory(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/sales/top-products', async (req, res, next) => {
  try {
    const result = await getSalesTopProducts({
      ...extractCommonParams(req),
      groupBy: req.query.groupBy,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/sales/employees', async (req, res, next) => {
  try {
    const result = await getSalesEmployeeSummary(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/sales/top-customers', async (req, res, next) => {
  try {
    const result = await getTopCustomersBySales(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/logistics/summary', async (req, res, next) => {
  try {
    const result = await getLogisticsSummary(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/finance/summary', async (req, res, next) => {
  try {
    const result = await getFinanceSummary(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/data/hr-workforce/summary', async (req, res, next) => {
  try {
    const result = await getHrWorkforceSummary(extractCommonParams(req));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

export default router;
