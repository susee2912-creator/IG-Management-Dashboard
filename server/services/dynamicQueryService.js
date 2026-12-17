import fs from 'node:fs/promises';
import mongoose from 'mongoose';
import { APP_ENV } from '../config/env.js';
import { userHasDepartmentAccess } from '../middleware/auth.js';
import { CsvUpload } from '../models/CsvUpload.js';
import { Department } from '../models/Department.js';
import { DepartmentRecord } from '../models/DepartmentRecord.js';
import { KnowledgeDocument } from '../models/KnowledgeDocument.js';
import { parseCsvBuffer, parseFlexibleDate, parseFlexibleNumber } from './csvService.js';
import {
  classifyNumericColumn,
  detectCurrencyFromRecord,
  isImportRowCanceled,
  normalizeDepartmentId,
  resolveDateWindow,
  sanitizeCustomerDisplayName,
  verifyInventoryValuationBasis,
} from './dashboardService.js';
import {
  getPermittedKnowledgeScopes,
  userCanReadKnowledgeDoc,
} from './ragService.js';

const SENSITIVE_FIELD_PATTERN =
  /password|token|secret|api.?key|mobile|phone|whatsapp|contact.?no|email|salary|wage|ctc|bank.?account|iban|aadhaar|ssn/i;

const ALLOWED_DATE_RANGES = new Set([
  'all',
  'today',
  '7d',
  '30d',
  'quarter',
  'custom',
]);

function createHttpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function isRestrictedField(fieldName) {
  return SENSITIVE_FIELD_PATTERN.test(String(fieldName || '').trim());
}

function roundTwo(val) {
  return Number(Number(val || 0).toFixed(2));
}

function readCleanString(val, fallback = 'Unspecified') {
  if (val === null || val === undefined) return fallback;
  const trimmed = String(val).trim();
  return trimmed || fallback;
}

/**
 * Normalize unit/text tokens so queries like "40 feet", "40ft", "40 ft", and "40'" match reliably.
 */
