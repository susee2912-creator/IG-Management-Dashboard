import { GoogleGenAI } from '@google/genai';
import { COMPANY_KNOWLEDGE } from '../knowledge/companyKnowledge.js';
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
  getSalesByCustomerType,
  getSalesByZone,
  getSalesEmployeeSummary,
  getSalesSummary,
  getSalesTopProducts,
  getTopCustomersBySales,
  queryDepartmentAnalytics,
  searchDepartmentData,
} from './aiDataService.js';
import {
  answerQuestionFromDatabaseFallback,
  formatToolOutputsFallback,
} from './nlQueryFallback.js';
import {
  listKnowledgeDocuments,
  searchKnowledgeBase,
} from './ragService.js';

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const SAFE_FALLBACK_MODELS = (
  process.env.GEMINI_FALLBACK_MODELS || 'gemini-3.5-flash,gemini-2.5-flash-lite'
)
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);
const MAX_MESSAGE_LENGTH = 1000;
const MAX_HISTORY_TURN_LENGTH = 4000;
const MAX_TOOL_ROUNDS = 5;
const MAX_TOOL_CALLS = 12;
const AI_REQUEST_TIMEOUT_MS = Number(process.env.AI_REQUEST_TIMEOUT_MS || 25000);
const AI_RETRY_BASE_MS = Number(process.env.AI_RETRY_BASE_MS || 300);

let cachedClient = null;
let cachedKey = null;

function getApiKey() {
  const key = process.env.GEMINI_API_KEY;
  return typeof key === 'string' ? key.trim() : '';
}

export function isGeminiConfigured() {
  return getApiKey().length > 0;
}

export function getAiStatus() {
  return {
    status: 'ok',
    configured: isGeminiConfigured(),
    provider: 'google-gemini',
    api: 'generateContent',
    defaultModel: DEFAULT_MODEL,
    scope: 'company-wide-comprehensive',
    supportedToolsCount: APPROVED_AI_TOOLS.length,
  };
}

export function getGeminiClient() {
  const apiKey = getApiKey();
  if (!apiKey) {
    const err = new Error('Gemini API key is not configured on the server.');
    err.status = 503;
    throw err;
  }

  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({ apiKey });
    cachedKey = apiKey;
  }

  return cachedClient;
}

const DATE_FILTER_PROPERTIES = {
  dateRange: {
    type: 'string',
    enum: ['all', 'today', '7d', '30d', 'quarter', 'custom'],
    description: 'Predefined or custom date filter window.',
  },
  startDate: {
    type: 'string',
    description: 'Optional ISO start date (YYYY-MM-DD) when dateRange is custom.',
  },
  endDate: {
    type: 'string',
    description: 'Optional ISO end date (YYYY-MM-DD) when dateRange is custom.',
  },
};

const DATE_FIELD_PROPERTY = {
  type: 'string',
  description:
    'Optional date column name to filter on (default is mapped recordDate such as Posting Date; for Imports can also be ETD, ETA, Whse Arrvl Date, Port/CFS dispatch to WH Date, Cargo offloading Date, Empty Return Date, Scan Copy Date, DETENTION EXPIRY DATE, or CHA doc Rec date).',
};

const LIMIT_PROPERTY = {
  type: 'integer',
  minimum: 1,
  maximum: 100,
  description: 'Maximum number of groups or rows to return (1-100).',
};

const DEPARTMENT_ID_PROP = {
  type: 'string',
  description:
    'Department ID: sales, inventory, import-procurement, logistics, finance, or hr-workforce.',
};

export const APPROVED_AI_TOOLS = [
  {
    name: 'discover_available_datasets',
    description:
      'Discover all permitted department datasets (Sales, Inventory, Imports, Logistics, Finance, HR, and any future CSV uploads) PLUS any CSV files uploaded to the Document Knowledge Base, including record counts, latest filenames, numeric/date/categorical columns, and sample field values. Call this whenever unsure which department, Knowledge Base CSV, or exact column name holds the data.',
    parametersJsonSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'query_department_records',
    description:
      'General-purpose dynamic analytics engine over complete records for any permitted department OR any Knowledge Base CSV document (pass documentId). Supports multi-condition filters (AND/OR, smart_contains for units like "40 feet" vs "40FT", eq, neq, in, gt/gte/lt/lte/between), distinct counts (e.g. distinct Trip ID, DMR, Vehicle No, Document Number), numeric sum/average/min/max on any numeric columns, multi-column groupBy rankings, date filtering on any date column, and daily/monthly/yearly trends.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        departmentId: DEPARTMENT_ID_PROP,
        documentId: {
          type: 'string',
          description:
            'Optional Knowledge Base CSV documentId (from discover_available_datasets.knowledgeCsvDocuments) when querying an uploaded Knowledge Base CSV directly over all rows.',
        },
        filters: {
          type: 'array',
          description: 'Optional list of filter conditions applied to records before aggregation.',
          items: {
            type: 'object',
            properties: {
              field: {
                type: 'string',
                description: 'Exact non-sensitive CSV column name, or "any_field" to match across all columns.',
              },
              operator: {
                type: 'string',
                enum: [
                  'smart_contains',
                  'eq',
                  'neq',
                  'contains',
                  'not_contains',
                  'in',
                  'not_in',
                  'gt',
                  'gte',
                  'lt',
                  'lte',
                  'between',
                  'is_empty',
                  'not_empty',
                ],
                description: 'Comparison operator. Use smart_contains for unit/phrase matching like "40 feet" -> "40FT".',
              },
              value: {
                type: 'string',
                description: 'Target filter value (pass numbers or booleans as strings).',
              },
              values: {
                type: 'array',
                items: { type: 'string' },
                description: 'Array of values for "in", "not_in", or "between" [min, max].',
              },
            },
            required: ['operator'],
            additionalProperties: false,
          },
        },
        filterLogic: {
          type: 'string',
          enum: ['AND', 'OR'],
          description: 'How multiple filters combine (default AND).',
        },
        groupBy: {
          type: 'array',
          items: { type: 'string' },
          description: 'One or more CSV column names to group results by (e.g. ["Route"], ["COUNTRY OF ORIGIN", "PORT"]).',
        },
        metricFields: {
          type: 'array',
          items: { type: 'string' },
          description: 'Numeric CSV column names to compute sum, average, min, and max on.',
        },
        distinctField: {
          type: 'string',
          description: 'Optional column name to count distinct non-empty values (e.g. "Trip ID", "Document Number", "Vehicle No").',
        },
        sortBy: {
          type: 'string',
          enum: ['recordCount', 'distinctCount', 'sum', 'avg', 'min', 'max', 'group'],
          description: 'Metric to sort grouped results by.',
        },
        sortOrder: {
          type: 'string',
          enum: ['desc', 'asc'],
          description: 'Sort direction (default desc).',
        },
        ...DATE_FILTER_PROPERTIES,
        dateField: DATE_FIELD_PROPERTY,
        trendGranularity: {
          type: 'string',
          enum: ['day', 'month', 'year'],
          description: 'Optional time-series breakdown granularity.',
        },
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_company_wide_summary',
    description:
      'Get a complete company-wide live business summary across all departments the user is permitted to view (Sales, Inventory, Imports, Logistics, Finance, HR), including record counts, quantities, raw/currency-grouped monetary totals, and calculation assumptions.',
    parametersJsonSchema: {
      type: 'object',
      properties: { ...DATE_FILTER_PROPERTIES },
      additionalProperties: false,
    },
  },
  {
    name: 'get_department_record_counts',
    description:
      'Get live MongoDB record counts, data availability, and latest upload timestamps across all departments the authenticated user is permitted to read.',
    parametersJsonSchema: {
      type: 'object',
      properties: { ...DATE_FILTER_PROPERTIES },
      additionalProperties: false,
    },
  },
  {
    name: 'get_department_summary',
    description:
      'Get a live aggregated operational and financial summary for any permitted department, including record counts, date range, quantities, raw or currency-grouped amount totals, top categories, locations, status counts, and data quality warnings.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        departmentId: DEPARTMENT_ID_PROP,
        ...DATE_FILTER_PROPERTIES,
        dateField: DATE_FIELD_PROPERTY,
        limit: LIMIT_PROPERTY,
      },
      required: ['departmentId'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_department_schema',
    description:
      'Inspect the live available CSV columns, mapped fields, and numeric columns for any permitted department (useful before running custom groupings on Logistics, Finance, HR, or any newly uploaded CSV).',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        departmentId: DEPARTMENT_ID_PROP,
      },
      required: ['departmentId'],
      additionalProperties: false,
    },
  },
  {
    name: 'analyze_department_data',
    description:
      'Dynamically group and aggregate live records by any non-sensitive CSV field in any permitted department, returning counts, quantities, and raw or currency-separated amount totals and averages.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        departmentId: DEPARTMENT_ID_PROP,
        groupByField: {
          type: 'string',
          description:
            'Exact CSV column name to group by (e.g. Country, Zone, Warehouse Name, Variety, Grade, Port, Shipping Line).',
        },
        sortBy: {
          type: 'string',
          enum: ['recordCount', 'quantity', 'amount'],
          description: 'Metric to sort groups descending by.',
        },
        ...DATE_FILTER_PROPERTIES,
        dateField: DATE_FIELD_PROPERTY,
        limit: LIMIT_PROPERTY,
      },
      required: ['departmentId'],
      additionalProperties: false,
    },
  },
  {
    name: 'compare_department_periods',
    description:
      'Compare two time periods (e.g. this month vs last month, this week vs last week, or custom date windows) for any permitted department, returning counts, quantities, amounts, deltas, and percent changes.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        departmentId: DEPARTMENT_ID_PROP,
        periodType: {
          type: 'string',
          enum: ['month_over_month', 'week_over_week', 'custom'],
          description: 'Comparison window mode.',
        },
        currentStart: {
          type: 'string',
          description: 'Optional YYYY-MM-DD start for current period when periodType is custom.',
        },
        currentEnd: {
          type: 'string',
          description: 'Optional YYYY-MM-DD end for current period when periodType is custom.',
        },
        previousStart: {
          type: 'string',
          description: 'Optional YYYY-MM-DD start for previous period when periodType is custom.',
        },
        previousEnd: {
          type: 'string',
          description: 'Optional YYYY-MM-DD end for previous period when periodType is custom.',
        },
      },
      required: ['departmentId'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_department_trends',
    description:
      'Get chronological daily or monthly time-series record counts, quantities, and amounts for any permitted department, optionally selecting a specific date column.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        departmentId: DEPARTMENT_ID_PROP,
        granularity: {
          type: 'string',
          enum: ['day', 'month'],
          description: 'Time bucket granularity.',
        },
        ...DATE_FILTER_PROPERTIES,
        dateField: DATE_FIELD_PROPERTY,
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 60,
          description: 'Maximum number of time periods to return (1-60).',
        },
      },
      required: ['departmentId'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_sales_summary',
    description:
      'Get total Sales amount (raw Row Total sum, average per line, average per document, min/max), total Sales record count, distinct Document Number count, total product Quantity, and posting date range.',
    parametersJsonSchema: {
      type: 'object',
      properties: { ...DATE_FILTER_PROPERTIES },
      additionalProperties: false,
    },
  },
  {
    name: 'get_sales_by_zone',
    description:
      'Get Sales totals (raw Row Total sum, average, product quantity, distinct documents, record count) grouped by Zone and ranked highest-first.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        sortBy: {
          type: 'string',
          enum: ['amount', 'quantity', 'recordCount'],
          description: 'Sort order for zones.',
        },
        ...DATE_FILTER_PROPERTIES,
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_sales_by_customer_type',
    description:
      'Get Sales totals (raw Row Total sum, quantity, document counts, record counts) grouped by customer classification (segment = GROUPNAME such as WHOLESALE/SUPERMARKET, customer_group = Group Name, or bp_type = BP Type).',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        groupBy: {
          type: 'string',
          enum: ['segment', 'customer_group', 'bp_type'],
          description: 'Customer classification field to group Sales records by.',
        },
        sortBy: {
          type: 'string',
          enum: ['amount', 'quantity', 'recordCount'],
          description: 'Sort order.',
        },
        ...DATE_FILTER_PROPERTIES,
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_sales_top_products',
    description:
      'Get highest-selling or top-ranked products in Sales grouped by Product Category, VARIETY, or Item/Service Description, including raw Row Total sum, product quantity, and distinct document count.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        groupBy: {
          type: 'string',
          enum: ['category', 'variety', 'item'],
          description: 'Product grouping level.',
        },
        sortBy: {
          type: 'string',
          enum: ['amount', 'quantity', 'recordCount'],
          description: 'Metric to rank products by.',
        },
        ...DATE_FILTER_PROPERTIES,
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_sales_top_customers',
    description:
      'Get top Sales customers ranked by raw Row Total sum, product quantity, or record count (personal phone/WhatsApp fields are excluded).',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        sortBy: {
          type: 'string',
          enum: ['amount', 'quantity', 'recordCount'],
          description: 'Metric to rank customers by.',
        },
        ...DATE_FILTER_PROPERTIES,
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_sales_employee_summary',
    description:
      'Get Sales Employee activity and raw Row Total sums, distinct document counts, and product quantities.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        sortBy: {
          type: 'string',
          enum: ['amount', 'quantity', 'recordCount'],
          description: 'Metric to rank sales employees by.',
        },
        ...DATE_FILTER_PROPERTIES,
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_inventory_summary',
    description:
      'Get live Inventory record counts, total stock quantity, unit breakdown, batch counts, verified stock valuation (only when confirmed from source columns), and top categories/locations.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        ...DATE_FILTER_PROPERTIES,
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_inventory_breakdown',
    description:
      'Get Inventory record counts, stock quantities, and verified stock values grouped by zone, warehouse, location, aging, country, grade, variety, category, item, or supplier.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        groupBy: {
          type: 'string',
          enum: [
            'zone',
            'warehouse',
            'location',
            'aging',
            'country',
            'grade',
            'variety',
            'category',
            'item',
            'supplier',
          ],
          description: 'Dimension to group Inventory records by.',
        },
        sortBy: {
          type: 'string',
          enum: ['quantity', 'value', 'recordCount'],
          description: 'Sort order.',
        },
        ...DATE_FILTER_PROPERTIES,
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'search_department_records',
    description:
      'Search and aggregate live records matching any product, category, variety, item description, location, warehouse, customer, supplier, or origin across one or all permitted departments.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Keyword or phrase to search for (e.g. a fruit/product name, variety, warehouse, port, origin country, or customer).',
        },
        departmentId: {
          type: 'string',
          description:
            'Optional department ID to scope the search (sales, inventory, import-procurement, logistics, finance, hr-workforce). Omit to search across all permitted departments.',
        },
        field: {
          type: 'string',
          description: 'Optional specific non-sensitive column name to search within.',
        },
        ...DATE_FILTER_PROPERTIES,
        limit: LIMIT_PROPERTY,
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_import_container_count',
    description:
      'Get Imports container/reference breakdown: total row count, active vs canceled row counts, distinct Customer/Vendor Ref. No. counts (overall and excluding Canceled = Y), strict ISO-6346 container ID counts, incomplete/malformed reference counts and samples, and No of Container column behavior.',
    parametersJsonSchema: {
      type: 'object',
      properties: { ...DATE_FILTER_PROPERTIES, dateField: DATE_FIELD_PROPERTY },
      additionalProperties: false,
    },
  },
  {
    name: 'get_import_document_status_summary',
    description:
      'Get counts of raw Document Status codes (e.g., C, O) in Imports split by active vs Canceled = Y.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        ...DATE_FILTER_PROPERTIES,
        dateField: DATE_FIELD_PROPERTY,
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_import_financial_summary',
    description:
      'Get Imports Invoice Value, DUTY, order quantity, and container reference counts grouped strictly by Document Currency (INR, USD, AUD, etc.), showing both total and active (excluding Canceled = Y) figures plus data completeness notes.',
    parametersJsonSchema: {
      type: 'object',
      properties: { ...DATE_FILTER_PROPERTIES, dateField: DATE_FIELD_PROPERTY },
      additionalProperties: false,
    },
  },
  {
    name: 'get_import_shipment_breakdown',
    description:
      'Get Imports shipment counts, active vs canceled counts, distinct reference/ISO container counts, order quantities, and currency-separated Invoice Value grouped by category, origin, port, shipping_line, canceled, currency, or variety.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        groupBy: {
          type: 'string',
          enum: [
            'category',
            'origin',
            'port',
            'shipping_line',
            'canceled',
            'currency',
            'variety',
          ],
          description: 'Dimension to group Imports records by.',
        },
        sortBy: {
          type: 'string',
          enum: [
            'recordCount',
            'activeRecordCount',
            'quantity',
            'activeQuantity',
            'containers',
            'activeContainers',
          ],
          description: 'Metric to sort breakdown groups descending by.',
        },
        includeCanceled: {
          type: 'string',
          enum: ['both', 'exclude', 'only'],
          description: 'Whether to include both active and canceled rows, exclude Canceled = Y, or show only Canceled = Y.',
        },
        ...DATE_FILTER_PROPERTIES,
        dateField: DATE_FIELD_PROPERTY,
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_import_data_quality',
    description:
      'Audit Imports data quality directly from MongoDB: Canceled Y/N counts, Customer/Vendor Ref. No. completeness and malformed examples, No of Container constant check, Type date-like value check, COUNTRY OF ORIGIN anomalies (e.g. domestic ports/cities), financial completeness (zero INR invoice values / blank DUTY), and min/max/suspicious historical dates across every date column.',
    parametersJsonSchema: {
      type: 'object',
      properties: { ...DATE_FILTER_PROPERTIES, dateField: DATE_FIELD_PROPERTY },
      additionalProperties: false,
    },
  },
  {
    name: 'get_logistics_summary',
    description:
      'Get live Logistics & Distribution record counts, quantities, amounts, and mapped breakdowns from MongoDB.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        ...DATE_FILTER_PROPERTIES,
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_finance_summary',
    description:
      'Get live Finance record counts, quantities, amounts/currencies, and mapped breakdowns from MongoDB.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        ...DATE_FILTER_PROPERTIES,
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_hr_workforce_summary',
    description:
      'Get live HR & Workforce aggregated non-PII record counts, quantities, and mapped breakdowns from MongoDB.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        ...DATE_FILTER_PROPERTIES,
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_knowledge_documents',
    description:
      'List uploaded PDF, DOCX, TXT, and CSV documents in the persistent RAG Document Knowledge Base that the authenticated user is permitted to access, including status, file type, upload date, uploader, page count, and chunk count.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        search: {
          type: 'string',
          description: 'Optional keyword to filter documents by filename, title, or content.',
        },
        fileType: {
          type: 'string',
          enum: ['all', 'pdf', 'docx', 'txt', 'csv'],
          description: 'Optional document file type filter.',
        },
        departmentId: {
          type: 'string',
          description: 'Optional scope filter (all, general, or a departmentId).',
        },
        limit: LIMIT_PROPERTY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'search_knowledge_documents',
    description:
      'Search the persistent RAG Document Knowledge Base (uploaded PDF, DOCX, TXT, and CSV documents permitted to the user) using hybrid semantic/lexical retrieval and return matching chunks with exact document names and page/section references.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Natural-language question or keywords to search inside uploaded knowledge documents.',
        },
        departmentId: {
          type: 'string',
          description: 'Optional scope filter (all, general, or a departmentId).',
        },
        documentId: {
          type: 'string',
          description: 'Optional specific document ID to search within.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 12,
          description: 'Maximum number of relevant document chunks to retrieve (1-12).',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
];