export function normalizeSmartText(val) {
  return String(val ?? '')
    .toLowerCase()
    .replace(/['’′]/g, 'ft')
    .replace(/\b(\d+)\s*(?:feet|foot|ft)\b/g, '$1ft')
    .replace(/\b(\d+)\s*(?:kilograms?|kgs?)\b/g, '$1kg')
    .replace(/\b(\d+)\s*(?:metric\s*tons?|mt|tons?)\b/g, '$1mt')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesSmartContains(candidateRaw, queryRaw) {
  const candStr = String(candidateRaw ?? '').toLowerCase().trim();
  const queryStr = String(queryRaw ?? '').toLowerCase().trim();
  if (!queryStr) return true;
  if (candStr.includes(queryStr)) return true;

  const normCand = normalizeSmartText(candidateRaw);
  const normQuery = normalizeSmartText(queryRaw);
  if (!normQuery) return true;
  if (normCand.includes(normQuery)) return true;

  const queryTokens = normQuery
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !['the', 'and', 'for', 'with', 'did', 'take'].includes(t));
  if (queryTokens.length > 0) {
    return queryTokens.every((tok) => normCand.includes(tok));
  }
  return false;
}

function resolveFieldNameCaseInsensitive(availableFields, requestedField) {
  const clean = String(requestedField || '').trim();
  if (!clean) return '';
  if (availableFields.includes(clean)) return clean;

  const lower = clean.toLowerCase();
  const exactCi = availableFields.find((f) => f.toLowerCase() === lower);
  if (exactCi) return exactCi;

  const normRequested = normalizeSmartText(clean);
  const normCi = availableFields.find((f) => normalizeSmartText(f) === normRequested);
  return normCi || clean;
}

function detectCurrency(rec) {
  return detectCurrencyFromRecord(rec);
}

function looksMonetaryColumn(colName, dept) {
  const clean = String(colName || '').trim();
  if (!clean) return false;
  if (dept?.csvMapping?.amountColumn && clean.toLowerCase() === dept.csvMapping.amountColumn.toLowerCase()) {
    return true;
  }
  return /amount|value|revenue|cost|price|freight|duty|fee|total|charge|rate|expense|budget|income/i.test(
    clean,
  );
}

function readNumericFromRecord(rec, fieldName, dept) {
  if (!fieldName) return null;
  const c = rec?.canonical || {};
  if (
    dept?.csvMapping?.quantityColumn &&
    fieldName.toLowerCase() === dept.csvMapping.quantityColumn.toLowerCase() &&
    typeof c.quantity === 'number' &&
    Number.isFinite(c.quantity)
  ) {
    return c.quantity;
  }
  if (
    dept?.csvMapping?.amountColumn &&
    fieldName.toLowerCase() === dept.csvMapping.amountColumn.toLowerCase() &&
    typeof c.amount === 'number' &&
    Number.isFinite(c.amount)
  ) {
    return c.amount;
  }
  const raw = rec?.data?.[fieldName];
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const parsed = parseFlexibleNumber(raw);
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

function evaluateFilter(rec, filter, availableFields) {
  const rawOp = String(filter?.operator || 'smart_contains')
    .trim()
    .toLowerCase();
  const rawField = String(filter?.field || '').trim();
  const val = filter?.value;
  const vals = Array.isArray(filter?.values) ? filter.values : null;

  if (rawField && isRestrictedField(rawField)) {
    throw createHttpError(
      403,
      `Field "${rawField}" contains restricted personal information and cannot be filtered.`,
    );
  }

  // Search across all non-sensitive fields if field is omitted or 'any_field'
  if (!rawField || rawField === '*' || rawField.toLowerCase() === 'any_field') {
    const data = rec?.data || {};
    const target = String(val ?? '').trim();
    if (!target) return true;
    for (const [k, v] of Object.entries(data)) {
      if (isRestrictedField(k)) continue;
      if (v === null || v === undefined || String(v).trim() === '') continue;
      if (matchesSmartContains(v, target)) return true;
    }
    return false;
  }

  const field = resolveFieldNameCaseInsensitive(availableFields, rawField);
  if (isRestrictedField(field)) {
    throw createHttpError(
      403,
      `Field "${field}" contains restricted personal information and cannot be filtered.`,
    );
  }

  const cellRaw = rec?.data?.[field];
  const cellStr = cellRaw === null || cellRaw === undefined ? '' : String(cellRaw).trim();

  if (rawOp === 'is_empty') return cellStr === '';
  if (rawOp === 'not_empty') return cellStr !== '';

  if (rawOp === 'eq' || rawOp === 'equals') {
    if (cellStr.toLowerCase() === String(val ?? '').trim().toLowerCase()) return true;
    const cellNum = parseFlexibleNumber(cellStr);
    const valNum = parseFlexibleNumber(val);
    if (
      typeof cellNum === 'number' &&
      Number.isFinite(cellNum) &&
      typeof valNum === 'number' &&
      Number.isFinite(valNum)
    ) {
      return cellNum === valNum;
    }
    return normalizeSmartText(cellStr) === normalizeSmartText(val);
  }

  if (rawOp === 'neq' || rawOp === 'not_equals') {
    return !evaluateFilter(rec, { ...filter, operator: 'eq' }, availableFields);
  }

  if (rawOp === 'in') {
    const list = (vals || [val]).map((x) => normalizeSmartText(x));
    return list.includes(normalizeSmartText(cellStr));
  }

  if (rawOp === 'not_in') {
    const list = (vals || [val]).map((x) => normalizeSmartText(x));
    return !list.includes(normalizeSmartText(cellStr));
  }

  if (rawOp === 'contains') {
    return cellStr.toLowerCase().includes(String(val ?? '').trim().toLowerCase());
  }

  if (rawOp === 'not_contains') {
    return !matchesSmartContains(cellStr, val);
  }

  if (rawOp === 'gt' || rawOp === 'gte' || rawOp === 'lt' || rawOp === 'lte' || rawOp === 'between') {
    const cellNum = parseFlexibleNumber(cellStr);
    const targetNum = parseFlexibleNumber(val);
    if (
      typeof cellNum === 'number' &&
      Number.isFinite(cellNum) &&
      typeof targetNum === 'number' &&
      Number.isFinite(targetNum)
    ) {
      if (rawOp === 'gt') return cellNum > targetNum;
      if (rawOp === 'gte') return cellNum >= targetNum;
      if (rawOp === 'lt') return cellNum < targetNum;
      if (rawOp === 'lte') return cellNum <= targetNum;
      if (rawOp === 'between' && vals?.length >= 2) {
        const hi = parseFlexibleNumber(vals[1]);
        const lo = parseFlexibleNumber(vals[0]);
        return (
          typeof lo === 'number' &&
          typeof hi === 'number' &&
          cellNum >= lo &&
          cellNum <= hi
        );
      }
    }

    const cellDate = parseFlexibleDate(cellStr);
    if (cellDate instanceof Date) {
      const targetDate = parseFlexibleDate(val);
      if (rawOp === 'gt' && targetDate instanceof Date) return cellDate > targetDate;
      if (rawOp === 'gte' && targetDate instanceof Date) return cellDate >= targetDate;
      if (rawOp === 'lt' && targetDate instanceof Date) return cellDate < targetDate;
      if (rawOp === 'lte' && targetDate instanceof Date) return cellDate <= targetDate;
      if (rawOp === 'between' && vals?.length >= 2) {
        const d1 = parseFlexibleDate(vals[0]);
        const d2 = parseFlexibleDate(vals[1]);
        if (d1 instanceof Date && d2 instanceof Date) {
          return cellDate >= d1 && cellDate <= d2;
        }
      }
    }
    return false;
  }

  // Default: smart_contains (handles "40 feet" vs "40FT", etc.)
  return matchesSmartContains(cellStr, val);
}

function collectDepartmentFieldProfile(records, latestUploadHeaders = []) {
  const fieldSet = new Set(Array.isArray(latestUploadHeaders) ? latestUploadHeaders : []);
  const stats = new Map();

  const ensureField = (name) => {
    if (!stats.has(name)) {
      stats.set(name, {
        name,
        nonEmptyCount: 0,
        numericCount: 0,
        dateCount: 0,
        sampleValues: new Map(),
      });
    }
    return stats.get(name);
  };

  for (const h of fieldSet) {
    if (!isRestrictedField(h)) ensureField(h);
  }

  const sampleLimit = Math.min(records.length, 200);
  for (let i = 0; i < sampleLimit; i += 1) {
    const data = records[i]?.data || {};
    for (const [k, v] of Object.entries(data)) {
      if (isRestrictedField(k)) continue;
      fieldSet.add(k);
      const st = ensureField(k);
      const str = v === null || v === undefined ? '' : String(v).trim();
      if (!str) continue;
      st.nonEmptyCount += 1;

      const num = parseFlexibleNumber(str);
      if (typeof num === 'number' && Number.isFinite(num)) {
        st.numericCount += 1;
      } else {
        const parsedDate = parseFlexibleDate(str);
        if (parsedDate instanceof Date) {
          st.dateCount += 1;
        }
      }

      if (st.sampleValues.size < 25) {
        const shortSample = str.length > 48 ? `${str.slice(0, 45)}...` : str;
        st.sampleValues.set(shortSample, (st.sampleValues.get(shortSample) || 0) + 1);
      }
    }
  }

  const fields = [];
  const numericFields = [];
  const nonSummableNumericFields = [];
  const dateFields = [];
  const categoricalFields = [];

  for (const st of stats.values()) {
    let type = 'text';
    if (st.nonEmptyCount > 0) {
      if (st.numericCount / st.nonEmptyCount >= 0.8) {
        const numCls = classifyNumericColumn(st.name);
        if (numCls.summable) {
          type = 'numeric';
          numericFields.push(st.name);
        } else {
          type = `non_summable_${numCls.kind}`;
          nonSummableNumericFields.push(st.name);
        }
      } else if (st.dateCount / st.nonEmptyCount >= 0.8) {
        type = 'date';
        dateFields.push(st.name);
      } else {
        type = 'categorical';
        categoricalFields.push(st.name);
      }
    }
    const isNameCol = /customer|bp\s*name|client|supplier|driver/i.test(st.name);
    const topValues = Array.from(st.sampleValues.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([value]) => (isNameCol ? sanitizeCustomerDisplayName(value, value) : value));

    fields.push({
      name: st.name,
      type,
      sampleValues: topValues,
    });
  }

  return {
    allFields: Array.from(fieldSet).filter((f) => !isRestrictedField(f)),
    numericFields,
    nonSummableNumericFields,
    dateFields,
    categoricalFields,
    fields,
  };
}

const KB_CSV_CACHE = new Map();
const MAX_KB_CSV_CACHE_ENTRIES = 12;

export async function loadKnowledgeCsvRecords(doc) {
  if (!doc?.storedPath) {
    throw createHttpError(404, 'Knowledge CSV file path is missing.');
  }
  const cacheKey = `${String(doc._id || doc.storedPath)}::${doc.fileHash || doc.updatedAt || ''}`;
  if (KB_CSV_CACHE.has(cacheKey)) {
    return KB_CSV_CACHE.get(cacheKey);
  }

  let buf;
  try {
    buf = await fs.readFile(doc.storedPath);
  } catch {
    throw createHttpError(
      404,
      `Original CSV file for "${doc.originalFilename}" is missing on disk.`,
    );
  }
  const { headers: rawHeaders, rows } = parseCsvBuffer(buf);
  const headers = rawHeaders.map((h) => String(h || '').replace(/\s+/g, ' ').trim());
  const records = rows.map((r) => {
    const cleanData = {};
    for (let i = 0; i < rawHeaders.length; i += 1) {
      cleanData[headers[i]] = r.raw[rawHeaders[i]] ?? '';
    }
    return { data: cleanData, recordDate: null };
  });
  const payload = { headers, records };
  if (KB_CSV_CACHE.size >= MAX_KB_CSV_CACHE_ENTRIES) {
    const oldestKey = KB_CSV_CACHE.keys().next().value;
    KB_CSV_CACHE.delete(oldestKey);
  }
  KB_CSV_CACHE.set(cacheKey, payload);
  return payload;
}

export async function findPermittedDepartmentKnowledgeCsvs(user, departmentId) {
  if (!user || !departmentId) return [];
  const docs = await KnowledgeDocument.find({
    environment: APP_ENV,
    fileType: 'csv',
    status: 'ready',
    departmentId,
  })
    .select('_id originalFilename title departmentId storedPath fileHash createdAt updatedAt')
    .sort({ createdAt: -1 })
    .limit(10)
    .lean();
  return docs.filter((d) => userCanReadKnowledgeDoc(user, d));
}

/**
 * Discover all permitted datasets, record counts, mapped fields, and exact column schemas
 * across Sales, Inventory, Imports, Logistics, Finance, HR, and uploaded Knowledge Base CSVs.
 */
export async function discoverAvailableDatasets({ user } = {}) {
  if (!user) throw createHttpError(401, 'Authentication required.');

  const allDepartments = await Department.find().sort({ code: 1 }).lean();
  const permitted = allDepartments.filter((d) =>
    userHasDepartmentAccess(user, d.id, 'read'),
  );

  const datasets = [];
  for (const dept of permitted) {
    const [recordCount, latestUpload, sampleRecords] = await Promise.all([
      DepartmentRecord.countDocuments({
        environment: APP_ENV,
        departmentId: dept.id,
      }),
      CsvUpload.findOne({ environment: APP_ENV, departmentId: dept.id })
        .sort({ createdAt: -1 })
        .select('originalFilename headers createdAt')
        .lean(),
      DepartmentRecord.find({ environment: APP_ENV, departmentId: dept.id })
        .limit(120)
        .select('data recordDate')
        .lean(),
    ]);

    const profile =
      recordCount > 0
        ? collectDepartmentFieldProfile(sampleRecords, latestUpload?.headers || [])
        : {
            allFields: [],
            numericFields: [],
            dateFields: [],
            categoricalFields: [],
            fields: [],
          };

    const compactMapping = Object.fromEntries(
      Object.entries(dept.csvMapping || {}).filter(
        ([, v]) => (Array.isArray(v) ? v.length > 0 : Boolean(v)),
      ),
    );

    datasets.push({
      sourceType: 'department',
      departmentId: dept.id,
      departmentName: dept.name,
      hasData: recordCount > 0,
      recordCount,
      csvFormatName: dept.csvFormatName,
      latestUploadFilename: latestUpload?.originalFilename || null,
      latestUploadedAt: latestUpload?.createdAt || null,
      csvMapping: compactMapping,
      numericFields: profile.numericFields,
      nonSummableNumericFields: profile.nonSummableNumericFields,
      dateFields: profile.dateFields,
      categoricalFields: profile.categoricalFields,
      fields: profile.fields,
    });
  }

  // Also discover permitted CSV files uploaded into the Knowledge Base
  const permittedScopes = getPermittedKnowledgeScopes(user);
  const kbCsvQuery = {
    environment: APP_ENV,
    fileType: 'csv',
    status: 'ready',
    ...(permittedScopes ? { departmentId: { $in: permittedScopes } } : {}),
  };
  const kbCsvDocs = await KnowledgeDocument.find(kbCsvQuery)
    .select('_id originalFilename title departmentId storedPath fileHash createdAt updatedAt')
    .sort({ createdAt: -1 })
    .limit(25)
    .lean();

  const knowledgeCsvDocuments = [];
  for (const doc of kbCsvDocs) {
    try {
      const { headers, records } = await loadKnowledgeCsvRecords(doc);
      const profile = collectDepartmentFieldProfile(records, headers);
      knowledgeCsvDocuments.push({
        sourceType: 'knowledge_csv',
        documentId: String(doc._id),
        departmentId: doc.departmentId,
        departmentName: `${doc.originalFilename} (Knowledge Base CSV)`,
        originalFilename: doc.originalFilename,
        hasData: records.length > 0,
        recordCount: records.length,
        latestUploadFilename: doc.originalFilename,
        latestUploadedAt: doc.createdAt,
        numericFields: profile.numericFields,
        nonSummableNumericFields: profile.nonSummableNumericFields,
        dateFields: profile.dateFields,
        categoricalFields: profile.categoricalFields,
        fields: profile.fields,
      });
    } catch {
      // Skip if file missing on disk
    }
  }

  return {
    supported: true,
    permittedDepartmentCount: datasets.length,
    departmentsWithDataCount: datasets.filter((d) => d.hasData).length,
    datasets,
    knowledgeCsvCount: knowledgeCsvDocuments.length,
    knowledgeCsvDocuments,
  };
}

/**
 * Reusable dynamic query engine across ANY permitted department and ANY CSV schema.
 * Supports multi-condition filters, count, distinctCount, sum/avg/min/max, multi-column groupBy,
 * date filters on any date column, and time trends.
 */
export async function queryDepartmentAnalytics({
  user,
  departmentId = '',
  documentId = '',
  filters = [],
  filterLogic = 'AND',
  groupBy = [],
  metricFields = [],
  distinctField = '',
  sortBy = 'recordCount',
  sortOrder = 'desc',
  dateRange = 'all',
  startDate,
  endDate,
  dateField = '',
  trendGranularity = '',
  limit = 15,
} = {}) {
  if (!user) throw createHttpError(401, 'Authentication required.');

  const normalizedRange = String(dateRange || 'all').trim().toLowerCase();
  if (!ALLOWED_DATE_RANGES.has(normalizedRange)) {
    throw createHttpError(
      400,
      'Invalid dateRange. Allowed values: all, today, 7d, 30d, quarter, custom.',
    );
  }
  if (startDate && Number.isNaN(Date.parse(startDate))) {
    throw createHttpError(400, 'Invalid startDate format.');
  }
  if (endDate && Number.isNaN(Date.parse(endDate))) {
    throw createHttpError(400, 'Invalid endDate format.');
  }
  if (startDate && endDate && new Date(startDate) > new Date(endDate)) {
    throw createHttpError(400, 'startDate cannot be after endDate.');
  }

  const dateWindow = resolveDateWindow(normalizedRange, startDate, endDate);
  const safeLimit = Math.min(Math.max(Number(limit) || 15, 1), 100);

  const rawDeptInput = String(departmentId || '').trim();
  const cleanDocId =
    String(documentId || '').trim() ||
    (rawDeptInput.startsWith('knowledge:') ? rawDeptInput.slice(10) : '');
  const rawDeptId = cleanDocId ? rawDeptInput : normalizeDepartmentId(rawDeptInput);

  let dept = null;
  let rawRecords = [];
  let latestHeaders = [];
  let sourceFilename = null;
  let sourceLabel = '';
  let sourceDeptId = rawDeptId;
  let useMongoRecordDate = false;
  let mappedDateCol = '';
  const cleanDateField = String(dateField || '').trim();

  if (cleanDocId) {
    if (!mongoose.isValidObjectId(cleanDocId)) {
      throw createHttpError(400, 'Invalid documentId.');
    }
    const kbDoc = await KnowledgeDocument.findOne({
      _id: cleanDocId,
      environment: APP_ENV,
      fileType: 'csv',
    }).lean();
    if (!kbDoc) {
      throw createHttpError(404, 'Knowledge Base CSV document was not found.');
    }
    if (!userCanReadKnowledgeDoc(user, kbDoc)) {
      throw createHttpError(
        403,
        'You do not have permission to query this Knowledge Base CSV.',
      );
    }
    const loaded = await loadKnowledgeCsvRecords(kbDoc);
    rawRecords = loaded.records;
    latestHeaders = loaded.headers;
    sourceFilename = kbDoc.originalFilename;
    sourceLabel = `${kbDoc.originalFilename} (Knowledge Base CSV)`;
    sourceDeptId = kbDoc.departmentId || 'general';
    dept = { id: sourceDeptId, name: sourceLabel, csvMapping: {} };
  } else {
    if (!rawDeptId) {
      throw createHttpError(400, 'departmentId or documentId is required.');
    }
    if (!userHasDepartmentAccess(user, rawDeptId, 'read')) {
      throw createHttpError(
        403,
        `You do not have read permission for department "${rawDeptId}".`,
      );
    }

    dept = await Department.findOne({ id: rawDeptId }).lean();
    if (!dept) {
      throw createHttpError(404, `Department "${rawDeptId}" was not found.`);
    }
    sourceLabel = dept.name;
    sourceDeptId = dept.id;
    mappedDateCol = dept.csvMapping?.dateColumn || '';
    useMongoRecordDate =
      !cleanDateField ||
      cleanDateField.toLowerCase() === 'recorddate' ||
      (mappedDateCol && cleanDateField.toLowerCase() === mappedDateCol.toLowerCase());

    const mongoQuery = {
      environment: APP_ENV,
      departmentId: rawDeptId,
      ...(useMongoRecordDate && dateWindow ? { recordDate: dateWindow } : {}),
    };

    const [dbRecords, latestUpload] = await Promise.all([
      DepartmentRecord.find(mongoQuery).select('canonical recordDate data').lean(),
      CsvUpload.findOne({ environment: APP_ENV, departmentId: rawDeptId })
        .sort({ createdAt: -1 })
        .select('originalFilename headers createdAt')
        .lean(),
    ]);
    rawRecords = dbRecords;
    latestHeaders = latestUpload?.headers || [];
    sourceFilename = latestUpload?.originalFilename || null;

    if (rawRecords.length === 0) {
      const totalAllDates = dateWindow
        ? await DepartmentRecord.countDocuments({
            environment: APP_ENV,
            departmentId: rawDeptId,
          })
        : 0;

      // If no DepartmentRecord exists yet (e.g. Logistics KB CSV), fall back to permitted department-scoped KB CSV
      if (totalAllDates === 0) {
        const deptKbCsvs = await findPermittedDepartmentKnowledgeCsvs(user, rawDeptId);
        if (deptKbCsvs.length > 0) {
          const kbDoc = deptKbCsvs[0];
          const loaded = await loadKnowledgeCsvRecords(kbDoc);
          rawRecords = loaded.records;
          latestHeaders = loaded.headers;
          sourceFilename = kbDoc.originalFilename;
          sourceLabel = `${dept.name} (${kbDoc.originalFilename})`;
          useMongoRecordDate = false;
        }
      }

      if (rawRecords.length === 0) {
        return {
          supported: true,
          hasData: totalAllDates > 0,
          departmentId: dept.id,
          departmentName: dept.name,
          dateRange: normalizedRange,
          dateFieldUsed: mappedDateCol || 'mapped recordDate',
          totalRecordsEvaluated: 0,
          matchedRecords: 0,
          totalRecordsAllDates: totalAllDates,
          groups: [],
          message:
            totalAllDates === 0
              ? `No data has been uploaded for ${dept.name} yet.`
              : `No ${dept.name} records matched the requested date filter (${normalizedRange}), though ${totalAllDates} record(s) exist across all dates.`,
        };
      }
    }
  }

  const profile = collectDepartmentFieldProfile(rawRecords, latestHeaders);
  const availableFields = profile.allFields;

  // Apply custom CSV dateField filter (or default detected date field for Knowledge CSVs)
  let dateFiltered = rawRecords;
  let effectiveDateField = mappedDateCol || profile.dateFields[0] || 'mapped recordDate';
  let recordsMissingDateInField = 0;

  if (!useMongoRecordDate) {
    const requestedDateCol = cleanDateField || profile.dateFields[0] || '';
    if (requestedDateCol) {
      effectiveDateField = resolveFieldNameCaseInsensitive(availableFields, requestedDateCol);
      if (isRestrictedField(effectiveDateField)) {
        throw createHttpError(403, `Field "${effectiveDateField}" cannot be queried.`);
      }
      if (cleanDateField && !availableFields.includes(effectiveDateField)) {
        throw createHttpError(
          400,
          `Date column "${cleanDateField}" was not found in ${dept.name}. Available date columns: ${profile.dateFields.join(', ') || 'none'}.`,
        );
      }

      if (dateWindow && availableFields.includes(effectiveDateField)) {
        dateFiltered = [];
        for (const rec of rawRecords) {
          const parsed = parseFlexibleDate(rec?.data?.[effectiveDateField]);
          if (!(parsed instanceof Date)) {
            recordsMissingDateInField += 1;
            continue;
          }
          const inStart = !dateWindow.$gte || parsed >= dateWindow.$gte;
          const inEnd = !dateWindow.$lte || parsed <= dateWindow.$lte;
          if (inStart && inEnd) dateFiltered.push(rec);
        }
      }
    }
  }

  // Validate groupBy, distinctField, and metricFields against PII restrictions
  const groupCols = (Array.isArray(groupBy) ? groupBy : [groupBy])
    .map((g) => String(g || '').trim())
    .filter(Boolean)
    .map((g) => {
      if (isRestrictedField(g)) {
        throw createHttpError(403, `Field "${g}" contains restricted personal information.`);
      }
      return resolveFieldNameCaseInsensitive(availableFields, g);
    });

  const cleanDistinctField = String(distinctField || '').trim();
  const resolvedDistinctField = cleanDistinctField
    ? resolveFieldNameCaseInsensitive(availableFields, cleanDistinctField)
    : '';
  if (resolvedDistinctField && isRestrictedField(resolvedDistinctField)) {
    throw createHttpError(
      403,
      `Field "${resolvedDistinctField}" contains restricted personal information.`,
    );
  }

  const requestedMetrics = (Array.isArray(metricFields) ? metricFields : [metricFields])
    .map((m) => String(m || '').trim())
    .filter(Boolean)
    .map((m) => {
      if (isRestrictedField(m)) {
        throw createHttpError(403, `Field "${m}" contains restricted personal information.`);
      }
      return resolveFieldNameCaseInsensitive(availableFields, m);
    });

  const invBasisForMetrics =
    sourceDeptId === 'inventory' ? verifyInventoryValuationBasis(rawRecords) : null;
  const inventoryListPriceIsLineTotal =
    invBasisForMetrics?.confirmed && invBasisForMetrics.formula === 'list_price_line_total';

  const defaultMetrics = [];
  if (dept.csvMapping?.quantityColumn) defaultMetrics.push(dept.csvMapping.quantityColumn);
  if (sourceDeptId === 'inventory' && requestedMetrics.length === 0) {
    if (invBasisForMetrics?.confirmed) {
      defaultMetrics.push(inventoryListPriceIsLineTotal ? 'List Price' : 'Rate');
    }
  } else if (dept.csvMapping?.amountColumn) {
    defaultMetrics.push(dept.csvMapping.amountColumn);
  }
  const effectiveMetrics = Array.from(
    new Set(requestedMetrics.length > 0 ? requestedMetrics : defaultMetrics),
  ).filter((m) => availableFields.includes(m));

  const metricClassifications = new Map(
    effectiveMetrics.map((m) => [
      m,
      classifyNumericColumn(m, {
        departmentId: sourceDeptId,
        inventoryListPriceIsLineTotal,
      }),
    ]),
  );

  // Detect entity-ID column for deduplication of entity-level balances & auto-distinct reporting
  const entityKeyCol =
    availableFields.find((f) => /^customer\/vendor code$/i.test(f)) ||
    availableFields.find((f) => /^bp code$/i.test(f)) ||
    availableFields.find((f) => /^employee id$/i.test(f)) ||
    '';

  const autoDistinctCandidate = !resolvedDistinctField
    ? availableFields.find((f) => /^trip[\s_-]*(?:id|no|number)$/i.test(f)) ||
      availableFields.find((f) => /^dmr$/i.test(f)) ||
      availableFields.find((f) => /^document[\s_-]*number$/i.test(f)) ||
      availableFields.find((f) => /^customer\/vendor ref\.?\s*no\.?$/i.test(f)) ||
      ''
    : '';

  // Apply multi-condition filters
  const cleanFilters = Array.isArray(filters) ? filters : [];
  const useOrLogic = String(filterLogic || 'AND').trim().toUpperCase() === 'OR';
  const matchedRecords =
    cleanFilters.length === 0
      ? dateFiltered
      : dateFiltered.filter((rec) =>
          useOrLogic
            ? cleanFilters.some((f) => evaluateFilter(rec, f, availableFields))
            : cleanFilters.every((f) => evaluateFilter(rec, f, availableFields)),
        );

  const hasCanceledColumn = availableFields.some(
    (f) => f.toLowerCase() === 'canceled',
  );

  // Aggregate overall & grouped metrics
  const createMetricAccumulator = () => ({
    sum: 0,
    count: 0,
    min: null,
    max: null,
    byCurrency: new Map(),
    entityValues: new Map(),
  });

  const updateMetricAcc = (acc, val, currency, isMonetary, entityId = '') => {
    acc.sum += val;
    acc.count += 1;
    if (acc.min === null || val < acc.min) acc.min = val;
    if (acc.max === null || val > acc.max) acc.max = val;
    if (entityId) {
      acc.entityValues.set(entityId, val);
    }
    if (isMonetary) {
      const curKey = currency || 'Unspecified';
      const cAcc = acc.byCurrency.get(curKey) || {
        currency: curKey,
        count: 0,
        sum: 0,
        min: null,
        max: null,
      };
      cAcc.count += 1;
      cAcc.sum += val;
      if (cAcc.min === null || val < cAcc.min) cAcc.min = val;
      if (cAcc.max === null || val > cAcc.max) cAcc.max = val;
      acc.byCurrency.set(curKey, cAcc);
    }
  };

  const formatMetricAcc = (acc, totalRowsInBucket, fieldName = '') => {
    const cls = metricClassifications.get(fieldName) || { kind: 'additive', summable: true };
    if (acc.count === 0) {
      return {
        populatedCount: 0,
        missingOrNonNumericCount: totalRowsInBucket,
        ...(cls.summable ? {} : { nonSummable: true, nonSummableKind: cls.kind, reason: cls.reason }),
        sum: null,
        average: null,
        min: null,
        max: null,
      };
    }

    if (!cls.summable) {
      if (cls.kind === 'entity_level_balance') {
        const distinctSum =
          entityKeyCol && acc.entityValues.size > 0
            ? roundTwo(Array.from(acc.entityValues.values()).reduce((s, v) => s + v, 0))
            : null;
        return {
          populatedCount: acc.count,
          missingOrNonNumericCount: totalRowsInBucket - acc.count,
          nonSummableAcrossLineItems: true,
          nonSummableKind: cls.kind,
          reason: cls.reason,
          sum: null,
          average: null,
          min: roundTwo(acc.min),
          max: roundTwo(acc.max),
          ...(distinctSum !== null
            ? {
                distinctEntityField: entityKeyCol,
                distinctEntityCount: acc.entityValues.size,
                distinctEntitySum: distinctSum,
              }
            : {}),
        };
      }
      if (cls.kind === 'identifier_or_code') {
        return {
          populatedCount: acc.count,
          missingOrNonNumericCount: totalRowsInBucket - acc.count,
          nonSummable: true,
          nonSummableKind: cls.kind,
          reason: cls.reason,
          sum: null,
          average: null,
          min: null,
          max: null,
        };
      }
      // unit_price_or_ratio: forbid naive sum, preserve average/min/max
      return {
        populatedCount: acc.count,
        missingOrNonNumericCount: totalRowsInBucket - acc.count,
        nonSummable: true,
        nonSummableKind: cls.kind,
        reason: cls.reason,
        sum: null,
        average: roundTwo(acc.sum / acc.count),
        min: roundTwo(acc.min),
        max: roundTwo(acc.max),
      };
    }

    const currencies = Array.from(acc.byCurrency.keys()).filter((c) => c !== 'Unspecified');
    if (currencies.length > 1) {
      return {
        populatedCount: acc.count,
        missingOrNonNumericCount: totalRowsInBucket - acc.count,
        multiCurrency: true,
        totalsByCurrency: Array.from(acc.byCurrency.values()).map((c) => ({
          currency: c.currency,
          count: c.count,
          sum: roundTwo(c.sum),
          average: roundTwo(c.sum / c.count),
          min: roundTwo(c.min),
          max: roundTwo(c.max),
        })),
      };
    }
    return {
      populatedCount: acc.count,
      missingOrNonNumericCount: totalRowsInBucket - acc.count,
      ...(currencies.length === 1 ? { currency: currencies[0] } : {}),
      sum: roundTwo(acc.sum),
      average: roundTwo(acc.sum / acc.count),
      min: roundTwo(acc.min),
      max: roundTwo(acc.max),
    };
  };

  const overallDistinctValues = new Set();
  const autoDistinctValues = new Set();
  const overallMetrics = new Map(
    effectiveMetrics.map((m) => [m, createMetricAccumulator()]),
  );
  const overallActiveMetrics = new Map(
    effectiveMetrics.map((m) => [m, createMetricAccumulator()]),
  );
  let activeCount = 0;
  let canceledCount = 0;
  let earliestDate = null;
  let latestDate = null;

  const groupMap = new Map();
  const trendMap = new Map();
  const cleanTrendGranularity = String(trendGranularity || '').trim().toLowerCase();

  for (const rec of matchedRecords) {
    const isCanceled = hasCanceledColumn && isImportRowCanceled(rec);
    if (hasCanceledColumn) {
      if (isCanceled) canceledCount += 1;
      else activeCount += 1;
    }

    const rowDate = useMongoRecordDate
      ? rec.recordDate
        ? new Date(rec.recordDate)
        : null
      : parseFlexibleDate(rec?.data?.[effectiveDateField]);
    if (rowDate instanceof Date && !Number.isNaN(rowDate.getTime())) {
      if (!earliestDate || rowDate < earliestDate) earliestDate = rowDate;
      if (!latestDate || rowDate > latestDate) latestDate = rowDate;

      if (cleanTrendGranularity === 'day' || cleanTrendGranularity === 'month' || cleanTrendGranularity === 'year') {
        const iso = rowDate.toISOString();
        const periodKey =
          cleanTrendGranularity === 'year'
            ? iso.slice(0, 4)
            : cleanTrendGranularity === 'month'
              ? iso.slice(0, 7)
              : iso.slice(0, 10);
        const tEntry = trendMap.get(periodKey) || {
          period: periodKey,
          recordCount: 0,
          distinctValues: new Set(),
        };
        tEntry.recordCount += 1;
        if (resolvedDistinctField) {
          const dv = readCleanString(rec?.data?.[resolvedDistinctField], '');
          if (dv) tEntry.distinctValues.add(dv);
        }
        trendMap.set(periodKey, tEntry);
      }
    }

    const distinctVal = resolvedDistinctField
      ? readCleanString(rec?.data?.[resolvedDistinctField], '')
      : '';
    if (distinctVal) overallDistinctValues.add(distinctVal);

    if (autoDistinctCandidate) {
      const adv = readCleanString(rec?.data?.[autoDistinctCandidate], '');
      if (adv) autoDistinctValues.add(adv);
    }

    const entityId = entityKeyCol ? readCleanString(rec?.data?.[entityKeyCol], '') : '';
    const recCurrency = detectCurrency(rec);
    for (const mField of effectiveMetrics) {
      const val = readNumericFromRecord(rec, mField, dept);
      if (val !== null) {
        updateMetricAcc(
          overallMetrics.get(mField),
          val,
          recCurrency,
          looksMonetaryColumn(mField, dept),
          entityId,
        );
        if (hasCanceledColumn && !isCanceled) {
          updateMetricAcc(
            overallActiveMetrics.get(mField),
            val,
            recCurrency,
            looksMonetaryColumn(mField, dept),
            entityId,
          );
        }
      }
    }

    if (groupCols.length > 0) {
      const keyParts = groupCols.map((col) => {
        const rawGroupVal = readCleanString(rec?.data?.[col]);
        return /customer|bp\s*name|client|supplier|driver/i.test(col)
          ? sanitizeCustomerDisplayName(rawGroupVal)
          : rawGroupVal;
      });
      const groupKey = keyParts.join(' | ');
      let gEntry = groupMap.get(groupKey);
      if (!gEntry) {
        gEntry = {
          group: groupKey,
          ...(groupCols.length > 1
            ? {
                dimensions: Object.fromEntries(
                  groupCols.map((c, idx) => [c, keyParts[idx]]),
                ),
              }
            : {}),
          recordCount: 0,
          activeCount: 0,
          canceledCount: 0,
          distinctValues: new Set(),
          metrics: new Map(
            effectiveMetrics.map((m) => [m, createMetricAccumulator()]),
          ),
        };
        groupMap.set(groupKey, gEntry);
      }
      gEntry.recordCount += 1;
      if (hasCanceledColumn) {
        if (isCanceled) gEntry.canceledCount += 1;
        else gEntry.activeCount += 1;
      }
      if (distinctVal) gEntry.distinctValues.add(distinctVal);
      for (const mField of effectiveMetrics) {
        const val = readNumericFromRecord(rec, mField, dept);
        if (val !== null) {
          updateMetricAcc(
            gEntry.metrics.get(mField),
            val,
            recCurrency,
            looksMonetaryColumn(mField, dept),
            entityId,
          );
        }
      }
    }
  }

  const overallMetricSummary = {};
  for (const [mField, acc] of overallMetrics.entries()) {
    overallMetricSummary[mField] = formatMetricAcc(acc, matchedRecords.length, mField);
  }
  const activeMetricSummary = {};
  if (hasCanceledColumn) {
    for (const [mField, acc] of overallActiveMetrics.entries()) {
      activeMetricSummary[mField] = formatMetricAcc(acc, activeCount, mField);
    }
  }

  const primaryMetricField = effectiveMetrics[0] || '';
  const normalizedSortBy = String(sortBy || 'recordCount').trim().toLowerCase();
  const isAsc = String(sortOrder || 'desc').trim().toLowerCase() === 'asc';

  const formattedGroups = Array.from(groupMap.values()).map((g) => {
    const metricsOut = {};
    for (const [mField, acc] of g.metrics.entries()) {
      metricsOut[mField] = formatMetricAcc(acc, g.recordCount, mField);
    }
    return {
      group: g.group,
      ...(g.dimensions ? { dimensions: g.dimensions } : {}),
      recordCount: g.recordCount,
      ...(hasCanceledColumn
        ? { activeCount: g.activeCount, canceledCount: g.canceledCount }
        : {}),
      ...(resolvedDistinctField
        ? { distinctCount: g.distinctValues.size }
        : {}),
      ...(effectiveMetrics.length > 0 ? { metrics: metricsOut } : {}),
    };
  });

  formattedGroups.sort((a, b) => {
    const getSortVal = (item) => {
      if (normalizedSortBy === 'distinctcount') return item.distinctCount ?? item.recordCount;
      if (normalizedSortBy === 'group') return item.group;
      if (['sum', 'avg', 'average', 'min', 'max'].includes(normalizedSortBy)) {
        const targetMetric =
          item.metrics?.[primaryMetricField] ||
          Object.values(item.metrics || {})[0];
        const key = normalizedSortBy === 'average' ? 'avg' : normalizedSortBy;
        const prop = key === 'avg' ? 'average' : key;
        return typeof targetMetric?.[prop] === 'number' ? targetMetric[prop] : 0;
      }
      return item.recordCount;
    };

    const va = getSortVal(a);
    const vb = getSortVal(b);
    if (typeof va === 'string' && typeof vb === 'string') {
      return isAsc ? va.localeCompare(vb) : vb.localeCompare(va);
    }
    return isAsc ? Number(va) - Number(vb) : Number(vb) - Number(va);
  });

  const timeline =
    cleanTrendGranularity && trendMap.size > 0
      ? Array.from(trendMap.values())
          .sort((a, b) => a.period.localeCompare(b.period))
          .map((t) => ({
            period: t.period,
            recordCount: t.recordCount,
            ...(resolvedDistinctField
              ? { distinctCount: t.distinctValues.size }
              : {}),
          }))
      : undefined;

  return {
    supported: true,
    hasData: matchedRecords.length > 0,
    ...(cleanDocId ? { documentId: cleanDocId } : {}),
    departmentId: sourceDeptId,
    departmentName: sourceLabel,
    sourceFilename,
    dateRange: normalizedRange,
    dateFieldUsed: effectiveDateField,
    earliestMatchedDate: earliestDate ? earliestDate.toISOString().slice(0, 10) : null,
    latestMatchedDate: latestDate ? latestDate.toISOString().slice(0, 10) : null,
    recordsMissingDateInField,
    totalDepartmentRecordsEvaluated: rawRecords.length,
    matchedRecords: matchedRecords.length,
    ...(hasCanceledColumn
      ? { activeMatchedRecords: activeCount, canceledMatchedRecords: canceledCount }
      : {}),
    ...(resolvedDistinctField
      ? {
          distinctField: resolvedDistinctField,
          distinctCount: overallDistinctValues.size,
        }
      : autoDistinctCandidate && autoDistinctValues.size > 0
        ? {
            autoDistinctSummary: {
              field: autoDistinctCandidate,
              distinctCount: autoDistinctValues.size,
              rowCount: matchedRecords.length,
            },
          }
        : {}),
    filtersApplied: cleanFilters,
    filterLogic: useOrLogic ? 'OR' : 'AND',
    metrics: overallMetricSummary,
    ...(hasCanceledColumn ? { activeMetricsExcludingCanceled: activeMetricSummary } : {}),
    ...(groupCols.length > 0
      ? {
          groupByFields: groupCols,
          totalDistinctGroups: formattedGroups.length,
          truncated: formattedGroups.length > safeLimit,
          groups: formattedGroups.slice(0, safeLimit),
        }
      : {}),
    ...(timeline ? { timeline } : {}),
    availableFields,
  };
}