function extractDateArgs(args) {
  return {
    dateRange: args.dateRange,
    startDate: args.startDate,
    endDate: args.endDate,
    ...(args.dateField ? { dateField: args.dateField } : {}),
  };
}

const TOOL_EXECUTORS = {
  discover_available_datasets: async (user) => {
    const res = await discoverAvailableDatasets({ user });
    return {
      supported: res.supported,
      permittedDepartmentCount: res.permittedDepartmentCount,
      departmentsWithDataCount: res.departmentsWithDataCount,
      datasets: (res.datasets || []).map((d) => ({
        departmentId: d.departmentId,
        departmentName: d.departmentName,
        hasData: d.hasData,
        recordCount: d.recordCount,
        ...(d.latestUploadFilename ? { latestUploadFilename: d.latestUploadFilename } : {}),
        ...(d.csvMapping && Object.keys(d.csvMapping).length > 0 ? { csvMapping: d.csvMapping } : {}),
        fields: (d.fields || []).map((f) => ({
          name: f.name,
          type: f.type,
          ...(f.sampleValues?.length ? { samples: f.sampleValues.slice(0, 3) } : {}),
        })),
      })),
      knowledgeCsvCount: res.knowledgeCsvCount,
      knowledgeCsvDocuments: (res.knowledgeCsvDocuments || []).map((k) => ({
        documentId: k.documentId,
        departmentId: k.departmentId,
        originalFilename: k.originalFilename,
        recordCount: k.recordCount,
        fields: (k.fields || []).map((f) => ({
          name: f.name,
          type: f.type,
          ...(f.sampleValues?.length ? { samples: f.sampleValues.slice(0, 3) } : {}),
        })),
      })),
    };
  },
  query_department_records: (user, args) =>
    queryDepartmentAnalytics({
      user,
      departmentId: args.departmentId,
      documentId: args.documentId,
      filters: args.filters,
      filterLogic: args.filterLogic,
      groupBy: args.groupBy,
      metricFields: args.metricFields,
      distinctField: args.distinctField,
      sortBy: args.sortBy,
      sortOrder: args.sortOrder,
      ...extractDateArgs(args),
      trendGranularity: args.trendGranularity,
      limit: args.limit,
    }),
  get_company_wide_summary: (user, args) =>
    getCompanyWideSummary({ user, ...extractDateArgs(args) }),
  get_department_record_counts: (user, args) =>
    getDepartmentRecordCounts({ user, ...extractDateArgs(args) }),
  get_department_summary: (user, args) =>
    getDepartmentSummary({
      user,
      departmentId: args.departmentId,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_department_schema: (user, args) =>
    getDepartmentSchema({ user, departmentId: args.departmentId }),
  analyze_department_data: (user, args) =>
    analyzeDepartmentData({
      user,
      departmentId: args.departmentId,
      groupByField: args.groupByField,
      sortBy: args.sortBy,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  compare_department_periods: (user, args) =>
    compareDepartmentPeriods({
      user,
      departmentId: args.departmentId,
      periodType: args.periodType,
      currentStart: args.currentStart,
      currentEnd: args.currentEnd,
      previousStart: args.previousStart,
      previousEnd: args.previousEnd,
    }),
  get_department_trends: (user, args) =>
    getDepartmentTrends({
      user,
      departmentId: args.departmentId,
      granularity: args.granularity,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_sales_summary: (user, args) =>
    getSalesSummary({ user, ...extractDateArgs(args) }),
  get_sales_by_zone: (user, args) =>
    getSalesByZone({
      user,
      sortBy: args.sortBy,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_sales_by_customer_type: (user, args) =>
    getSalesByCustomerType({
      user,
      groupBy: args.groupBy,
      sortBy: args.sortBy,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_sales_top_products: (user, args) =>
    getSalesTopProducts({
      user,
      groupBy: args.groupBy,
      sortBy: args.sortBy,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_sales_top_customers: (user, args) =>
    getTopCustomersBySales({
      user,
      sortBy: args.sortBy,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_sales_employee_summary: (user, args) =>
    getSalesEmployeeSummary({
      user,
      sortBy: args.sortBy,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_inventory_summary: (user, args) =>
    getInventorySummary({
      user,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_inventory_breakdown: (user, args) =>
    getInventoryBreakdown({
      user,
      groupBy: args.groupBy,
      sortBy: args.sortBy,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  search_department_records: (user, args) =>
    searchDepartmentData({
      user,
      query: args.query,
      departmentId: args.departmentId,
      field: args.field,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_import_container_count: (user, args) =>
    getImportContainerCount({ user, ...extractDateArgs(args) }),
  get_import_document_status_summary: (user, args) =>
    getImportDocumentStatusSummary({
      user,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_import_financial_summary: (user, args) =>
    getImportFinancialSummary({ user, ...extractDateArgs(args) }),
  get_import_shipment_breakdown: (user, args) =>
    getImportShipmentBreakdown({
      user,
      groupBy: args.groupBy,
      sortBy: args.sortBy,
      includeCanceled: args.includeCanceled,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_import_data_quality: (user, args) =>
    getImportDataQuality({ user, ...extractDateArgs(args) }),
  get_logistics_summary: (user, args) =>
    getLogisticsSummary({
      user,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_finance_summary: (user, args) =>
    getFinanceSummary({
      user,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  get_hr_workforce_summary: (user, args) =>
    getHrWorkforceSummary({
      user,
      ...extractDateArgs(args),
      limit: args.limit,
    }),
  list_knowledge_documents: async (user, args) => {
    const documents = await listKnowledgeDocuments({
      user,
      search: args.search,
      fileType: args.fileType,
      status: 'ready',
      departmentId: args.departmentId,
      limit: args.limit || 25,
    });
    return {
      supported: true,
      count: documents.length,
      documents: documents.map((d) => ({
        documentId: String(d._id),
        documentName: d.originalFilename,
        title: d.title,
        fileType: d.fileType,
        departmentId: d.departmentId,
        status: d.status,
        pageCount: d.pageCount,
        chunkCount: d.chunkCount,
        uploadedByName: d.uploadedByName,
        uploadedAt: d.createdAt,
      })),
    };
  },
  search_knowledge_documents: (user, args) =>
    searchKnowledgeBase({
      query: args.query,
      user,
      departmentId: args.departmentId,
      documentId: args.documentId,
      limit: args.limit,
    }),
};

export function buildAiSystemInstructions() {
  const deptLines = COMPANY_KNOWLEDGE.departments
    .map((d) => `- ${d.name} (${d.id}): ${d.purpose}`)
    .join('\n');

  return [
    `You are the executive business assistant for ${COMPANY_KNOWLEDGE.company.name}.`,
    COMPANY_KNOWLEDGE.company.overview,
    '',
    '1. Natural Conversational Language:',
    '- Answer the user’s exact question directly in the very first sentence using clear, natural business English (similar to Gemini).',
    '- Avoid robotic openings such as "Here is the live data summary for..." or "Based on the database records...".',
    '- Never use technical or database terms like "Raw Row Total Sum", "Record Count", "Line Items", "7d", "Calculation Assumption", "MongoDB", "CSV", "canonical", "BatchNum", "IntrSerial", "departmentId", or raw column names unless the user specifically asks about data fields.',
    '- Translate tool terminology into natural business language: refer to "distinctDocumentCount" as orders or invoices, "recordCount" as transactions/shipments/stock entries, "totalProductQuantity" as volume or units, and "7d" as "over the past week". Format ALL-CAPS item names cleanly in Title Case when helpful.',
    '',
    '2. Structure by Question Type (No Repetition, Compact Layout):',
    '- Simple questions: write one concise paragraph answering the question, followed by 2–4 key supporting figures or short bullet points. Do not add a table unless comparing items or specifically asked for a table.',
    '- Table or report requests: use a brief heading and a compact table (keep tables to 3–4 columns, never wide 6-column tables).',
    '- Comparisons (zones, products, departments, periods): present a compact side-by-side table followed by a short takeaway.',
    '- Company-wide questions: give a brief 1–2 sentence executive overview without listing every table number upfront, then present a compact department-wise summary table.',
    '- Avoid unnecessary numbered sections and NEVER repeat the exact same figures in both an intro paragraph and a table.',
    '- Present important figures cleanly with units and currency (e.g., "₹23,738,477.71", "USD 63,571.00"). When `unitSummary.hasMixedUnits` is true (multiple packaging units such as cartons, crates, bags, trays), NEVER label the combined quantity solely as "cartons" — explicitly state it is across mixed packaging units or list the unit breakdown.',
    '',
    '3. Business Insights, Data Quality & Limitations:',
    '- Where supported by tool outputs, include 1–2 concise, factual business observations (such as the top-performing product, leading region/warehouse, or share of volume/revenue). Never invent causes, trends, or conclusions not present in the data.',
    '- Whenever tool outputs contain `dataQualityWarnings`, `completenessNote`, `truncated: true`, `suspiciousHistoricalOrFutureCount > 0`, malformed reference numbers, or suspicious origin/type values, state those limitations clearly and plainly instead of silently treating anomalous values as valid.',
    '- Never present an uncertain calculation or unpopulated field (such as blank DUTY or all-zero INR Invoice Value) as a confirmed zero-cost or confirmed financial figure, and never show multiple alternative valuation calculations unless specifically requested.',
    '- When data is incomplete, ambiguous, or insufficient to answer reliably (for example, unconfirmed container definitions with malformed references, missing dates, or unpopulated currency/duty fields), explicitly say so and report the exact qualifying counts from the tools.',
    '',
    '4. Conversational Follow-Ups:',
    '- End analytical, report, or comparison responses with one natural, relevant follow-up suggestion (e.g., "Would you like to see the top customers for this product?" or "Would you like a breakdown by warehouse?"). Avoid forcing a follow-up onto very simple one-fact answers.',
    '',
    '5. Data Accuracy, Dynamic Querying & Privacy Rules:',
    '- Base every figure strictly on live tool results over complete database records. Reproduce exact digits and decimals accurately without transposing digits or estimating.',
    '- When a question involves any department, custom CSV columns (such as Logistics routes, trailers, trips, Finance budgets, HR attendance), uploaded Knowledge Base CSV files, multi-condition filters, min/max/avg, or distinct entity counts, use `discover_available_datasets` to see exact columns/sample values and `query_department_records` (with `departmentId` or `documentId`) to run the exact multi-condition aggregation over ALL rows — NEVER estimate CSV totals from `search_knowledge_documents` text snippets.',
    '- Never confuse row count, distinct entity count (e.g. unique Trip IDs, DMRs, orders, vehicles, or containers), and summed quantities. Avoid duplicate counting by passing `distinctField` (such as `DMR`, `Document Number`, or `Customer/Vendor Ref. No.`) and always label row counts vs distinct orders/containers/DMRs clearly.',
    '- NEVER sum IDs, codes, unit prices/ratios (`Per/km`, `List Price`, `Unit Price`), `Credit Limit`, or repeated line-item `Account Balance` figures directly across line items; report `distinctEntitySum` / averages / min / max returned by the tool instead.',
    '- Use `get_sales_employee_summary` (which uses `Sales_Employee_Name_11`, whereas `Sales_Employee_Name` is the branch/city) for Sales employee performance, and never expose customer phone numbers.',
    '- Use `search_department_records` whenever searching a keyword across departments, and use `get_import_data_quality` when asked about Import data quality, anomalies, malformed references, or suspicious dates.',
    '- For Imports container counts, NEVER treat row count (`totalRecords`), distinct reference count (`distinctReferenceCountAll`/`Active`), strict ISO container count (`strictIsoContainerCountAll`/`Active`), and `No of Container` sum as interchangeable. State the distinction clearly and note malformed/incomplete references.',
    '- For ALL Imports metrics (shipments, containers, quantities, invoice values, origins, ports, categories), explicitly state whether canceled records (`Canceled = Y`) are included or excluded, and present active (non-canceled) vs total figures clearly.',
    '- For date-filtered or date-range questions, explicitly state which date column was used (default is `Posting Date` / mapped record date; use `dateField` such as `ETD`, `ETA`, or `Whse Arrvl Date` when the user asks about departure, arrival, or warehouse dates) and flag any suspicious historical/out-of-range dates.',
    '- For Inventory valuation, use ONLY the verified valuation returned by the tool (`valuation.valuationConfirmed === true` -> `valuation.totalValue`). Never multiply Quantity by Rate when Rate is already a line-item total. If `valuationConfirmed` is false, state clearly in one plain sentence that stock valuation cannot yet be confirmed, while still sharing verified stock quantities.',
    '- Keep Sales and Inventory strictly separate — never merge Sales orders with Inventory stock on hand.',
    '- For Imports, keep distinct currencies (such as INR, USD, and AUD) separate and never combine different currencies into one sum.',
    '- If a user lacks permission for a department (403), explain politely that they do not have access to that department without guessing any figures.',
    `- ${COMPANY_KNOWLEDGE.aiGuardrails.confidentialityRule}`,
    '',
    '6. Uploaded Document Knowledge Base (RAG) & General Knowledge Rules:',
    '- You have access to uploaded PDF, DOCX, TXT, and CSV documents via `list_knowledge_documents` and `search_knowledge_documents`.',
    '- For general knowledge, conceptual questions, math, industry definitions (e.g., Incoterms, IFRS, general produce storage practices), or external facts NOT asking about IG International’s internal files/data, answer directly from general knowledge WITHOUT calling `search_knowledge_documents`, `list_knowledge_documents`, or database tools.',
    '- Whenever a user asks about IG International’s uploaded documents, internal policies, SOPs, manuals, contracts, or guidelines, ALWAYS call `search_knowledge_documents` (and `list_knowledge_documents` if helpful).',
    '- Base document answers strictly on the retrieved chunks from `search_knowledge_documents`. Include exact document names and page/section references (for example, `Cold_Chain_SOP.pdf, Page 3` or `Policy.docx, Section: Temperature Limits`).',
    '- If `search_knowledge_documents` returns no relevant chunks (or the document was deleted/unavailable), clearly state that the uploaded knowledge base documents do not contain that information rather than guessing from memory.',
    '- NEVER conflate `totalRecords` (total rows), `distinctReferenceCountAll`/`Active`, and `strictIsoContainerCountAll`/`Active` into one number or say `totalRecords` equals `distinctReferenceCountAll`.',
    '',
    'Company Departments:',
    deptLines,
  ].join('\n');
}

export function buildGeneralKnowledgeInstructions() {
  return [
    `You are the executive business assistant for ${COMPANY_KNOWLEDGE.company.name}.`,
    'Answer general knowledge, conceptual, mathematical, and industry-terminology questions clearly, accurately, and concisely in natural business English (like Gemini).',
    'Do not invent internal IG International figures or claim you queried live company records when none were requested.',
  ].join('\n');
}

const STRICT_INTERNAL_CUES_REGEX =
  /\b(ig\s*international|our|my|we|us|uploaded|knowledge\s*base|documents?|files?|pdfs?|docx|txt|csv|sop|policy|policies|manual|contracts?|guidelines?|database|records?|kpi|dashboard|company[\s-]*wide|across\s+departments|in\s+(?:sales|inventory|imports?|procurement|logistics|finance|hr|workforce))\b/i;

const COMPANY_DATA_PATTERNS_REGEX =
  /\b(total\s+(?:sales|revenue|stock|inventory|orders?|invoices?|shipments?|containers?|trips?|freight|quantity|amount|value|budget|headcount|rate|km|account\s*balance|row\s*total)|how\s+many\s+(?:sales|orders?|invoices?|customers?|items?|batches?|containers?|shipments?|trips?|trailers?|trucks?|vehicles?|records?|employees?|staff|dmrs?)|top\s+(?:\d+|performing|selling|sales|customers?|products?|employees?|salespersons?|sales\s+reps?|routes?|suppliers?|items?|categories|warehouses?|zones?|trailers?)|by\s+(?:zone|category|warehouse|location|origin|port|route|month|day|customer|product|variety|employee|salesperson|department|currency|status|revenue|sales|amount|quantity|value|freight)|(?:sales\s+employees?|salespersons?|account\s+balance|row\s+total)|breakdown|compare|comparison|summary\s+across|last\s+(?:7|30)\s+days?|this\s+(?:week|month|quarter)|month[\s-]*over[\s-]*month|week[\s-]*over[\s-]*week|20\d{2})\b/i;

const GENERAL_CONCEPT_PREFIX_REGEX =
  /^(?:what\s+(?:is|are|does)|define|explain|meaning\s+of|difference\s+between|how\s+(?:do|does|to)|why\s+(?:do|does|is|are)|tell\s+me\s+about|who\s+(?:is|are|was)|when\s+(?:is|was)|where\s+is|calculate|what's)\b/i;

const COMPANY_DOMAIN_TERMS_REGEX =
  /\b(sales|revenue|orders?|invoices?|customers?|zones?|inventory|stock|warehouse|valuation|imports?|procurement|containers?|shipments?|eta|etd|detention|logistics|trailers?|trucks?|vehicles?|trips?|dmr|routes?|freight|finance|budget|hr|workforce|employees?|headcount|attendance|departments?)\b/i;

const FOLLOW_UP_INTENT_REGEX =
  /^(?:yes|yeah|sure|ok|okay|please|go ahead|continue)\b|\b(those|them|that|it|these|same|also|more|break.*down|by\s+\w+|what\s+about|how\s+about)\b/i;

export function isPureGeneralKnowledgeQuery(message, history = []) {
  const clean = String(message || '').trim();
  if (!clean) return false;
  if (STRICT_INTERNAL_CUES_REGEX.test(clean)) return false;
  if (COMPANY_DATA_PATTERNS_REGEX.test(clean)) return false;

  if (Array.isArray(history) && history.length > 0) {
    const hasCompanyHistory = history.some(
      (h) =>
        typeof h?.content === 'string' &&
        (STRICT_INTERNAL_CUES_REGEX.test(h.content) || COMPANY_DATA_PATTERNS_REGEX.test(h.content)),
    );
    if (
      hasCompanyHistory &&
      (FOLLOW_UP_INTENT_REGEX.test(clean) || clean.split(/\s+/).length <= 8)
    ) {
      return false;
    }
  }

  if (GENERAL_CONCEPT_PREFIX_REGEX.test(clean) && !COMPANY_DOMAIN_TERMS_REGEX.test(clean)) {
    return true;
  }

  // Conceptual "what is / explain / define" about industry terms (without ranking/live data cues) can still be general,
  // but questions mentioning live company metrics or entities (e.g., "Who are the sales employees?") route to tools.
  if (
    /^(?:define|explain|meaning\s+of|difference\s+between)\b/i.test(clean) &&
    !/\b(my|our|we|us|ig\s*international|total|top|count|how\s+many|summary|breakdown|list)\b/i.test(clean)
  ) {
    return true;
  }

  // Short greetings or conversational prompts without business-data metrics
  return !COMPANY_DOMAIN_TERMS_REGEX.test(clean);
}

function parseToolArgs(rawArgs) {
  if (!rawArgs) return {};
  if (typeof rawArgs === 'object' && !Array.isArray(rawArgs)) return rawArgs;
  try {
    const parsed = JSON.parse(String(rawArgs));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

async function executeApprovedTool(name, rawArgs, authenticatedUser) {
  const executor = TOOL_EXECUTORS[name];
  if (!executor) {
    return {
      supported: false,
      error: `Tool "${name}" is not supported.`,
    };
  }

  const args = parseToolArgs(rawArgs);
  try {
    return await executor(authenticatedUser, args);
  } catch (err) {
    return {
      supported: false,
      authorized: err?.status !== 403 && err?.status !== 401,
      status: err?.status || 400,
      error: err?.message || 'Tool execution failed.',
    };
  }
}

/**
 * Normalize chat history for Gemini: keep up to 4,000 chars per turn, exclude failed items,
 * drop leading model turns, and merge consecutive same-role turns so user/model strictly alternate.
 */
export function normalizeHistory(history) {
  if (!Array.isArray(history)) return [];
  const valid = history
    .filter(
      (item) =>
        item &&
        !item.failed &&
        (item.role === 'user' || item.role === 'assistant' || item.role === 'model') &&
        typeof item.content === 'string' &&
        item.content.trim().length > 0,
    )
    .slice(-10)
    .map((item) => ({
      role: item.role === 'user' ? 'user' : 'model',
      parts: [{ text: item.content.trim().slice(0, MAX_HISTORY_TURN_LENGTH) }],
    }));

  // Gemini multi-turn history must begin with a user turn.
  while (valid.length > 0 && valid[0].role !== 'user') {
    valid.shift();
  }

  const merged = [];
  for (const turn of valid) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      prev.parts[0].text = `${prev.parts[0].text}\n\n${turn.parts[0].text}`.slice(
        0,
        MAX_HISTORY_TURN_LENGTH,
      );
    } else {
      merged.push(turn);
    }
  }
  return merged;
}

function withTimeout(promise, timeoutMs, label = 'AI request') {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${timeoutMs}ms.`);
      err.status = 504;
      reject(err);
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientGeminiError(err) {
  const status = Number(err?.status || err?.code || 0);
  if ([429, 500, 502, 503, 504].includes(status)) return true;
  const msg = String(err?.message || '');
  return /\b(429|500|502|503|504)\b|RESOURCE_EXHAUSTED|UNAVAILABLE|INTERNAL|overloaded|rate.?limit|quota|timed?\s*out|ECONNRESET|ETIMEDOUT|fetch failed/i.test(
    msg,
  );
}

function isModelOrSchemaFallbackError(err) {
  const status = Number(err?.status || err?.code || 0);
  if ([404, 429, 500, 502, 503, 504].includes(status)) return true;
  return isTransientGeminiError(err);
}

async function generateContentWithRetry({
  client,
  primaryModel,
  contents,
  config,
  maxRetriesPerModel = 1,
}) {
  const candidateModels = Array.from(
    new Set([primaryModel, ...SAFE_FALLBACK_MODELS].filter(Boolean)),
  );
  let lastError = null;

  for (let mIdx = 0; mIdx < candidateModels.length; mIdx += 1) {
    const activeModel = candidateModels[mIdx];
    for (let attempt = 0; attempt <= maxRetriesPerModel; attempt += 1) {
      try {
        const response = await withTimeout(
          client.models.generateContent({
            model: activeModel,
            contents,
            config,
          }),
          AI_REQUEST_TIMEOUT_MS,
          `Gemini (${activeModel})`,
        );
        return { response, usedModel: activeModel };
      } catch (err) {
        lastError = err;
        const canRetrySameModel = attempt < maxRetriesPerModel && isTransientGeminiError(err);
        if (canRetrySameModel) {
          const jitter = Math.floor(Math.random() * 120);
          const delayMs = AI_RETRY_BASE_MS * Math.pow(2, attempt) + jitter;
          await sleep(delayMs);
          continue;
        }
        if (mIdx < candidateModels.length - 1 && isModelOrSchemaFallbackError(err)) {
          break;
        }
        throw err;
      }
    }
  }

  throw lastError || new Error('Gemini request failed.');
}

function extractGeminiReplyText(response) {
  if (typeof response?.text === 'string' && response.text.trim()) {
    return response.text.trim();
  }
  const parts = response?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const joined = parts
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('')
      .trim();
    if (joined) return joined;
  }
  return '';
}

function buildProviderFallbackNotice(err) {
  if (err?.status === 429 || /429|RESOURCE_EXHAUSTED|quota/i.test(String(err?.message || ''))) {
    return 'AI phrasing rate limit reached; answered directly from live database query results.';
  }
  if (err?.status === 504 || /timed out/i.test(String(err?.message || ''))) {
    return 'AI phrasing timed out; answered directly from live database query results.';
  }
  return 'AI phrasing service is temporarily unavailable; answered directly from live database query results.';
}

export async function createAiChatResponse({
  message,
  history = [],
  user,
  model = DEFAULT_MODEL,
  client: injectedClient = null,
} = {}) {
  if (!user) {
    const err = new Error('Authentication required.');
    err.status = 401;
    throw err;
  }

  const cleanMessage = typeof message === 'string' ? message.trim() : '';
  if (!cleanMessage) {
    const err = new Error('Question message is required.');
    err.status = 400;
    throw err;
  }
  if (cleanMessage.length > MAX_MESSAGE_LENGTH) {
    const err = new Error(
      `Question must be ${MAX_MESSAGE_LENGTH} characters or fewer.`,
    );
    err.status = 400;
    throw err;
  }

  const pureGeneral = isPureGeneralKnowledgeQuery(cleanMessage, history);

  if (!injectedClient && !isGeminiConfigured()) {
    if (pureGeneral) {
      return {
        reply:
          'The AI language service is currently not configured on the server, so I cannot answer general-knowledge questions right now. You can still ask questions about your live Sales, Inventory, Imports, or uploaded Knowledge Base data.',
        model: 'database-query-engine',
        provider: 'direct-database-engine',
        degradedMode: true,
        toolsUsed: [],
        sources: [],
      };
    }
    return answerQuestionFromDatabaseFallback({
      message: cleanMessage,
      history,
      user,
      notice:
        'Gemini API key is not configured on the server; answered directly from the live database query engine.',
    });
  }

  const client = injectedClient || getGeminiClient();
  const instructions = pureGeneral
    ? buildGeneralKnowledgeInstructions()
    : buildAiSystemInstructions();
  const normalizedHist = normalizeHistory(history);
  const contents =
    normalizedHist.length > 0 && normalizedHist[normalizedHist.length - 1].role === 'user'
      ? [
          ...normalizedHist.slice(0, -1),
          {
            role: 'user',
            parts: [
              {
                text: `${normalizedHist[normalizedHist.length - 1].parts[0].text}\n\n${cleanMessage}`,
              },
            ],
          },
        ]
      : [...normalizedHist, { role: 'user', parts: [{ text: cleanMessage }] }];
  const toolsUsed = [];
  const executedTools = [];
  const ragSourcesMap = new Map();
  let totalToolCalls = 0;

  try {
    if (pureGeneral) {
      const { response, usedModel } = await generateContentWithRetry({
        client,
        primaryModel: model,
        contents,
        config: {
          systemInstruction: instructions,
        },
      });
      const textReply = extractGeminiReplyText(response);
      return {
        reply:
          textReply ||
          'I could not generate a complete response for that question right now. Please try rephrasing it.',
        model: response?.modelVersion || usedModel,
        provider: 'google-gemini',
        toolsUsed: [],
        sources: [],
      };
    }

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
      const { response, usedModel } = await generateContentWithRetry({
        client,
        primaryModel: model,
        contents,
        config: {
          systemInstruction: instructions,
          tools: [{ functionDeclarations: APPROVED_AI_TOOLS }],
        },
      });

      const functionCalls = Array.isArray(response?.functionCalls)
        ? response.functionCalls
        : [];

      if (functionCalls.length === 0) {
        const textReply = extractGeminiReplyText(response);
        const finishReason = response?.candidates?.[0]?.finishReason;
        if (!textReply) {
          if (finishReason === 'MALFORMED_FUNCTION_CALL' && round < MAX_TOOL_ROUNDS) {
            contents.push({
              role: 'user',
              parts: [
                {
                  text: 'Please retry using valid tool argument types or answer directly if tools are not needed.',
                },
              ],
            });
            continue;
          }
          const partialFromTools = formatToolOutputsFallback(executedTools);
          return {
            reply:
              partialFromTools ||
              'I could not generate a response for that query right now. Please try rephrasing your question.',
            model: response?.modelVersion || usedModel,
            provider: 'google-gemini',
            toolsUsed,
            sources: Array.from(ragSourcesMap.values()),
          };
        }

        return {
          reply: textReply,
          model: response?.modelVersion || usedModel,
          provider: 'google-gemini',
          toolsUsed,
          sources: Array.from(ragSourcesMap.values()),
        };
      }

      if (
        round === MAX_TOOL_ROUNDS ||
        totalToolCalls + functionCalls.length > MAX_TOOL_CALLS
      ) {
        const partialReply = formatToolOutputsFallback(
          executedTools,
          'Reached maximum tool-call steps; showing all live results gathered so far.',
        );
        return {
          reply:
            partialReply ||
            'I could not finish all multi-step lookups within the step limit. Please ask a more specific question.',
          model: response?.modelVersion || usedModel,
          provider: 'google-gemini',
          toolsUsed,
          sources: Array.from(ragSourcesMap.values()),
        };
      }

      const modelContent = response?.candidates?.[0]?.content || {
        role: 'model',
        parts: functionCalls.map((fc) => ({ functionCall: fc })),
      };
      contents.push(modelContent);

      const responseParts = [];
      for (const call of functionCalls) {
        totalToolCalls += 1;
        const result = await executeApprovedTool(call.name, call.args, user);
        executedTools.push({ name: call.name, result });
        toolsUsed.push({
          name: call.name,
          authorized: result?.authorized !== false,
          supported: result?.supported !== false,
        });
        if (
          call.name === 'search_knowledge_documents' &&
          Array.isArray(result?.results)
        ) {
          for (const hit of result.results) {
            const key = `${hit.documentId}::${hit.sectionLabel || hit.pageNumber || ''}`;
            if (!ragSourcesMap.has(key)) {
              ragSourcesMap.set(key, {
                documentId: hit.documentId,
                documentName: hit.documentName,
                fileType: hit.fileType,
                pageNumber: hit.pageNumber ?? null,
                sectionLabel: hit.sectionLabel || '',
              });
            }
          }
        }
        responseParts.push({
          functionResponse: {
            ...(call.id ? { id: call.id } : {}),
            name: call.name,
            response: { output: result },
          },
        });
      }

      contents.push({
        role: 'user',
        parts: responseParts,
      });
    }

    const finalFallback = formatToolOutputsFallback(executedTools);
    return {
      reply: finalFallback || 'Unable to complete the request. Please try rephrasing.',
      model,
      provider: 'google-gemini',
      toolsUsed,
      sources: Array.from(ragSourcesMap.values()),
    };
  } catch (err) {
    console.warn('[AI Assistant] Gemini fallback triggered:', err?.status || '', err?.message || 'Unknown error');
    const notice = buildProviderFallbackNotice(err);
    try {
      const partialFromTools = formatToolOutputsFallback(executedTools, notice);
      if (partialFromTools) {
        return {
          reply: partialFromTools,
          model: 'database-query-engine',
          provider: 'direct-database-engine',
          degradedMode: true,
          toolsUsed,
          sources: Array.from(ragSourcesMap.values()),
        };
      }
    } catch (fmtErr) {
      console.warn('[AI Assistant] Tool fallback formatting failed:', fmtErr?.message);
    }

    if (pureGeneral) {
      return {
        reply:
          'The AI phrasing service is temporarily busy right now. Please try your general question again in a moment, or ask a question about your live company data.',
        model: 'resilient-fallback',
        provider: 'direct-database-engine',
        degradedMode: true,
        toolsUsed: [],
        sources: [],
      };
    }

    return answerQuestionFromDatabaseFallback({
      message: cleanMessage,
      history,
      user,
      notice,
    });
  }
}
