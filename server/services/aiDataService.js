import { APP_ENV } from '../config/env.js';
import { userHasDepartmentAccess } from '../middleware/auth.js';
import { CsvUpload } from '../models/CsvUpload.js';
import { Department } from '../models/Department.js';
import { DepartmentRecord } from '../models/DepartmentRecord.js';
import {
  isSuspiciousOperationalDate,
  parseFlexibleDate,
  parseFlexibleNumber,
} from './csvService.js';
import {
  analyzeContainerRefs,
  classifyContainerRef,
  classifyNumericColumn,
  detectCurrencyFromRecord,
  extractContainerRef,
  getVerifiedInventoryRecordValue,
  inferCurrencyFromRecords,
  isImportRowCanceled,
  normalizeDepartmentId,
  resolveDateWindow,
  sanitizeCustomerDisplayName,
  verifyInventoryValuationBasis,
} from './dashboardService.js';
import {
  discoverAvailableDatasets,
  findPermittedDepartmentKnowledgeCsvs,
  loadKnowledgeCsvRecords,
  queryDepartmentAnalytics,
} from './dynamicQueryService.js';

export { discoverAvailableDatasets, queryDepartmentAnalytics };

export const ALLOWED_DATE_RANGES = new Set([
  'all',
  'today',
  '7d',
  '30d',
  'quarter',
  'custom',
]);

const SENSITIVE_FIELD_PATTERN =
  /password|token|secret|api.?key|mobile|phone|whatsapp|contact.?no|email|salary|wage|ctc|bank.?account|iban|aadhaar|ssn/i;

const IMPORT_GROUP_FIELDS = {
  category: 'Product_Cat',
  origin: 'COUNTRY OF ORIGIN',
  port: 'PORT',
  shipping_line: 'Shipping Line',
  canceled: 'Canceled',
  currency: 'Document Currency',
  variety: 'Variety',
};

const INVENTORY_GROUP_FIELDS = {
  zone: 'Zone',
  warehouse: 'Warehouse Name',
  location: 'Location',
  aging: 'Aging',
  country: 'Country',
  grade: 'Grade',
  variety: 'VARIETY',
  category: 'Product Category',
  item: 'Item Description',
  supplier: 'Supplier Name',
};

const SALES_CUSTOMER_TYPE_FIELDS = {
  segment: 'GROUPNAME',
  customer_group: 'Group Name',
  bp_type: 'BP Type',
};

const SALES_PRODUCT_GROUP_FIELDS = {
  category: 'Product Category',
  variety: 'VARIETY',
  item: 'Item/Service Description',
};

function createHttpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function assertAuthenticatedUser(user) {
  if (!user) {
    throw createHttpError(401, 'Authentication required.');
  }
}

function assertDepartmentReadAccess(user, departmentId) {
  assertAuthenticatedUser(user);
  const normalized = normalizeDepartmentId(departmentId);
  if (!userHasDepartmentAccess(user, normalized, 'read')) {
    throw createHttpError(
      403,
      `You do not have read permission for department "${normalized}".`,
    );
  }
}

export function isRestrictedPersonalField(fieldName) {
  return SENSITIVE_FIELD_PATTERN.test(String(fieldName || '').trim());
}

export function validateDateParams({ dateRange = 'all', startDate, endDate } = {}) {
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
  return { dateRange: normalizedRange, dateWindow };
}

export function clampLimit(limit, defaultVal = 10, maxVal = 25) {
  if (limit === undefined || limit === null || limit === '') {
    return defaultVal;
  }
  const parsed = Number(limit);
  if (!Number.isFinite(parsed)) {
    return defaultVal;
  }
  return Math.min(Math.max(Math.trunc(parsed), 1), maxVal);
}

function buildDepartmentQuery(departmentId, dateWindow) {
  const query = {
    environment: APP_ENV,
    departmentId,
  };
  if (dateWindow) {
    query.recordDate = dateWindow;
  }
  return query;
}

const IMPORT_DATE_COLUMNS = [
  'Posting Date',
  'ETD',
  'ETA',
  'CHA doc Rec date',
  'Empty Return Date',
  'Scan Copy Date',
  'DETENTION EXPIRY DATE',
  'Port/CFS dispatch to WH Date',
  'Whse Arrvl Date',
  'Cargo offloading Date',
];

const SUSPICIOUS_NON_COUNTRY_ORIGINS = new Set([
  'NAVI MUMBAI',
  'MUMBAI',
  'DELHI',
  'NEW DELHI',
  'CHENNAI',
  'BANGALORE',
  'BENGALURU',
  'NHAVA SHEVA',
  'ENNORE',
  'KATTUPALLI',
  'MUNDRA',
  'KOLKATA',
  'KOCHI',
  'SAHAR',
]);

function resolveImportOrderQuantity(rec) {
  return typeof rec?.canonical?.quantity === 'number' &&
    Number.isFinite(rec.canonical.quantity)
    ? rec.canonical.quantity
    : toFiniteNumber(readNumericField(rec, 'order qty'));
}

function resolveRequestedDateColumn(records, requestedDateField, mappedDateColumn) {
  const clean = String(requestedDateField || '').trim();
  if (!clean || clean.toLowerCase() === 'recorddate') {
    return { mode: 'recordDate', columnLabel: mappedDateColumn || 'mapped recordDate' };
  }
  if (mappedDateColumn && clean.toLowerCase() === mappedDateColumn.toLowerCase()) {
    return { mode: 'recordDate', columnLabel: mappedDateColumn };
  }

  const candidateCols = new Set(IMPORT_DATE_COLUMNS);
  for (let i = 0; i < Math.min(records.length, 25); i += 1) {
    for (const k of Object.keys(records[i]?.data || {})) {
      if (/date|^etd$|^eta$/i.test(k)) {
        candidateCols.add(k);
      }
    }
  }

  const matched = Array.from(candidateCols).find(
    (col) => col.toLowerCase() === clean.toLowerCase(),
  );
  if (!matched) {
    throw createHttpError(
      400,
      `Unknown or non-date column "${clean}". Valid import date columns include: ${IMPORT_DATE_COLUMNS.join(', ')}.`,
    );
  }
  return { mode: 'dataField', columnLabel: matched };
}

async function fetchDepartmentRecordsWithDateFilter({
  departmentId,
  dateRange = 'all',
  startDate,
  endDate,
  dateField = '',
  select = 'canonical recordDate data',
  mappedDateColumn = '',
} = {}) {
  const { dateRange: normalizedRange, dateWindow } = validateDateParams({
    dateRange,
    startDate,
    endDate,
  });

  const cleanDateField = String(dateField || '').trim();
  const isDefaultRecordDate =
    !cleanDateField ||
    cleanDateField.toLowerCase() === 'recorddate' ||
    (mappedDateColumn && cleanDateField.toLowerCase() === mappedDateColumn.toLowerCase());

  if (isDefaultRecordDate) {
    const query = buildDepartmentQuery(departmentId, dateWindow);
    const records = await DepartmentRecord.find(query).select(select);
    return {
      normalizedRange,
      dateWindow,
      dateFieldUsed: mappedDateColumn || (departmentId === 'import-procurement' ? 'Posting Date' : 'mapped recordDate'),
      usedFallbackRecordDate: true,
      records,
      dateFilterStats: {
        recordsEvaluated: records.length,
        recordsMatched: records.length,
        recordsMissingDateInField: 0,
        unparseableDateCount: 0,
        suspiciousDatesMatchedCount: 0,
      },
    };
  }

  const allRecords = await DepartmentRecord.find({
    environment: APP_ENV,
    departmentId,
  }).select(select);

  const resolved = resolveRequestedDateColumn(allRecords, cleanDateField, mappedDateColumn);
  const targetCol = resolved.columnLabel;

  let recordsWithDateInField = 0;
  let recordsMissingDateInField = 0;
  let unparseableDateCount = 0;
  let suspiciousDatesMatchedCount = 0;
  const matched = [];

  for (const rec of allRecords) {
    const rawVal = rec?.data?.[targetCol];
    const cleanVal = rawVal === null || rawVal === undefined ? '' : String(rawVal).trim();
    if (!cleanVal) {
      recordsMissingDateInField += 1;
      if (!dateWindow) matched.push(rec);
      continue;
    }

    const parsed = parseFlexibleDate(cleanVal);
    if (parsed === 'invalid' || !(parsed instanceof Date)) {
      unparseableDateCount += 1;
      if (!dateWindow) matched.push(rec);
      continue;
    }

    recordsWithDateInField += 1;
    if (!dateWindow) {
      if (isSuspiciousOperationalDate(parsed)) suspiciousDatesMatchedCount += 1;
      matched.push(rec);
      continue;
    }

    const inStart = !dateWindow.$gte || parsed >= dateWindow.$gte;
    const inEnd = !dateWindow.$lte || parsed <= dateWindow.$lte;
    if (inStart && inEnd) {
      if (isSuspiciousOperationalDate(parsed)) suspiciousDatesMatchedCount += 1;
      matched.push(rec);
    }
  }

  return {
    normalizedRange,
    dateWindow,
    dateFieldUsed: targetCol,
    usedFallbackRecordDate: false,
    records: matched,
    dateFilterStats: {
      recordsEvaluated: allRecords.length,
      recordsMatched: matched.length,
      recordsWithDateInField,
      recordsMissingDateInField,
      unparseableDateCount,
      suspiciousDatesMatchedCount,
    },
  };
}

function auditImportDataQuality(records) {
  const refAudit = analyzeContainerRefs(records, 'import-procurement');

  let otherCanceledFlagCount = 0;
  const typeValues = new Set();
  let typePopulatedCount = 0;

  const originCounts = new Map();
  const originNormalizedMap = new Map();
  let emptyOriginCount = 0;
  let suspiciousOriginRowCount = 0;
  const suspiciousOriginValues = new Map();

  let dutyPopulatedCount = 0;
  let inrRowsCount = 0;
  let inrZeroInvoiceCount = 0;

  const dateStats = new Map();
  const discoveredDateCols = new Set(IMPORT_DATE_COLUMNS);
  for (let i = 0; i < Math.min(records.length, 25); i += 1) {
    for (const k of Object.keys(records[i]?.data || {})) {
      if (/date|^etd$|^eta$/i.test(k)) {
        discoveredDateCols.add(k);
      }
    }
  }

  const initDateStat = (col) => ({
    column: col,
    populatedCount: 0,
    missingCount: 0,
    unparseableCount: 0,
    minDate: null,
    maxDate: null,
    suspiciousHistoricalOrFutureCount: 0,
    suspiciousYears: new Set(),
    sampleSuspiciousValues: [],
  });

  for (const col of discoveredDateCols) {
    dateStats.set(col, initDateStat(col));
  }

  for (const rec of records) {
    const data = rec?.data || {};
    const canceledFlag = String(data.Canceled ?? '').trim().toUpperCase();
    if (canceledFlag !== 'Y' && canceledFlag !== 'N') {
      otherCanceledFlagCount += 1;
    }

    const typeVal = data.Type === undefined || data.Type === null ? '' : String(data.Type).trim();
    if (typeVal) {
      typePopulatedCount += 1;
      if (typeValues.size < 10) typeValues.add(typeVal);
    }

    const originRaw =
      data['COUNTRY OF ORIGIN'] === undefined || data['COUNTRY OF ORIGIN'] === null
        ? ''
        : String(data['COUNTRY OF ORIGIN']).trim();
    if (!originRaw) {
      emptyOriginCount += 1;
    } else {
      originCounts.set(originRaw, (originCounts.get(originRaw) || 0) + 1);
      const upper = originRaw.toUpperCase();
      if (!originNormalizedMap.has(upper)) originNormalizedMap.set(upper, new Set());
      originNormalizedMap.get(upper).add(originRaw);
      if (SUSPICIOUS_NON_COUNTRY_ORIGINS.has(upper)) {
        suspiciousOriginRowCount += 1;
        suspiciousOriginValues.set(originRaw, (suspiciousOriginValues.get(originRaw) || 0) + 1);
      }
    }

    const dutyRaw = data.DUTY;
    if (dutyRaw !== undefined && dutyRaw !== null && String(dutyRaw).trim() !== '') {
      dutyPopulatedCount += 1;
    }

    const cur = String(data['Document Currency'] ?? '').trim().toUpperCase();
    if (cur === 'INR') {
      inrRowsCount += 1;
      const inv = readNumericField(rec, 'Invoice Value');
      if (inv === null || inv === 0) {
        inrZeroInvoiceCount += 1;
      }
    }

    for (const [col, stat] of dateStats.entries()) {
      const rawVal = data[col];
      const strVal = rawVal === undefined || rawVal === null ? '' : String(rawVal).trim();
      if (!strVal) {
        stat.missingCount += 1;
        continue;
      }
      stat.populatedCount += 1;
      const parsed = parseFlexibleDate(strVal);
      if (parsed === 'invalid' || !(parsed instanceof Date)) {
        stat.unparseableCount += 1;
        continue;
      }
      if (!stat.minDate || parsed < stat.minDate) stat.minDate = parsed;
      if (!stat.maxDate || parsed > stat.maxDate) stat.maxDate = parsed;
      if (isSuspiciousOperationalDate(parsed)) {
        stat.suspiciousHistoricalOrFutureCount += 1;
        stat.suspiciousYears.add(parsed.getUTCFullYear());
        if (stat.sampleSuspiciousValues.length < 10) {
          stat.sampleSuspiciousValues.push(strVal);
        }
      }
    }
  }

  const caseVariantOrigins = Array.from(originNormalizedMap.values())
    .filter((set) => set.size > 1)
    .map((set) => Array.from(set));

  const constantTypeValue = typeValues.size === 1 ? Array.from(typeValues)[0] : null;
  const typeIsDateLike =
    constantTypeValue !== null && parseFlexibleDate(constantTypeValue) instanceof Date;

  const dateColumnsAudit = Array.from(dateStats.values())
    .filter((s) => s.populatedCount > 0)
    .map((s) => ({
      column: s.column,
      populatedCount: s.populatedCount,
      missingCount: s.missingCount,
      unparseableCount: s.unparseableCount,
      minDate: s.minDate ? s.minDate.toISOString().slice(0, 10) : null,
      maxDate: s.maxDate ? s.maxDate.toISOString().slice(0, 10) : null,
      suspiciousHistoricalOrFutureCount: s.suspiciousHistoricalOrFutureCount,
      suspiciousYears: Array.from(s.suspiciousYears).sort((a, b) => a - b),
      sampleSuspiciousValues: s.sampleSuspiciousValues,
    }));

  const warnings = [];
  if (refAudit.canceledRecordsCount > 0) {
    warnings.push(
      `${refAudit.canceledRecordsCount} of ${refAudit.totalRecords} records are marked Canceled = "Y" (${refAudit.activeRecordsCount} active).`,
    );
  }
  if (refAudit.all.incompleteOrMalformedRefCount > 0) {
    const samples = refAudit.all.sampleMalformedRefs
      .slice(0, 6)
      .map((s) => s.ref)
      .join(', ');
    warnings.push(
      `${refAudit.all.incompleteOrMalformedRefCount} distinct Customer/Vendor Ref. No. values are incomplete or malformed (${samples}) and ${refAudit.all.punctuatedOrSuffixedRefCount} have trailing punctuation/suffixes.`,
    );
  }
  if (refAudit.noOfContainerColumn.isConstantOnePerRow && refAudit.totalRecords > 0) {
    warnings.push(
      `"No of Container" equals 1 in every row (${refAudit.totalRecords} rows, including canceled rows), so summing it equals row count rather than distinct containers.`,
    );
  }
  if (typeIsDateLike) {
    warnings.push(
      `The "Type" column contains the identical date-like value "${constantTypeValue}" across all ${typePopulatedCount} populated rows and is not a shipment/product type.`,
    );
  }
  if (suspiciousOriginRowCount > 0) {
    const vals = Array.from(suspiciousOriginValues.entries())
      .map(([v, c]) => `"${v}" (${c})`)
      .join(', ');
    warnings.push(
      `COUNTRY OF ORIGIN contains domestic/port-like values instead of countries: ${vals}.`,
    );
  }
  if (emptyOriginCount > 0) {
    warnings.push(`COUNTRY OF ORIGIN is blank in ${emptyOriginCount} record(s).`);
  }
  if (caseVariantOrigins.length > 0) {
    warnings.push(
      `COUNTRY OF ORIGIN has casing variants: ${caseVariantOrigins.map((v) => v.join(' / ')).join('; ')}.`,
    );
  }
  if (inrRowsCount > 0 && inrZeroInvoiceCount === inrRowsCount) {
    warnings.push(
      `All ${inrRowsCount} INR records have Invoice Value = 0 (INR invoice values are not populated in this dataset).`,
    );
  }
  if (records.length > 0 && dutyPopulatedCount === 0) {
    warnings.push(
      `DUTY is blank in all ${records.length} records (no customs duty values are populated).`,
    );
  }
  const colsWithSuspiciousDates = dateColumnsAudit.filter(
    (d) => d.suspiciousHistoricalOrFutureCount > 0,
  );
  if (colsWithSuspiciousDates.length > 0) {
    const desc = colsWithSuspiciousDates
      .map(
        (d) =>
          `${d.column} (${d.suspiciousHistoricalOrFutureCount} row(s), years: ${d.suspiciousYears.join(', ')})`,
      )
      .join('; ');
    warnings.push(`Suspicious historical/out-of-range dates detected in: ${desc}.`);
  }

  return {
    rowCounts: {
      totalRecords: refAudit.totalRecords,
      activeRecordsCount: refAudit.activeRecordsCount,
      canceledRecordsCount: refAudit.canceledRecordsCount,
      otherCanceledFlagCount,
    },
    containerReferences: refAudit,
    typeColumnAudit: {
      populatedCount: typePopulatedCount,
      distinctValuesCount: typeValues.size,
      constantValue: constantTypeValue,
      isConstantDateLikeValue: typeIsDateLike,
    },
    countryOfOriginAudit: {
      emptyCount: emptyOriginCount,
      suspiciousNonCountryRowCount: suspiciousOriginRowCount,
      suspiciousNonCountryValues: Array.from(suspiciousOriginValues.entries()).map(
        ([value, count]) => ({ value, count }),
      ),
      caseVariantGroups: caseVariantOrigins,
    },
    financialCompletenessAudit: {
      inrRowsCount,
      inrZeroOrEmptyInvoiceValueCount: inrZeroInvoiceCount,
      dutyPopulatedCount,
      dutyMissingCount: records.length - dutyPopulatedCount,
    },
    dateColumnsAudit,
    warnings,
  };
}

function readCleanString(val, fallback = 'Unspecified') {
  if (val === null || val === undefined) return fallback;
  const trimmed = String(val).trim();
  return trimmed || fallback;
}

function toFiniteNumber(val) {
  return typeof val === 'number' && Number.isFinite(val) ? val : 0;
}

function readNumericField(rec, fieldName) {
  const raw = rec?.data?.[fieldName];
  if (raw === undefined || raw === null || raw === '') return null;
  const parsed = parseFlexibleNumber(raw);
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

function roundTwo(val) {
  return Number(Number(val || 0).toFixed(2));
}

function summarizeUnitsFromRecords(records) {
  const unitMap = new Map();
  let totalWithUnit = 0;

  for (const rec of records) {
    const data = rec?.data || {};
    const rawUnit =
      data.BOXTYPE ?? data.UOM ?? data.Unit ?? data.unit ?? data['Pack Type'] ?? null;
    const cleanUnit = rawUnit !== null && rawUnit !== undefined ? String(rawUnit).trim() : '';
    if (!cleanUnit) continue;

    const qty =
      typeof rec.canonical?.quantity === 'number' && Number.isFinite(rec.canonical.quantity)
        ? rec.canonical.quantity
        : toFiniteNumber(readNumericField(rec, 'Quantity') ?? readNumericField(rec, 'order qty'));

    totalWithUnit += 1;
    const entry = unitMap.get(cleanUnit) || { unit: cleanUnit, recordCount: 0, quantity: 0 };
    entry.recordCount += 1;
    entry.quantity += qty;
    unitMap.set(cleanUnit, entry);
  }

  if (totalWithUnit === 0) return null;

  const breakdown = Array.from(unitMap.values())
    .map((u) => ({
      unit: u.unit,
      recordCount: u.recordCount,
      quantity: roundTwo(u.quantity),
    }))
    .sort((a, b) => b.quantity - a.quantity);

  const hasMixedUnits = breakdown.length > 1;
  return {
    primaryUnit: breakdown.length === 1 ? breakdown[0].unit : 'mixed packaging units',
    hasMixedUnits,
    unitCount: breakdown.length,
    ...(hasMixedUnits
      ? {
          unitNote: `Combined across mixed packaging units (${breakdown
            .slice(0, 6)
            .map((b) => `${b.unit}: ${b.quantity.toLocaleString('en-US')}`)
            .join(', ')}) — not solely cartons.`,
        }
      : {}),
    breakdown: breakdown.slice(0, 6),
  };
}

function isCustomerOrNameField(fieldName) {
  return /(?:customer|vendor|bp|supplier|client|buyer|driver|transporter|employee).*name|^bp\s*name$/i.test(
    String(fieldName || '').trim(),
  );
}

const KB_CSV_DATE_COL_REGEX =
  /date|month|created|dispatch|loading|unloading|posting|delivery/i;
const KB_CSV_CATEGORY_COL_REGEX =
  /^(?:vehicle|trailer|truck|product|item)?\s*(?:type|category|cat|mode|status|group)$/i;
const KB_CSV_LOCATION_COL_REGEX =
  /route|destination|location|zone|port|warehouse|origin|branch|city|place|from|to/i;
const KB_CSV_AMOUNT_COL_REGEX =
  /freight|amount|total|cost|value|charge|revenue|price/i;
const KB_CSV_QTY_COL_REGEX =
  /total\s*km|km|distance|qty|quantity|weight|ton|mt|carton|box|unit/i;
const KB_CSV_DISTINCT_COL_CANDIDATES = [
  'DMR',
  'Trip ID',
  'Trip No',
  'LR No',
  'LR Number',
  'Document Number',
  'Customer/Vendor Ref. No.',
  'Order ID',
];

function inferKbCsvColumnRoles(headers = [], records = []) {
  const safeHeaders = headers.length
    ? headers
    : Array.from(new Set(records.slice(0, 20).flatMap((r) => Object.keys(r?.data || {}))));
  const sample = records.slice(0, 40);
  const numericCols = [];
  for (const h of safeHeaders) {
    if (isRestrictedPersonalField(h)) continue;
    let nonEmpty = 0;
    let numCount = 0;
    for (const r of sample) {
      const v = r?.data?.[h];
      if (v === undefined || v === null || String(v).trim() === '') continue;
      nonEmpty += 1;
      const n = parseFlexibleNumber(v);
      if (typeof n === 'number' && Number.isFinite(n)) numCount += 1;
    }
    if (nonEmpty > 0 && numCount / nonEmpty >= 0.7) {
      numericCols.push(h);
    }
  }

  const summableNumeric = numericCols.filter((h) => classifyNumericColumn(h).summable);
  const amountCol =
    summableNumeric.find((h) => KB_CSV_AMOUNT_COL_REGEX.test(h)) ||
    summableNumeric.find((h) => /freight|fare|charge|cost|amount/i.test(h)) ||
    null;
  const quantityCol =
    summableNumeric.find((h) => h !== amountCol && KB_CSV_QTY_COL_REGEX.test(h)) || null;
  const categoryCol =
    safeHeaders.find((h) => !isRestrictedPersonalField(h) && KB_CSV_CATEGORY_COL_REGEX.test(h)) ||
    safeHeaders.find((h) => /vehicle|trailer|type|category/i.test(h)) ||
    null;
  const locationCol =
    safeHeaders.find((h) => !isRestrictedPersonalField(h) && KB_CSV_LOCATION_COL_REGEX.test(h)) ||
    null;
  const statusCol =
    safeHeaders.find((h) => /^(?:status|trip\s*status|document\s*status|state)$/i.test(h)) ||
    null;
  const dateCol =
    safeHeaders.find((h) => KB_CSV_DATE_COL_REGEX.test(h)) || null;
  const distinctCol =
    KB_CSV_DISTINCT_COL_CANDIDATES.find((cand) =>
      safeHeaders.some((h) => h.toLowerCase() === cand.toLowerCase()),
    ) || null;
  const resolvedDistinctCol = distinctCol
    ? safeHeaders.find((h) => h.toLowerCase() === distinctCol.toLowerCase())
    : null;

  return {
    headers: safeHeaders,
    amountCol,
    quantityCol,
    categoryCol,
    locationCol,
    statusCol,
    dateCol,
    distinctCol: resolvedDistinctCol || null,
  };
}

/**
 * Load a permitted department-scoped Knowledge Base CSV (for example, Logistics
 * trailer CSVs stored in KnowledgeDocument) when no DepartmentRecord rows exist.
 * Returns null if no ready KB CSV exists for that department.
 */
async function loadDepartmentKbCsvFallback({
  user,
  departmentId,
  dateWindow = null,
  dateField = '',
} = {}) {
  const docs = await findPermittedDepartmentKnowledgeCsvs(user, departmentId);
  if (!docs || docs.length === 0) return null;

  const kbDoc = docs[0];
  let loaded;
  try {
    loaded = await loadKnowledgeCsvRecords(kbDoc);
  } catch {
    return null;
  }

  const roles = inferKbCsvColumnRoles(loaded.headers, loaded.records);
  const cleanDateField = String(dateField || '').trim();
  const targetDateCol =
    (cleanDateField &&
      roles.headers.find((h) => h.toLowerCase() === cleanDateField.toLowerCase())) ||
    roles.dateCol ||
    '';

  const enriched = [];
  for (const row of loaded.records) {
    const data = row.data || {};
    let parsedDate = null;
    if (targetDateCol && data[targetDateCol]) {
      const d = parseFlexibleDate(data[targetDateCol]);
      if (d instanceof Date) parsedDate = d;
    }
    if (dateWindow) {
      if (!parsedDate) continue;
      if (dateWindow.$gte && parsedDate < dateWindow.$gte) continue;
      if (dateWindow.$lte && parsedDate > dateWindow.$lte) continue;
    }

    const qty = roles.quantityCol ? parseFlexibleNumber(data[roles.quantityCol]) : null;
    const amt = roles.amountCol ? parseFlexibleNumber(data[roles.amountCol]) : null;
    enriched.push({
      data,
      recordDate: parsedDate,
      canonical: {
        category: roles.categoryCol ? readCleanString(data[roles.categoryCol], '') : '',
        location: roles.locationCol ? readCleanString(data[roles.locationCol], '') : '',
        status: roles.statusCol ? readCleanString(data[roles.statusCol], '') : '',
        quantity: typeof qty === 'number' && Number.isFinite(qty) ? qty : null,
        amount: typeof amt === 'number' && Number.isFinite(amt) ? amt : null,
      },
    });
  }

  return {
    doc: kbDoc,
    headers: loaded.headers,
    records: enriched,
    totalUnfilteredRecords: loaded.records.length,
    roles,
    dateFieldUsed: targetDateCol || 'Knowledge CSV upload',
    latestUpload: {
      originalFilename: kbDoc.originalFilename,
      uploadedAt: kbDoc.createdAt || null,
      sourceType: 'knowledge_csv',
    },
  };
}

function accumulateCurrencyAmount(currencyMap, currency, amount) {
  const key = currency || 'Unspecified';
  const entry = currencyMap.get(key) || {
    currency: key,
    recordCount: 0,
    totalAmount: 0,
  };
  entry.recordCount += 1;
  entry.totalAmount += amount;
  currencyMap.set(key, entry);
}

function formatCurrencyBreakdown(currencyMap) {
  return Array.from(currencyMap.values())
    .map((e) => ({
      currency: e.currency,
      recordCount: e.recordCount,
      totalAmount: roundTwo(e.totalAmount),
      averageAmount:
        e.recordCount > 0 ? roundTwo(e.totalAmount / e.recordCount) : 0,
    }))
    .sort((a, b) => b.recordCount - a.recordCount);
}

async function getLatestUploadInfo(departmentId) {
  const latest = await CsvUpload.findOne({
    environment: APP_ENV,
    departmentId,
  })
    .sort({ createdAt: -1 })
    .select('originalFilename insertedRows totalRows createdAt status');

  if (!latest) return null;
  return {
    originalFilename: latest.originalFilename,
    insertedRows: latest.insertedRows,
    totalRows: latest.totalRows,
    status: latest.status,
    uploadedAt: latest.createdAt,
  };
}

/**
 * Return live MongoDB record counts across all departments permitted to the user.
 */
export async function getDepartmentRecordCounts({
  user,
  dateRange = 'all',
  startDate,
  endDate,
} = {}) {
  assertAuthenticatedUser(user);
  const { dateRange: normalizedRange, dateWindow } = validateDateParams({
    dateRange,
    startDate,
    endDate,
  });

  const allDepartments = await Department.find().sort({ code: 1 });
  const permitted = allDepartments.filter((dept) =>
    userHasDepartmentAccess(user, dept.id, 'read'),
  );
  const permittedIds = permitted.map((d) => d.id);

  if (permittedIds.length === 0) {
    return {
      supported: true,
      dateRange: normalizedRange,
      totalRecords: 0,
      departments: [],
    };
  }

  const matchStage = {
    environment: APP_ENV,
    departmentId: { $in: permittedIds },
  };
  if (dateWindow) {
    matchStage.recordDate = dateWindow;
  }

  const [grouped, latestUploads] = await Promise.all([
    DepartmentRecord.aggregate([
      { $match: matchStage },
      { $group: { _id: '$departmentId', count: { $sum: 1 } } },
    ]),
    CsvUpload.aggregate([
      { $match: { environment: APP_ENV, departmentId: { $in: permittedIds } } },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$departmentId',
          latestUploadedAt: { $first: '$createdAt' },
          latestFilename: { $first: '$originalFilename' },
        },
      },
    ]),
  ]);

  const countMap = new Map(grouped.map((g) => [g._id, g.count]));
  const uploadMap = new Map(latestUploads.map((u) => [u._id, u]));

  const departments = await Promise.all(
    permitted.map(async (dept) => {
      let count = countMap.get(dept.id) || 0;
      const upload = uploadMap.get(dept.id);
      let latestUploadedAt = upload?.latestUploadedAt || null;
      let latestFilename = upload?.latestFilename || null;
      let sourceType = count > 0 ? 'department' : null;

      if (count === 0) {
        const kbFallback = await loadDepartmentKbCsvFallback({
          user,
          departmentId: dept.id,
          dateWindow,
        });
        if (kbFallback) {
          count = kbFallback.records.length;
          latestUploadedAt = kbFallback.doc.createdAt || null;
          latestFilename = kbFallback.doc.originalFilename || null;
          sourceType = 'knowledge_csv';
        }
      }

      return {
        departmentId: dept.id,
        name: dept.name,
        code: dept.code,
        enabled: dept.enabled,
        csvFormatName: dept.csvFormatName,
        recordCount: count,
        hasData: count > 0,
        ...(sourceType ? { sourceType } : {}),
        latestUploadedAt,
        latestFilename,
      };
    }),
  );

  const totalRecords = departments.reduce((sum, d) => sum + d.recordCount, 0);

  return {
    supported: true,
    dateRange: normalizedRange,
    totalRecords,
    departments,
  };
}

/**
 * Inspect available non-sensitive CSV fields, mapped columns, and numeric/currency columns
 * for any permitted department.
 */
export async function getDepartmentSchema({ user, departmentId } = {}) {
  const cleanDeptId = normalizeDepartmentId(departmentId);
  if (!cleanDeptId) {
    throw createHttpError(400, 'departmentId is required.');
  }
  assertDepartmentReadAccess(user, cleanDeptId);

  const dept = await Department.findOne({ id: cleanDeptId }).lean();
  if (!dept) {
    throw createHttpError(404, `Department "${cleanDeptId}" was not found.`);
  }

  const [dbTotalRecords, latestUpload, dbSampleRecords] = await Promise.all([
    DepartmentRecord.countDocuments({ environment: APP_ENV, departmentId: cleanDeptId }),
    CsvUpload.findOne({ environment: APP_ENV, departmentId: cleanDeptId })
      .sort({ createdAt: -1 })
      .select('originalFilename headers createdAt')
      .lean(),
    DepartmentRecord.find({ environment: APP_ENV, departmentId: cleanDeptId })
      .limit(25)
      .select('data')
      .lean(),
  ]);

  let totalRecords = dbTotalRecords;
  let effectiveUpload = latestUpload;
  let sampleRecords = dbSampleRecords;
  let sourceType = dbTotalRecords > 0 ? 'department' : null;
  if (dbTotalRecords === 0) {
    const kbFallback = await loadDepartmentKbCsvFallback({ user, departmentId: cleanDeptId });
    if (kbFallback) {
      totalRecords = kbFallback.records.length;
      effectiveUpload = {
        originalFilename: kbFallback.doc.originalFilename,
        headers: kbFallback.headers,
        createdAt: kbFallback.doc.createdAt || null,
      };
      sampleRecords = kbFallback.records.slice(0, 25);
      sourceType = 'knowledge_csv';
    }
  }

  const allFields = new Set(effectiveUpload?.headers || []);
  const numericFields = new Set();
  for (const rec of sampleRecords) {
    for (const [k, v] of Object.entries(rec.data || {})) {
      allFields.add(k);
      if (v !== '' && v !== null && v !== undefined) {
        const n = parseFlexibleNumber(v);
        if (typeof n === 'number' && Number.isFinite(n)) {
          numericFields.add(k);
        }
      }
    }
  }

  const queryableFields = [];
  const restrictedPersonalFields = [];
  for (const field of allFields) {
    if (isRestrictedPersonalField(field)) {
      restrictedPersonalFields.push(field);
    } else {
      queryableFields.push(field);
    }
  }

  const summableNumericFields = [];
  const nonSummableNumericFields = [];
  for (const f of numericFields) {
    if (isRestrictedPersonalField(f)) continue;
    const cls = classifyNumericColumn(f, { departmentId: cleanDeptId });
    if (cls.summable) summableNumericFields.push(f);
    else nonSummableNumericFields.push(f);
  }

  return {
    supported: true,
    departmentId: dept.id,
    departmentName: dept.name,
    csvFormatName: dept.csvFormatName,
    ...(sourceType ? { sourceType } : {}),
    totalRecords,
    csvMapping: dept.csvMapping || {},
    queryableFields,
    numericFields: summableNumericFields,
    nonSummableNumericFields,
    restrictedPersonalFieldsCount: restrictedPersonalFields.length,
    latestUploadFilename: effectiveUpload?.originalFilename || null,
    latestUploadedAt: effectiveUpload?.createdAt || null,
  };
}

/**
 * Return a comprehensive aggregated summary for any permitted department,
 * including quantities, raw/currency-grouped amounts, categories, locations, and status counts.
 */
export async function getDepartmentSummary({
  user,
  departmentId,
  dateRange = 'all',
  startDate,
  endDate,
  dateField = '',
  limit = 10,
} = {}) {
  const cleanDeptId = normalizeDepartmentId(departmentId);
  if (!cleanDeptId) {
    throw createHttpError(400, 'departmentId is required.');
  }
  assertDepartmentReadAccess(user, cleanDeptId);

  const safeLimit = clampLimit(limit, 10, 25);

  const dept = await Department.findOne({ id: cleanDeptId }).lean();
  if (!dept) {
    throw createHttpError(404, `Department "${cleanDeptId}" was not found.`);
  }

  const mappedDateCol = dept.csvMapping?.dateColumn || '';
  let {
    normalizedRange,
    dateWindow,
    dateFieldUsed,
    records,
    dateFilterStats,
  } = await fetchDepartmentRecordsWithDateFilter({
    departmentId: cleanDeptId,
    dateRange,
    startDate,
    endDate,
    dateField,
    mappedDateColumn: mappedDateCol,
  });

  const [totalAllDates, dbLatestUpload] = await Promise.all([
    dateWindow
      ? DepartmentRecord.countDocuments({ environment: APP_ENV, departmentId: cleanDeptId })
      : Promise.resolve(null),
    getLatestUploadInfo(cleanDeptId),
  ]);

  let latestUpload = dbLatestUpload;
  let effectiveDept = dept;
  let kbFallback = null;
  if (records.length === 0 && (totalAllDates === null || totalAllDates === 0)) {
    kbFallback = await loadDepartmentKbCsvFallback({
      user,
      departmentId: cleanDeptId,
      dateWindow,
      dateField,
    });
    if (kbFallback) {
      records = kbFallback.records;
      latestUpload = kbFallback.latestUpload;
      dateFieldUsed = kbFallback.dateFieldUsed;
      effectiveDept = {
        ...dept,
        csvMapping: {
          ...(dept.csvMapping || {}),
          ...(kbFallback.roles.amountCol ? { amountColumn: kbFallback.roles.amountCol } : {}),
          ...(kbFallback.roles.quantityCol ? { quantityColumn: kbFallback.roles.quantityCol } : {}),
          ...(kbFallback.roles.categoryCol ? { categoryColumn: kbFallback.roles.categoryCol } : {}),
          ...(kbFallback.roles.locationCol ? { locationColumn: kbFallback.roles.locationCol } : {}),
        },
      };
    }
  }

  if (records.length === 0) {
    const baseTotal = kbFallback
      ? kbFallback.totalUnfilteredRecords
      : totalAllDates === null
        ? 0
        : totalAllDates;
    return {
      supported: true,
      hasData: baseTotal > 0,
      departmentId: dept.id,
      departmentName: dept.name,
      csvFormatName: dept.csvFormatName,
      dateRange: normalizedRange,
      dateFieldUsed,
      dateFilterStats,
      recordCount: 0,
      totalRecordsAllDates: baseTotal,
      latestUpload,
      message:
        baseTotal === 0
          ? `No records have been uploaded for ${dept.name} in the active (${APP_ENV}) environment yet.`
          : `No ${dept.name} records matched the requested date filter (${normalizedRange} on ${dateFieldUsed}), though ${baseTotal} record(s) exist across all dates.`,
    };
  }

  const isInventory = cleanDeptId === 'inventory';
  const isImports = cleanDeptId === 'import-procurement';
  let invBasis = null;
  if (isInventory) {
    invBasis = verifyInventoryValuationBasis(records);
    if (!invBasis.confirmed && dateWindow) {
      const allInv = await DepartmentRecord.find({
        environment: APP_ENV,
        departmentId: 'inventory',
      })
        .limit(200)
        .select('canonical data');
      invBasis = verifyInventoryValuationBasis(allInv);
    }
  }

  let recordsWithDate = 0;
  let earliestDate = null;
  let latestDate = null;
  let quantityCount = 0;
  let totalProductQuantity = 0;
  let amountCount = 0;
  let rawAmountSum = 0;
  let minAmount = null;
  let maxAmount = null;
  let secondaryCount = 0;
  let secondarySum = 0;
  let hasExplicitCurrency = false;
  const currencyMap = new Map();

  const categoryMap = new Map();
  const locationMap = new Map();
  const statusMap = new Map();

  for (const rec of records) {
    if (rec.recordDate) {
      recordsWithDate += 1;
      const d = new Date(rec.recordDate);
      if (!earliestDate || d < earliestDate) earliestDate = d;
      if (!latestDate || d > latestDate) latestDate = d;
    }

    const isCanceled = isImports && isImportRowCanceled(rec);
    const c = rec.canonical || {};
    const hasQty = typeof c.quantity === 'number' && Number.isFinite(c.quantity);
    if (hasQty && !isCanceled) {
      quantityCount += 1;
      totalProductQuantity += c.quantity;
    }

    const effectiveAmt = isInventory
      ? getVerifiedInventoryRecordValue(rec, invBasis)
      : typeof c.amount === 'number' && Number.isFinite(c.amount)
        ? c.amount
        : null;
    const hasAmt = typeof effectiveAmt === 'number' && Number.isFinite(effectiveAmt);
    const recCurrency = detectCurrencyFromRecord(rec);
    if (recCurrency) hasExplicitCurrency = true;
    if (hasAmt && !isCanceled) {
      amountCount += 1;
      rawAmountSum += effectiveAmt;
      if (minAmount === null || effectiveAmt < minAmount) minAmount = effectiveAmt;
      if (maxAmount === null || effectiveAmt > maxAmount) maxAmount = effectiveAmt;
      accumulateCurrencyAmount(currencyMap, recCurrency, effectiveAmt);
    }

    if (typeof c.secondaryMetric === 'number' && Number.isFinite(c.secondaryMetric) && !isCanceled) {
      secondaryCount += 1;
      secondarySum += c.secondaryMetric;
    }

    const category = readCleanString(c.category, 'Uncategorized');
    const catEntry = categoryMap.get(category) || {
      category,
      recordCount: 0,
      productQuantity: 0,
      rawAmount: 0,
    };
    catEntry.recordCount += 1;
    if (!isCanceled) {
      if (hasQty) catEntry.productQuantity += c.quantity;
      if (hasAmt) catEntry.rawAmount += effectiveAmt;
    }
    categoryMap.set(category, catEntry);

    const locationVal = c.location || rec.data?.Zone || null;
    const location = readCleanString(locationVal, 'Unspecified');
    const locEntry = locationMap.get(location) || {
      location,
      recordCount: 0,
      productQuantity: 0,
      rawAmount: 0,
    };
    locEntry.recordCount += 1;
    if (!isCanceled) {
      if (hasQty) locEntry.productQuantity += c.quantity;
      if (hasAmt) locEntry.rawAmount += effectiveAmt;
    }
    locationMap.set(location, locEntry);

    if (c.status) {
      const status = readCleanString(c.status);
      statusMap.set(status, (statusMap.get(status) || 0) + 1);
    }
  }

  const sortByCountDesc = (a, b) => b.recordCount - a.recordCount;
  const allowCategoryAmount =
    amountCount > 0 && !hasExplicitCurrency && (!isInventory || Boolean(invBasis?.confirmed));
  const topCategories = Array.from(categoryMap.values())
    .map((entry) => ({
      category: entry.category,
      recordCount: entry.recordCount,
      ...(quantityCount > 0 ? { productQuantity: roundTwo(entry.productQuantity) } : {}),
      ...(allowCategoryAmount ? { rawAmount: roundTwo(entry.rawAmount) } : {}),
    }))
    .sort(sortByCountDesc)
    .slice(0, safeLimit);

  const topLocations = Array.from(locationMap.values())
    .map((entry) => ({
      location: entry.location,
      recordCount: entry.recordCount,
      ...(quantityCount > 0 ? { productQuantity: roundTwo(entry.productQuantity) } : {}),
      ...(allowCategoryAmount ? { rawAmount: roundTwo(entry.rawAmount) } : {}),
    }))
    .sort(sortByCountDesc)
    .slice(0, safeLimit);

  const statusBreakdown = Array.from(statusMap.entries())
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, safeLimit);

  const result = {
    supported: true,
    hasData: true,
    departmentId: effectiveDept.id,
    departmentName: effectiveDept.name,
    csvFormatName: effectiveDept.csvFormatName,
    ...(kbFallback ? { sourceType: 'knowledge_csv' } : {}),
    mappedColumns: effectiveDept.csvMapping || {},
    dateRange: normalizedRange,
    dateFieldUsed,
    recordCount: records.length,
    recordsWithDate,
    earliestRecordDate: earliestDate ? earliestDate.toISOString().slice(0, 10) : null,
    latestRecordDate: latestDate ? latestDate.toISOString().slice(0, 10) : null,
    latestUpload,
    topCategories,
    topLocations,
    statusBreakdown,
  };

  if (quantityCount > 0) {
    result.totalProductQuantity = roundTwo(totalProductQuantity);
    result.averageQuantityPerRecord = roundTwo(totalProductQuantity / quantityCount);
    const unitSummary = summarizeUnitsFromRecords(records);
    if (unitSummary) result.unitSummary = unitSummary;
  }

  if (cleanDeptId === 'inventory') {
    const invVal = computeInventoryValuation(records);
    result.valuation = invVal.valuation;
    result.distinctBatchCount = invVal.distinctBatchCount;
    result.distinctIntrSerialCount = invVal.distinctIntrSerialCount;
    if (invVal.valuation.valuationConfirmed) {
      result.amountSummary = {
        amountField: 'Verified Stock Value',
        multiCurrency: false,
        currency: invVal.valuation.currency,
        totalAmount: invVal.valuation.totalValue,
        recordsWithAmount: invVal.valuation.recordsValued,
      };
    }
  } else if (amountCount > 0) {
    const amountColumnLabel = effectiveDept.csvMapping?.amountColumn || 'Mapped Amount';
    const inferredCur = inferCurrencyFromRecords(records, cleanDeptId);
    if (hasExplicitCurrency && currencyMap.size > 1) {
      result.amountSummary = {
        amountField: amountColumnLabel,
        multiCurrency: true,
        totalsByCurrency: formatCurrencyBreakdown(currencyMap),
      };
    } else if (hasExplicitCurrency && currencyMap.size === 1) {
      const only = formatCurrencyBreakdown(currencyMap)[0];
      result.amountSummary = {
        amountField: amountColumnLabel,
        multiCurrency: false,
        currency: only.currency,
        totalAmount: only.totalAmount,
        averageAmount: only.averageAmount,
        minAmount: roundTwo(minAmount),
        maxAmount: roundTwo(maxAmount),
        recordsWithAmount: amountCount,
      };
    } else {
      result.amountSummary = {
        amountField: amountColumnLabel,
        multiCurrency: false,
        ...(inferredCur.currency ? { currency: inferredCur.currency } : {}),
        totalAmount: roundTwo(rawAmountSum),
        averageAmount: roundTwo(rawAmountSum / amountCount),
        minAmount: roundTwo(minAmount),
        maxAmount: roundTwo(maxAmount),
        recordsWithAmount: amountCount,
      };
    }
  }

  if (secondaryCount > 0 && cleanDeptId !== 'inventory') {
    result.secondaryMetricSummary = {
      field: dept.csvMapping?.secondaryMetricColumn || 'Secondary Metric',
      label: dept.csvMapping?.secondaryMetricLabel || 'Secondary Metric',
      sum: roundTwo(secondarySum),
      average: roundTwo(secondarySum / secondaryCount),
      recordsWithMetric: secondaryCount,
    };
  }

  if (cleanDeptId === 'import-procurement') {
    const qualityAudit = auditImportDataQuality(records);
    const refAudit = qualityAudit.containerReferences;
    let activeOrderQty = 0;
    let canceledOrderQty = 0;
    for (const rec of records) {
      const q = resolveImportOrderQuantity(rec);
      if (isImportRowCanceled(rec)) canceledOrderQty += q;
      else activeOrderQty += q;
    }

    result.activeRecordsCount = refAudit.activeRecordsCount;
    result.canceledRecordsCount = refAudit.canceledRecordsCount;
    result.activeOrderQuantityExcludingCanceled = roundTwo(activeOrderQty);
    result.canceledOrderQuantity = roundTwo(canceledOrderQty);
    result.containerCount = refAudit.all.distinctRefCount;
    result.activeContainerCountExcludingCanceled =
      refAudit.activeExcludingCanceled.distinctRefCount;
    result.containerIdentifierField = 'Customer/Vendor Ref. No.';
    result.containerReferenceSummary = {
      distinctRefCountAll: refAudit.all.distinctRefCount,
      distinctRefCountActive: refAudit.activeExcludingCanceled.distinctRefCount,
      strictIsoContainerCountAll: refAudit.all.isoStandardRefCount,
      strictIsoContainerCountActive: refAudit.activeExcludingCanceled.isoStandardRefCount,
      incompleteOrMalformedRefCountAll: refAudit.all.incompleteOrMalformedRefCount,
      incompleteOrMalformedRefCountActive:
        refAudit.activeExcludingCanceled.incompleteOrMalformedRefCount,
      noOfContainerColumnIsConstantOnePerRow: refAudit.noOfContainerColumn.isConstantOnePerRow,
    };
    if (qualityAudit.warnings.length > 0) {
      result.dataQualityWarnings = qualityAudit.warnings;
    }
  } else if (cleanDeptId === 'sales') {
    const docNos = new Set();
    for (const r of records) {
      const d = readCleanString(r.data?.['Document Number'], '');
      if (d) docNos.add(d);
    }
    result.distinctDocumentCount = docNos.size;
  }

  const distinctFieldCand =
    kbFallback?.roles?.distinctCol ||
    (cleanDeptId === 'logistics' ? 'DMR' : '');
  if (distinctFieldCand) {
    const distinctVals = new Set();
    for (const r of records) {
      const v = readCleanString(r.data?.[distinctFieldCand], '');
      if (v) distinctVals.add(v);
    }
    if (distinctVals.size > 0) {
      result.distinctEntityField = distinctFieldCand;
      result.distinctEntityCount = distinctVals.size;
      if (distinctFieldCand.toUpperCase() === 'DMR') {
        result.distinctDmrCount = distinctVals.size;
      }
    }
  }

  return result;
}

/**
 * Dynamic aggregation tool across ANY non-sensitive field in ANY permitted department.
 */
export async function analyzeDepartmentData({
  user,
  departmentId,
  groupByField = '',
  sortBy = 'recordCount',
  dateRange = 'all',
  startDate,
  endDate,
  dateField = '',
  limit = 10,
} = {}) {
  const cleanDeptId = normalizeDepartmentId(departmentId);
  if (!cleanDeptId) {
    throw createHttpError(400, 'departmentId is required.');
  }
  assertDepartmentReadAccess(user, cleanDeptId);

  const cleanGroupField = String(groupByField || '').trim();
  if (cleanGroupField && isRestrictedPersonalField(cleanGroupField)) {
    throw createHttpError(
      403,
      `Field "${cleanGroupField}" contains restricted personal information and cannot be queried by AI.`,
    );
  }

  const safeLimit = clampLimit(limit, 10, 50);

  const dept = await Department.findOne({ id: cleanDeptId }).lean();
  if (!dept) {
    throw createHttpError(404, `Department "${cleanDeptId}" was not found.`);
  }

  let {
    normalizedRange,
    dateFieldUsed,
    records,
    dateFilterStats,
  } = await fetchDepartmentRecordsWithDateFilter({
    departmentId: cleanDeptId,
    dateRange,
    startDate,
    endDate,
    dateField,
    select: 'canonical data recordDate',
    mappedDateColumn: dept.csvMapping?.dateColumn || '',
  });

  let effectiveDept = dept;
  let kbFallback = null;
  if (records.length === 0) {
    const totalAllDates =
      dateRange !== 'all'
        ? await DepartmentRecord.countDocuments({ environment: APP_ENV, departmentId: cleanDeptId })
        : 0;
    if (totalAllDates === 0) {
      const dateWin = validateDateParams({ dateRange, startDate, endDate }).dateWindow;
      kbFallback = await loadDepartmentKbCsvFallback({
        user,
        departmentId: cleanDeptId,
        dateWindow: dateWin,
        dateField,
      });
      if (kbFallback) {
        records = kbFallback.records;
        dateFieldUsed = kbFallback.dateFieldUsed;
        effectiveDept = {
          ...dept,
          csvMapping: {
            ...(dept.csvMapping || {}),
            ...(kbFallback.roles.amountCol ? { amountColumn: kbFallback.roles.amountCol } : {}),
            ...(kbFallback.roles.quantityCol ? { quantityColumn: kbFallback.roles.quantityCol } : {}),
            ...(kbFallback.roles.categoryCol ? { categoryColumn: kbFallback.roles.categoryCol } : {}),
            ...(kbFallback.roles.locationCol ? { locationColumn: kbFallback.roles.locationCol } : {}),
          },
        };
      }
    }
  }

  if (records.length === 0) {
    return {
      supported: true,
      hasData: false,
      departmentId: dept.id,
      departmentName: dept.name,
      dateRange: normalizedRange,
      dateFieldUsed,
      dateFilterStats,
      totalRecords: 0,
      groups: [],
      message: `No ${dept.name} records found for the requested date range.`,
    };
  }

  const effectiveGroupField =
    cleanGroupField ||
    effectiveDept.csvMapping?.categoryColumn ||
    effectiveDept.csvMapping?.locationColumn ||
    'canonical.category';

  const isInventory = cleanDeptId === 'inventory';
  const isImports = cleanDeptId === 'import-procurement';
  let invBasis = null;
  if (isInventory) {
    invBasis = verifyInventoryValuationBasis(records);
    if (!invBasis.confirmed && dateRange !== 'all') {
      const allInv = await DepartmentRecord.find({
        environment: APP_ENV,
        departmentId: 'inventory',
      })
        .limit(200)
        .select('canonical data');
      invBasis = verifyInventoryValuationBasis(allInv);
    }
  }

  const sanitizeGroupLabel = isCustomerOrNameField(effectiveGroupField);
  const groups = new Map();
  let hasMultipleCurrencies = false;
  const overallCurrencies = new Set();

  for (const rec of records) {
    const isCanceled = isImports && isImportRowCanceled(rec);
    const rawGroupVal =
      effectiveGroupField === 'canonical.category'
        ? rec.canonical?.category
        : effectiveGroupField === 'canonical.location'
          ? rec.canonical?.location
          : effectiveGroupField === 'canonical.status'
            ? rec.canonical?.status
            : rec.data?.[effectiveGroupField];

    const baseKey = readCleanString(rawGroupVal);
    const key = sanitizeGroupLabel ? sanitizeCustomerDisplayName(baseKey, baseKey) : baseKey;
    const entry = groups.get(key) || {
      group: key,
      recordCount: 0,
      activeRecordCount: 0,
      canceledRecordCount: 0,
      quantitySum: 0,
      quantityCount: 0,
      amountSum: 0,
      amountCount: 0,
      currencyMap: new Map(),
    };

    entry.recordCount += 1;
    if (isImports) {
      if (isCanceled) entry.canceledRecordCount += 1;
      else entry.activeRecordCount += 1;
    }
    if (!isCanceled && typeof rec.canonical?.quantity === 'number' && Number.isFinite(rec.canonical.quantity)) {
      entry.quantitySum += rec.canonical.quantity;
      entry.quantityCount += 1;
    }
    const effectiveAmt = isInventory
      ? getVerifiedInventoryRecordValue(rec, invBasis)
      : typeof rec.canonical?.amount === 'number' && Number.isFinite(rec.canonical.amount)
        ? rec.canonical.amount
        : null;
    if (!isCanceled && typeof effectiveAmt === 'number' && Number.isFinite(effectiveAmt)) {
      entry.amountSum += effectiveAmt;
      entry.amountCount += 1;
      const cur = detectCurrencyFromRecord(rec);
      if (cur) overallCurrencies.add(cur);
      accumulateCurrencyAmount(entry.currencyMap, cur, effectiveAmt);
    }

    groups.set(key, entry);
  }

  hasMultipleCurrencies = overallCurrencies.size > 1;
  const normalizedSort = String(sortBy || 'recordCount').trim().toLowerCase();

  const formatted = Array.from(groups.values()).map(
    ({ currencyMap, quantitySum, quantityCount, amountSum, amountCount, activeRecordCount, canceledRecordCount, ...rest }) => {
      const item = {
        ...rest,
        ...(isImports ? { activeRecordCount, canceledRecordCount } : {}),
        totalQuantity: roundTwo(quantitySum),
        averageQuantity: quantityCount > 0 ? roundTwo(quantitySum / quantityCount) : 0,
      };
      if (hasMultipleCurrencies) {
        item.totalsByCurrency = formatCurrencyBreakdown(currencyMap);
      } else if (!isInventory || invBasis?.confirmed) {
        item.totalAmount = roundTwo(amountSum);
        item.averageAmount = amountCount > 0 ? roundTwo(amountSum / amountCount) : 0;
      }
      return item;
    },
  );

  formatted.sort((a, b) => {
    if (normalizedSort === 'quantity') return b.totalQuantity - a.totalQuantity;
    if (normalizedSort === 'amount' && !hasMultipleCurrencies) {
      return (b.totalAmount || 0) - (a.totalAmount || 0);
    }
    return b.recordCount - a.recordCount;
  });

  return {
    supported: true,
    hasData: true,
    departmentId: effectiveDept.id,
    departmentName: effectiveDept.name,
    ...(kbFallback ? { sourceType: 'knowledge_csv' } : {}),
    dateRange: normalizedRange,
    groupByField: effectiveGroupField,
    amountField: isInventory
      ? invBasis?.confirmed
        ? 'Verified Stock Value (Rate)'
        : null
      : effectiveDept.csvMapping?.amountColumn || null,
    quantityField: effectiveDept.csvMapping?.quantityColumn || null,
    multiCurrency: hasMultipleCurrencies,
    ...(isInventory ? { valuationConfirmed: Boolean(invBasis?.confirmed) } : {}),
    totalRecords: records.length,
    groups: formatted.slice(0, safeLimit),
    assumptionNote: hasMultipleCurrencies
      ? 'Multi-currency amounts are grouped separately by currency within each group (active non-canceled rows for Imports).'
      : isInventory
        ? invBasis?.description
        : effectiveDept.csvMapping?.amountColumn
          ? `Amounts reflect raw CSV "${effectiveDept.csvMapping.amountColumn}" totals.`
          : null,
  };
}

function summarizePeriodRecords(records, { departmentId = '', invBasis = null } = {}) {
  const isInventory = departmentId === 'inventory';
  const isImports = departmentId === 'import-procurement';
  let quantitySum = 0;
  let quantityCount = 0;
  let amountSum = 0;
  let amountCount = 0;
  const currencyMap = new Map();
  const currencies = new Set();

  for (const rec of records) {
    const isCanceled = isImports && isImportRowCanceled(rec);
    if (!isCanceled && typeof rec.canonical?.quantity === 'number' && Number.isFinite(rec.canonical.quantity)) {
      quantitySum += rec.canonical.quantity;
      quantityCount += 1;
    }
    const effectiveAmt = isInventory
      ? getVerifiedInventoryRecordValue(rec, invBasis)
      : typeof rec.canonical?.amount === 'number' && Number.isFinite(rec.canonical.amount)
        ? rec.canonical.amount
        : null;
    if (!isCanceled && typeof effectiveAmt === 'number' && Number.isFinite(effectiveAmt)) {
      amountSum += effectiveAmt;
      amountCount += 1;
      const cur = detectCurrencyFromRecord(rec);
      if (cur) currencies.add(cur);
      accumulateCurrencyAmount(currencyMap, cur, effectiveAmt);
    }
  }

  return {
    recordCount: records.length,
    totalQuantity: roundTwo(quantitySum),
    quantityCount,
    amountCount,
    multiCurrency: currencies.size > 1,
    currencies: Array.from(currencies),
    rawTotalAmount:
      currencies.size > 1 || (isInventory && !invBasis?.confirmed)
        ? null
        : roundTwo(amountSum),
    averageAmount:
      currencies.size > 1 || amountCount === 0 || (isInventory && !invBasis?.confirmed)
        ? null
        : roundTwo(amountSum / amountCount),
    totalsByCurrency: currencies.size > 1 ? formatCurrencyBreakdown(currencyMap) : undefined,
  };
}

function calcPercentChange(currentVal, previousVal) {
  if (currentVal === null || previousVal === null) return null;
  if (previousVal === 0) return currentVal === 0 ? 0 : null;
  return roundTwo(((currentVal - previousVal) / Math.abs(previousVal)) * 100);
}

/**
 * Compare two time periods (month-over-month, week-over-week, or custom windows)
 * for any permitted department.
 */
export async function compareDepartmentPeriods({
  user,
  departmentId,
  periodType = 'month_over_month',
  currentStart,
  currentEnd,
  previousStart,
  previousEnd,
} = {}) {
  const cleanDeptId = normalizeDepartmentId(departmentId);
  if (!cleanDeptId) {
    throw createHttpError(400, 'departmentId is required.');
  }
  assertDepartmentReadAccess(user, cleanDeptId);

  const dept = await Department.findOne({ id: cleanDeptId }).lean();
  if (!dept) {
    throw createHttpError(404, `Department "${cleanDeptId}" was not found.`);
  }

  const mode = String(periodType || 'month_over_month').trim().toLowerCase();
  const now = new Date();
  let curRange;
  let prevRange;

  if (currentStart || currentEnd || previousStart || previousEnd || mode === 'custom') {
    if (!currentStart || !currentEnd || !previousStart || !previousEnd) {
      throw createHttpError(
        400,
        'Custom comparison requires currentStart, currentEnd, previousStart, and previousEnd (YYYY-MM-DD).',
      );
    }
    curRange = validateDateParams({
      dateRange: 'custom',
      startDate: currentStart,
      endDate: currentEnd,
    });
    prevRange = validateDateParams({
      dateRange: 'custom',
      startDate: previousStart,
      endDate: previousEnd,
    });
  } else if (mode === 'week_over_week') {
    const curEndDate = new Date(now);
    const curStartDate = new Date(now);
    curStartDate.setUTCDate(curStartDate.getUTCDate() - 6);
    const prevEndDate = new Date(curStartDate);
    prevEndDate.setUTCDate(prevEndDate.getUTCDate() - 1);
    const prevStartDate = new Date(prevEndDate);
    prevStartDate.setUTCDate(prevStartDate.getUTCDate() - 6);

    curRange = validateDateParams({
      dateRange: 'custom',
      startDate: curStartDate.toISOString().slice(0, 10),
      endDate: curEndDate.toISOString().slice(0, 10),
    });
    prevRange = validateDateParams({
      dateRange: 'custom',
      startDate: prevStartDate.toISOString().slice(0, 10),
      endDate: prevEndDate.toISOString().slice(0, 10),
    });
  } else {
    // Default: current calendar month vs previous calendar month (UTC)
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth();
    const curStartIso = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
    const curEndIso = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
    const prevStartIso = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
    const prevEndIso = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

    curRange = validateDateParams({
      dateRange: 'custom',
      startDate: curStartIso,
      endDate: curEndIso,
    });
    prevRange = validateDateParams({
      dateRange: 'custom',
      startDate: prevStartIso,
      endDate: prevEndIso,
    });
  }

  const [curRecords, prevRecords, totalAllDates] = await Promise.all([
    DepartmentRecord.find(buildDepartmentQuery(cleanDeptId, curRange.dateWindow)).select(
      'canonical data recordDate',
    ),
    DepartmentRecord.find(buildDepartmentQuery(cleanDeptId, prevRange.dateWindow)).select(
      'canonical data recordDate',
    ),
    DepartmentRecord.countDocuments({ environment: APP_ENV, departmentId: cleanDeptId }),
  ]);

  let invBasis = null;
  if (cleanDeptId === 'inventory') {
    invBasis = verifyInventoryValuationBasis([...curRecords, ...prevRecords]);
    if (!invBasis.confirmed) {
      const allInv = await DepartmentRecord.find({
        environment: APP_ENV,
        departmentId: 'inventory',
      })
        .limit(200)
        .select('canonical data');
      invBasis = verifyInventoryValuationBasis(allInv);
    }
  }

  const currentSummary = summarizePeriodRecords(curRecords, { departmentId: cleanDeptId, invBasis });
  const previousSummary = summarizePeriodRecords(prevRecords, { departmentId: cleanDeptId, invBasis });
  const curLabelStart = curRange.dateWindow.$gte.toISOString().slice(0, 10);
  const curLabelEnd = curRange.dateWindow.$lte.toISOString().slice(0, 10);
  const prevLabelStart = prevRange.dateWindow.$gte.toISOString().slice(0, 10);
  const prevLabelEnd = prevRange.dateWindow.$lte.toISOString().slice(0, 10);

  const amountDelta =
    currentSummary.rawTotalAmount !== null && previousSummary.rawTotalAmount !== null
      ? roundTwo(currentSummary.rawTotalAmount - previousSummary.rawTotalAmount)
      : null;

  return {
    supported: true,
    departmentId: dept.id,
    departmentName: dept.name,
    periodType: mode,
    amountField: dept.csvMapping?.amountColumn || null,
    totalRecordsAllDates: totalAllDates,
    currentPeriod: {
      startDate: curLabelStart,
      endDate: curLabelEnd,
      ...currentSummary,
    },
    previousPeriod: {
      startDate: prevLabelStart,
      endDate: prevLabelEnd,
      ...previousSummary,
    },
    changes: {
      recordDelta: currentSummary.recordCount - previousSummary.recordCount,
      recordPercentChange: calcPercentChange(
        currentSummary.recordCount,
        previousSummary.recordCount,
      ),
      quantityDelta: roundTwo(
        currentSummary.totalQuantity - previousSummary.totalQuantity,
      ),
      quantityPercentChange: calcPercentChange(
        currentSummary.totalQuantity,
        previousSummary.totalQuantity,
      ),
      amountDelta,
      amountPercentChange: calcPercentChange(
        currentSummary.rawTotalAmount,
        previousSummary.rawTotalAmount,
      ),
    },
    assumptionNote:
      currentSummary.multiCurrency || previousSummary.multiCurrency
        ? 'Multi-currency records are reported separately by currency.'
        : dept.csvMapping?.amountColumn
          ? `Amounts reflect raw CSV "${dept.csvMapping.amountColumn}" totals within mapped recordDate windows.`
          : null,
  };
}

/**
 * Chronological daily or monthly trends for any permitted department.
 */
export async function getDepartmentTrends({
  user,
  departmentId,
  granularity = 'day',
  dateRange = 'all',
  startDate,
  endDate,
  dateField = '',
  limit = 25,
} = {}) {
  const cleanDeptId = normalizeDepartmentId(departmentId);
  if (!cleanDeptId) {
    throw createHttpError(400, 'departmentId is required.');
  }
  assertDepartmentReadAccess(user, cleanDeptId);

  const safeGranularity =
    String(granularity || 'day').trim().toLowerCase() === 'month' ? 'month' : 'day';
  const safeLimit = clampLimit(limit, 25, 60);

  const dept = await Department.findOne({ id: cleanDeptId }).lean();
  if (!dept) {
    throw createHttpError(404, `Department "${cleanDeptId}" was not found.`);
  }

  const {
    normalizedRange,
    dateFieldUsed,
    usedFallbackRecordDate,
    records,
    dateFilterStats,
  } = await fetchDepartmentRecordsWithDateFilter({
    departmentId: cleanDeptId,
    dateRange,
    startDate,
    endDate,
    dateField,
    select: 'canonical data recordDate',
    mappedDateColumn: dept.csvMapping?.dateColumn || '',
  });

  const isInventory = cleanDeptId === 'inventory';
  const isImports = cleanDeptId === 'import-procurement';
  let invBasis = null;
  if (isInventory) {
    invBasis = verifyInventoryValuationBasis(records);
    if (!invBasis.confirmed && dateRange !== 'all') {
      const allInv = await DepartmentRecord.find({
        environment: APP_ENV,
        departmentId: 'inventory',
      })
        .limit(200)
        .select('canonical data');
      invBasis = verifyInventoryValuationBasis(allInv);
    }
  }

  const buckets = new Map();
  const currencies = new Set();
  let undatedCount = 0;
  let suspiciousHistoricalOrFutureCount = 0;
  const suspiciousYears = new Set();

  for (const rec of records) {
    const isCanceled = isImports && isImportRowCanceled(rec);
    let bucketDate = null;
    if (usedFallbackRecordDate) {
      bucketDate = rec.recordDate ? new Date(rec.recordDate) : null;
    } else {
      const parsed = parseFlexibleDate(rec?.data?.[dateFieldUsed]);
      bucketDate = parsed instanceof Date ? parsed : null;
    }

    if (!bucketDate || Number.isNaN(bucketDate.getTime())) {
      undatedCount += 1;
      continue;
    }
    if (isSuspiciousOperationalDate(bucketDate)) {
      suspiciousHistoricalOrFutureCount += 1;
      suspiciousYears.add(bucketDate.getUTCFullYear());
    }
    const iso = bucketDate.toISOString();
    const periodKey = safeGranularity === 'month' ? iso.slice(0, 7) : iso.slice(0, 10);

    const entry = buckets.get(periodKey) || {
      period: periodKey,
      recordCount: 0,
      totalQuantity: 0,
      rawAmountSum: 0,
      currencyMap: new Map(),
    };
    entry.recordCount += 1;
    if (!isCanceled && typeof rec.canonical?.quantity === 'number' && Number.isFinite(rec.canonical.quantity)) {
      entry.totalQuantity += rec.canonical.quantity;
    }
    const effectiveAmt = isInventory
      ? getVerifiedInventoryRecordValue(rec, invBasis)
      : typeof rec.canonical?.amount === 'number' && Number.isFinite(rec.canonical.amount)
        ? rec.canonical.amount
        : null;
    if (!isCanceled && typeof effectiveAmt === 'number' && Number.isFinite(effectiveAmt)) {
      entry.rawAmountSum += effectiveAmt;
      const cur = detectCurrencyFromRecord(rec);
      if (cur) currencies.add(cur);
      accumulateCurrencyAmount(entry.currencyMap, cur, effectiveAmt);
    }
    buckets.set(periodKey, entry);
  }

  const multiCurrency = currencies.size > 1;
  const timeline = Array.from(buckets.values())
    .sort((a, b) => a.period.localeCompare(b.period))
    .slice(-safeLimit)
    .map(({ currencyMap, rawAmountSum, totalQuantity, ...rest }) => ({
      ...rest,
      totalQuantity: roundTwo(totalQuantity),
      ...(multiCurrency
        ? { totalsByCurrency: formatCurrencyBreakdown(currencyMap) }
        : !isInventory || invBasis?.confirmed
          ? { rawTotalAmount: roundTwo(rawAmountSum) }
          : {}),
    }));

  return {
    supported: true,
    departmentId: dept.id,
    departmentName: dept.name,
    granularity: safeGranularity,
    dateRange: normalizedRange,
    dateFieldUsed,
    dateFilterStats,
    amountField: isInventory
      ? invBasis?.confirmed
        ? 'Verified Stock Value (Rate)'
        : null
      : dept.csvMapping?.amountColumn || null,
    multiCurrency,
    totalRecords: records.length,
    undatedRecordsExcluded: undatedCount,
    suspiciousHistoricalOrFutureCount,
    ...(suspiciousYears.size > 0
      ? { suspiciousYears: Array.from(suspiciousYears).sort((a, b) => a - b) }
      : {}),
    timeline,
  };
}

/**
 * Complete company-wide live business summary across all departments permitted to the user.
 */
export async function getCompanyWideSummary({
  user,
  dateRange = 'all',
  startDate,
  endDate,
} = {}) {
  assertAuthenticatedUser(user);
  const { dateRange: normalizedRange } = validateDateParams({
    dateRange,
    startDate,
    endDate,
  });

  const allDepartments = await Department.find().sort({ code: 1 }).lean();
  const permitted = allDepartments.filter((dept) =>
    userHasDepartmentAccess(user, dept.id, 'read'),
  );
  const restrictedOut = allDepartments
    .filter((dept) => !userHasDepartmentAccess(user, dept.id, 'read'))
    .map((d) => d.id);

  const summaries = await Promise.all(
    permitted.map((dept) =>
      getDepartmentSummary({
        user,
        departmentId: dept.id,
        dateRange: normalizedRange,
        startDate,
        endDate,
        limit: 5,
      }),
    ),
  );

  const totalRecords = summaries.reduce((sum, s) => sum + (s.recordCount || 0), 0);
  const departmentsWithData = summaries.filter((s) => s.recordCount > 0).length;

  return {
    supported: true,
    scope:
      restrictedOut.length === 0 ? 'company-wide' : 'permitted-departments-only',
    dateRange: normalizedRange,
    permittedDepartmentCount: permitted.length,
    departmentsWithDataCount: departmentsWithData,
    totalRecords,
    ...(restrictedOut.length > 0
      ? { restrictedDepartmentIdsExcluded: restrictedOut }
      : {}),
    departments: summaries.map((s) => ({
      departmentId: s.departmentId,
      departmentName: s.departmentName,
      hasData: s.hasData,
      ...(s.sourceType ? { sourceType: s.sourceType } : {}),
      recordCount: s.recordCount,
      ...(s.activeRecordsCount !== undefined
        ? { activeRecordsCount: s.activeRecordsCount }
        : {}),
      ...(s.canceledRecordsCount !== undefined
        ? { canceledRecordsCount: s.canceledRecordsCount }
        : {}),
      ...(s.distinctDocumentCount !== undefined
        ? { distinctDocumentCount: s.distinctDocumentCount }
        : {}),
      ...(s.distinctDmrCount !== undefined
        ? { distinctDmrCount: s.distinctDmrCount }
        : {}),
      ...(s.distinctEntityCount !== undefined
        ? {
            distinctEntityField: s.distinctEntityField,
            distinctEntityCount: s.distinctEntityCount,
          }
        : {}),
      earliestRecordDate: s.earliestRecordDate || null,
      latestRecordDate: s.latestRecordDate || null,
      latestUploadedAt: s.latestUpload?.uploadedAt || null,
      totalProductQuantity: s.totalProductQuantity ?? null,
      ...(s.unitSummary ? { unitSummary: s.unitSummary } : {}),
      ...(s.activeOrderQuantityExcludingCanceled !== undefined
        ? { activeOrderQuantityExcludingCanceled: s.activeOrderQuantityExcludingCanceled }
        : {}),
      amountSummary: s.amountSummary || null,
      ...(s.containerCount !== undefined ? { containerCount: s.containerCount } : {}),
      ...(s.activeContainerCountExcludingCanceled !== undefined
        ? { activeContainerCountExcludingCanceled: s.activeContainerCountExcludingCanceled }
        : {}),
      ...(s.containerReferenceSummary
        ? { containerReferenceSummary: s.containerReferenceSummary }
        : {}),
      ...(s.distinctDocumentCount !== undefined
        ? { distinctDocumentCount: s.distinctDocumentCount }
        : {}),
      ...(s.valuation ? { valuation: s.valuation } : {}),
      ...(s.dataQualityWarnings ? { dataQualityWarnings: s.dataQualityWarnings } : {}),
      topCategories: (s.topCategories || []).slice(0, 3),
    })),
  };
}

export async function getImportContainerCount({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  dateField = '',
} = {}) {
  assertDepartmentReadAccess(user, 'import-procurement');
  const dept = await Department.findOne({ id: 'import-procurement' }).lean();
  const {
    normalizedRange,
    dateFieldUsed,
    records,
    dateFilterStats,
  } = await fetchDepartmentRecordsWithDateFilter({
    departmentId: 'import-procurement',
    dateRange,
    startDate,
    endDate,
    dateField,
    select: 'data recordDate',
    mappedDateColumn: dept?.csvMapping?.dateColumn || 'Posting Date',
  });

  const refAudit = analyzeContainerRefs(records, 'import-procurement');
  const warnings = [];
  if (refAudit.noOfContainerColumn.isConstantOnePerRow && refAudit.totalRecords > 0) {
    warnings.push(
      `"No of Container" equals 1 in every row (${refAudit.totalRecords} rows including ${refAudit.canceledRecordsCount} canceled), so summing it equals row count rather than distinct containers.`,
    );
  }
  if (refAudit.all.incompleteOrMalformedRefCount > 0) {
    warnings.push(
      `${refAudit.all.incompleteOrMalformedRefCount} distinct Customer/Vendor Ref. No. values are incomplete or malformed (${refAudit.all.sampleMalformedRefs.slice(0, 6).map((s) => s.ref).join(', ')}).`,
    );
  }

  return {
    supported: true,
    departmentId: 'import-procurement',
    dateRange: normalizedRange,
    dateFieldUsed,
    dateFilterStats,
    identifierField: 'Customer/Vendor Ref. No.',
    containerCount: refAudit.all.distinctRefCount,
    activeContainerCountExcludingCanceled:
      refAudit.activeExcludingCanceled.distinctRefCount,
    totalRecords: refAudit.totalRecords,
    totalRowCountIncludingCanceled: refAudit.totalRecords,
    activeRowCountExcludingCanceled: refAudit.activeRecordsCount,
    activeRecordsCount: refAudit.activeRecordsCount,
    canceledRecordsCount: refAudit.canceledRecordsCount,
    distinctReferenceCountAll: refAudit.all.distinctRefCount,
    distinctReferenceCountActive: refAudit.activeExcludingCanceled.distinctRefCount,
    strictIsoContainerCountAll: refAudit.all.isoStandardRefCount,
    strictIsoContainerCountActive:
      refAudit.activeExcludingCanceled.isoStandardRefCount,
    punctuatedOrSuffixedRefCountAll: refAudit.all.punctuatedOrSuffixedRefCount,
    punctuatedOrSuffixedRefCountActive:
      refAudit.activeExcludingCanceled.punctuatedOrSuffixedRefCount,
    incompleteOrMalformedRefCountAll: refAudit.all.incompleteOrMalformedRefCount,
    incompleteOrMalformedRefCountActive:
      refAudit.activeExcludingCanceled.incompleteOrMalformedRefCount,
    emptyReferenceRowsAll: refAudit.emptyRefRowsAll,
    emptyReferenceRowsActive: refAudit.emptyRefRowsActive,
    duplicateReferenceCountAll: refAudit.all.duplicateRefCount,
    duplicateReferenceExamples: refAudit.all.duplicateExamples,
    sampleMalformedRefs: refAudit.all.sampleMalformedRefs,
    noOfContainerColumn: refAudit.noOfContainerColumn,
    dataQualityWarnings: warnings,
    canceledHandlingNote:
      'Canceled = "Y" rows are excluded in active* metrics and included in *All/total metrics.',
    businessDefinitionNote:
      'Row count, distinct Customer/Vendor Ref. No. count, strict ISO-6346 container count (4 letters + 7 digits), and No of Container sum are distinct quantities and must not be treated as interchangeable.',
  };
}

export async function getImportDocumentStatusSummary({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  dateField = '',
  limit = 10,
} = {}) {
  assertDepartmentReadAccess(user, 'import-procurement');
  const safeLimit = clampLimit(limit, 10, 25);
  const dept = await Department.findOne({ id: 'import-procurement' }).lean();
  const {
    normalizedRange,
    dateFieldUsed,
    records,
    dateFilterStats,
  } = await fetchDepartmentRecordsWithDateFilter({
    departmentId: 'import-procurement',
    dateRange,
    startDate,
    endDate,
    dateField,
    select: 'canonical.status data recordDate',
    mappedDateColumn: dept?.csvMapping?.dateColumn || 'Posting Date',
  });

  const counts = new Map();
  let activeRecordsCount = 0;
  let canceledRecordsCount = 0;

  for (const rec of records) {
    const isCanceled = isImportRowCanceled(rec);
    if (isCanceled) canceledRecordsCount += 1;
    else activeRecordsCount += 1;

    const rawStatus =
      rec.canonical?.status ?? rec.data?.['Document Status'] ?? '';
    const code = readCleanString(rawStatus);
    const entry = counts.get(code) || {
      code,
      count: 0,
      activeCount: 0,
      canceledCount: 0,
    };
    entry.count += 1;
    if (isCanceled) entry.canceledCount += 1;
    else entry.activeCount += 1;
    counts.set(code, entry);
  }

  const statuses = Array.from(counts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, safeLimit);

  return {
    supported: true,
    departmentId: 'import-procurement',
    dateRange: normalizedRange,
    dateFieldUsed,
    dateFilterStats,
    totalRecords: records.length,
    activeRecordsCount,
    canceledRecordsCount,
    statuses,
    note: 'Raw Document Status codes reported directly from MongoDB with active vs Canceled = "Y" split; code meanings (such as C and O) are unconfirmed.',
  };
}

export async function getImportFinancialSummary({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  dateField = '',
} = {}) {
  assertDepartmentReadAccess(user, 'import-procurement');
  const dept = await Department.findOne({ id: 'import-procurement' }).lean();
  const {
    normalizedRange,
    dateFieldUsed,
    records,
    dateFilterStats,
  } = await fetchDepartmentRecordsWithDateFilter({
    departmentId: 'import-procurement',
    dateRange,
    startDate,
    endDate,
    dateField,
    select: 'data canonical.quantity recordDate',
    mappedDateColumn: dept?.csvMapping?.dateColumn || 'Posting Date',
  });

  const byCurrency = new Map();
  let activeRecordsCount = 0;
  let canceledRecordsCount = 0;
  let totalOrderQuantity = 0;
  let activeOrderQuantity = 0;
  let canceledOrderQuantity = 0;
  let totalDutyPopulatedCount = 0;

  for (const rec of records) {
    const cur = readCleanString(rec.data?.['Document Currency']);
    const isCanceled = isImportRowCanceled(rec);
    const invVal = readNumericField(rec, 'Invoice Value');
    const dutyVal = readNumericField(rec, 'DUTY');
    const qtyVal = resolveImportOrderQuantity(rec);

    totalOrderQuantity += qtyVal;
    if (isCanceled) {
      canceledRecordsCount += 1;
      canceledOrderQuantity += qtyVal;
    } else {
      activeRecordsCount += 1;
      activeOrderQuantity += qtyVal;
    }

    const entry = byCurrency.get(cur) || {
      currency: cur,
      totalRecords: 0,
      activeRecords: 0,
      canceledRecords: 0,
      containerRefsAll: new Set(),
      containerRefsActive: new Set(),
      isoRefsAll: new Set(),
      isoRefsActive: new Set(),
      invoiceValueAll: 0,
      invoiceValueActive: 0,
      invoicePopulatedAll: 0,
      nonZeroInvoiceAll: 0,
      nonZeroInvoiceActive: 0,
      dutyTotalAll: 0,
      dutyTotalActive: 0,
      dutyPopulatedAll: 0,
      dutyPopulatedActive: 0,
      orderQuantityAll: 0,
      orderQuantityActive: 0,
      orderQuantityCanceled: 0,
    };

    entry.totalRecords += 1;
    if (isCanceled) {
      entry.canceledRecords += 1;
      entry.orderQuantityCanceled += qtyVal;
    } else {
      entry.activeRecords += 1;
      entry.orderQuantityActive += qtyVal;
    }

    const ref = extractContainerRef(rec, 'import-procurement');
    if (ref) {
      const isIso = classifyContainerRef(ref) === 'iso_standard';
      entry.containerRefsAll.add(ref);
      if (isIso) entry.isoRefsAll.add(ref);
      if (!isCanceled) {
        entry.containerRefsActive.add(ref);
        if (isIso) entry.isoRefsActive.add(ref);
      }
    }

    if (invVal !== null) {
      entry.invoicePopulatedAll += 1;
      entry.invoiceValueAll += invVal;
      if (invVal !== 0) entry.nonZeroInvoiceAll += 1;
      if (!isCanceled) {
        entry.invoiceValueActive += invVal;
        if (invVal !== 0) entry.nonZeroInvoiceActive += 1;
      }
    }
    if (dutyVal !== null) {
      totalDutyPopulatedCount += 1;
      entry.dutyPopulatedAll += 1;
      entry.dutyTotalAll += dutyVal;
      if (!isCanceled) {
        entry.dutyPopulatedActive += 1;
        entry.dutyTotalActive += dutyVal;
      }
    }
    entry.orderQuantityAll += qtyVal;

    byCurrency.set(cur, entry);
  }

  const warnings = [];
  const totalsByCurrency = Array.from(byCurrency.values())
    .map(
      ({
        containerRefsAll,
        containerRefsActive,
        isoRefsAll,
        isoRefsActive,
        invoiceValueAll,
        invoiceValueActive,
        invoicePopulatedAll,
        nonZeroInvoiceAll,
        nonZeroInvoiceActive,
        dutyTotalAll,
        dutyTotalActive,
        dutyPopulatedAll,
        dutyPopulatedActive,
        orderQuantityAll,
        orderQuantityActive,
        orderQuantityCanceled,
        ...rest
      }) => {
        const notes = [];
        if (nonZeroInvoiceAll === 0 && rest.totalRecords > 0) {
          notes.push(
            `All ${rest.totalRecords} ${rest.currency} records have Invoice Value = 0 or blank.`,
          );
          warnings.push(
            `All ${rest.totalRecords} ${rest.currency} records have Invoice Value = 0 or blank (monetary total not populated).`,
          );
        }
        if (dutyPopulatedAll === 0 && rest.totalRecords > 0) {
          notes.push(`DUTY is blank in all ${rest.totalRecords} ${rest.currency} records.`);
        }
        return {
          ...rest,
          distinctContainerCount: containerRefsAll.size,
          activeDistinctContainerCount: containerRefsActive.size,
          strictIsoContainerCount: isoRefsAll.size,
          activeStrictIsoContainerCount: isoRefsActive.size,
          totalInvoiceValue: roundTwo(invoiceValueAll),
          activeInvoiceValueExcludingCanceled: roundTwo(invoiceValueActive),
          invoiceValuePopulatedCount: invoicePopulatedAll,
          nonZeroInvoiceValueCountAll: nonZeroInvoiceAll,
          nonZeroInvoiceValueCountActive: nonZeroInvoiceActive,
          totalDuty: roundTwo(dutyTotalAll),
          activeDutyExcludingCanceled: roundTwo(dutyTotalActive),
          dutyPopulatedCountAll: dutyPopulatedAll,
          dutyPopulatedCountActive: dutyPopulatedActive,
          totalOrderQuantity: roundTwo(orderQuantityAll),
          activeOrderQuantityExcludingCanceled: roundTwo(orderQuantityActive),
          canceledOrderQuantity: roundTwo(orderQuantityCanceled),
          ...(notes.length > 0 ? { completenessNote: notes.join(' ') } : {}),
        };
      },
    )
    .sort((a, b) => b.totalRecords - a.totalRecords);

  if (records.length > 0 && totalDutyPopulatedCount === 0) {
    warnings.push(
      `DUTY is blank in all ${records.length} Import records (customs duty data is not populated).`,
    );
  }
  if (canceledRecordsCount > 0) {
    warnings.push(
      `${canceledRecordsCount} of ${records.length} records have Canceled = "Y" (${activeRecordsCount} active).`,
    );
  }

  return {
    supported: true,
    departmentId: 'import-procurement',
    dateRange: normalizedRange,
    dateFieldUsed,
    dateFilterStats,
    totalRecords: records.length,
    activeRecordsCount,
    canceledRecordsCount,
    totalOrderQuantity: roundTwo(totalOrderQuantity),
    activeOrderQuantityExcludingCanceled: roundTwo(activeOrderQuantity),
    canceledOrderQuantity: roundTwo(canceledOrderQuantity),
    dutyDataAvailable: totalDutyPopulatedCount > 0,
    totalsByCurrency,
    dataQualityWarnings: warnings,
    calculationAssumptions:
      'Invoice Value and DUTY are grouped strictly by Document Currency (never summed across different currencies). Both total values (including Canceled = "Y") and active values (excluding Canceled = "Y") are reported explicitly.',
  };
}

export async function getImportShipmentBreakdown({
  user,
  groupBy = 'category',
  sortBy = 'recordCount',
  includeCanceled = 'both',
  dateRange = 'all',
  startDate,
  endDate,
  dateField = '',
  limit = 15,
} = {}) {
  assertDepartmentReadAccess(user, 'import-procurement');
  const normalizedGroupBy = String(groupBy || 'category').trim().toLowerCase();
  const csvField = IMPORT_GROUP_FIELDS[normalizedGroupBy];
  if (!csvField) {
    throw createHttpError(
      400,
      'Invalid groupBy for Imports. Allowed: category, origin, port, shipping_line, canceled, currency, variety.',
    );
  }

  const normalizedIncludeCanceled = String(includeCanceled || 'both')
    .trim()
    .toLowerCase();
  if (!['both', 'exclude', 'only'].includes(normalizedIncludeCanceled)) {
    throw createHttpError(
      400,
      'Invalid includeCanceled for Imports. Allowed: both, exclude, only.',
    );
  }

  const safeLimit = clampLimit(limit, 15, 50);
  const dept = await Department.findOne({ id: 'import-procurement' }).lean();
  const {
    normalizedRange,
    dateFieldUsed,
    records,
    dateFilterStats,
  } = await fetchDepartmentRecordsWithDateFilter({
    departmentId: 'import-procurement',
    dateRange,
    startDate,
    endDate,
    dateField,
    select: 'data canonical.quantity recordDate',
    mappedDateColumn: dept?.csvMapping?.dateColumn || 'Posting Date',
  });

  const filteredRecords =
    normalizedIncludeCanceled === 'exclude'
      ? records.filter((r) => !isImportRowCanceled(r))
      : normalizedIncludeCanceled === 'only'
        ? records.filter((r) => isImportRowCanceled(r))
        : records;

  const groups = new Map();
  const originCaseGroups = new Map();
  const suspiciousOrigins = [];
  let blankGroupRecords = 0;

  for (const rec of filteredRecords) {
    const rawVal = rec.data?.[csvField];
    const isBlank =
      rawVal === undefined || rawVal === null || String(rawVal).trim() === '';
    if (isBlank) blankGroupRecords += 1;

    const key = readCleanString(rawVal);
    if (normalizedGroupBy === 'origin' && !isBlank) {
      const upper = key.toUpperCase();
      if (!originCaseGroups.has(upper)) originCaseGroups.set(upper, new Set());
      originCaseGroups.get(upper).add(key);
    }

    const isCanceled = isImportRowCanceled(rec);
    const entry = groups.get(key) || {
      group: key,
      recordCount: 0,
      activeRecordCount: 0,
      canceledRecordCount: 0,
      containerRefsAll: new Set(),
      containerRefsActive: new Set(),
      isoRefsAll: new Set(),
      isoRefsActive: new Set(),
      totalOrderQuantity: 0,
      activeOrderQuantity: 0,
      canceledOrderQuantity: 0,
      currencyMapAll: new Map(),
      currencyMapActive: new Map(),
      nonZeroInvoiceCount: 0,
    };

    entry.recordCount += 1;
    const qtyVal = resolveImportOrderQuantity(rec);
    entry.totalOrderQuantity += qtyVal;

    if (isCanceled) {
      entry.canceledRecordCount += 1;
      entry.canceledOrderQuantity += qtyVal;
    } else {
      entry.activeRecordCount += 1;
      entry.activeOrderQuantity += qtyVal;
    }

    const containerRef = extractContainerRef(rec, 'import-procurement');
    if (containerRef) {
      const isIso = classifyContainerRef(containerRef) === 'iso_standard';
      entry.containerRefsAll.add(containerRef);
      if (isIso) entry.isoRefsAll.add(containerRef);
      if (!isCanceled) {
        entry.containerRefsActive.add(containerRef);
        if (isIso) entry.isoRefsActive.add(containerRef);
      }
    }

    const invVal = readNumericField(rec, 'Invoice Value');
    if (invVal !== null) {
      if (invVal !== 0) entry.nonZeroInvoiceCount += 1;
      const cur = readCleanString(rec.data?.['Document Currency']);
      accumulateCurrencyAmount(entry.currencyMapAll, cur, invVal);
      if (!isCanceled) {
        accumulateCurrencyAmount(entry.currencyMapActive, cur, invVal);
      }
    }

    groups.set(key, entry);
  }

  const normalizedSort = String(sortBy || 'recordCount').trim().toLowerCase();
  const formatted = Array.from(groups.values()).map(
    ({
      containerRefsAll,
      containerRefsActive,
      isoRefsAll,
      isoRefsActive,
      totalOrderQuantity,
      activeOrderQuantity,
      canceledOrderQuantity,
      currencyMapAll,
      currencyMapActive,
      nonZeroInvoiceCount,
      ...rest
    }) => {
      const isSuspiciousOrigin =
        normalizedGroupBy === 'origin' &&
        SUSPICIOUS_NON_COUNTRY_ORIGINS.has(rest.group.toUpperCase());
      if (isSuspiciousOrigin) {
        suspiciousOrigins.push({ origin: rest.group, recordCount: rest.recordCount });
      }
      return {
        ...rest,
        distinctContainerCount: containerRefsAll.size,
        activeDistinctContainerCount: containerRefsActive.size,
        strictIsoContainerCount: isoRefsAll.size,
        activeStrictIsoContainerCount: isoRefsActive.size,
        totalOrderQuantity: roundTwo(totalOrderQuantity),
        activeOrderQuantityExcludingCanceled: roundTwo(activeOrderQuantity),
        canceledOrderQuantity: roundTwo(canceledOrderQuantity),
        nonZeroInvoiceValueCount: nonZeroInvoiceCount,
        invoiceValueByCurrency: formatCurrencyBreakdown(currencyMapAll),
        activeInvoiceValueByCurrencyExcludingCanceled:
          formatCurrencyBreakdown(currencyMapActive),
        ...(isSuspiciousOrigin
          ? { dataQualityFlag: 'suspicious_non_country_origin' }
          : {}),
      };
    },
  );

  formatted.sort((a, b) => {
    if (normalizedSort === 'activerecordcount') {
      return b.activeRecordCount - a.activeRecordCount;
    }
    if (normalizedSort === 'quantity') {
      return b.totalOrderQuantity - a.totalOrderQuantity;
    }
    if (normalizedSort === 'activequantity') {
      return (
        b.activeOrderQuantityExcludingCanceled - a.activeOrderQuantityExcludingCanceled
      );
    }
    if (normalizedSort === 'containers') {
      return b.distinctContainerCount - a.distinctContainerCount;
    }
    if (normalizedSort === 'activecontainers') {
      return b.activeDistinctContainerCount - a.activeDistinctContainerCount;
    }
    return b.recordCount - a.recordCount;
  });

  const dataQualityWarnings = [];
  if (suspiciousOrigins.length > 0) {
    dataQualityWarnings.push(
      `COUNTRY OF ORIGIN contains domestic/port-like values instead of foreign countries: ${suspiciousOrigins.map((s) => `"${s.origin}" (${s.recordCount} rows)`).join(', ')}.`,
    );
  }
  const caseVariants = Array.from(originCaseGroups.values()).filter((s) => s.size > 1);
  if (caseVariants.length > 0) {
    dataQualityWarnings.push(
      `COUNTRY OF ORIGIN contains casing variants: ${caseVariants.map((s) => Array.from(s).join(' / ')).join('; ')}.`,
    );
  }
  if (blankGroupRecords > 0) {
    dataQualityWarnings.push(
      `${blankGroupRecords} record(s) have a blank "${csvField}" value (grouped as "Unspecified").`,
    );
  }

  return {
    supported: true,
    departmentId: 'import-procurement',
    dateRange: normalizedRange,
    dateFieldUsed,
    dateFilterStats,
    includeCanceled: normalizedIncludeCanceled,
    groupBy: normalizedGroupBy,
    field: csvField,
    totalRecords: filteredRecords.length,
    totalDistinctGroups: formatted.length,
    truncated: formatted.length > safeLimit,
    breakdown: formatted.slice(0, safeLimit),
    ...(dataQualityWarnings.length > 0 ? { dataQualityWarnings } : {}),
    note: 'Order quantity reflects product units, not containers. Both total and active (excluding Canceled = "Y") counts/quantities/values are provided. Invoice Value totals within each group are separated by Document Currency.',
  };
}

export async function getImportDataQuality({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  dateField = '',
} = {}) {
  assertDepartmentReadAccess(user, 'import-procurement');
  const dept = await Department.findOne({ id: 'import-procurement' }).lean();
  const {
    normalizedRange,
    dateFieldUsed,
    records,
    dateFilterStats,
  } = await fetchDepartmentRecordsWithDateFilter({
    departmentId: 'import-procurement',
    dateRange,
    startDate,
    endDate,
    dateField,
    select: 'data recordDate canonical',
    mappedDateColumn: dept?.csvMapping?.dateColumn || 'Posting Date',
  });

  const audit = auditImportDataQuality(records);
  return {
    supported: true,
    departmentId: 'import-procurement',
    dateRange: normalizedRange,
    dateFieldUsed,
    dateFilterStats,
    ...audit,
  };
}

function computeInventoryValuation(records, basisOverride = null) {
  const basis = basisOverride || verifyInventoryValuationBasis(records);
  const currencyInfo = inferCurrencyFromRecords(records, 'inventory');

  let qtySum = 0;
  let qtyCount = 0;
  let verifiedTotalValue = 0;
  let recordsValued = 0;
  const batchSet = new Set();
  const serialSet = new Set();

  for (const rec of records) {
    const qty =
      typeof rec.canonical?.quantity === 'number' && Number.isFinite(rec.canonical.quantity)
        ? rec.canonical.quantity
        : readNumericField(rec, 'Quantity');
    if (qty !== null) {
      qtySum += qty;
      qtyCount += 1;
    }

    const lineVal = getVerifiedInventoryRecordValue(rec, basis);
    if (lineVal !== null) {
      verifiedTotalValue += lineVal;
      recordsValued += 1;
    }

    const batch = readCleanString(rec.data?.BatchNum ?? rec.canonical?.primaryId, '');
    if (batch) batchSet.add(batch);
    const serial = readCleanString(rec.data?.IntrSerial, '');
    if (serial) serialSet.add(serial);
  }

  return {
    totalQuantity: roundTwo(qtySum),
    qtyCount,
    distinctBatchCount: batchSet.size,
    distinctIntrSerialCount: serialSet.size,
    valuation: {
      valuationConfirmed: basis.confirmed,
      valuationBasis: basis.formula,
      currency: currencyInfo.currency,
      totalValue: basis.confirmed ? roundTwo(verifiedTotalValue) : null,
      recordsValued: basis.confirmed ? recordsValued : 0,
      description: basis.description,
    },
  };
}

export async function getInventorySummary({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
} = {}) {
  assertDepartmentReadAccess(user, 'inventory');
  const { dateRange: normalizedRange, dateWindow } = validateDateParams({
    dateRange,
    startDate,
    endDate,
  });
  const safeLimit = clampLimit(limit, 10, 25);

  const query = buildDepartmentQuery('inventory', dateWindow);
  const records = await DepartmentRecord.find(query).select('canonical data');

  let basis = verifyInventoryValuationBasis(records);
  if (!basis.confirmed && dateWindow) {
    const allInv = await DepartmentRecord.find({
      environment: APP_ENV,
      departmentId: 'inventory',
    })
      .limit(200)
      .select('canonical data');
    basis = verifyInventoryValuationBasis(allInv);
  }

  const valInfo = computeInventoryValuation(records, basis);
  const unitSummary = summarizeUnitsFromRecords(records);
  const categoryMap = new Map();
  const locationMap = new Map();

  for (const rec of records) {
    const qty = toFiniteNumber(rec.canonical?.quantity ?? readNumericField(rec, 'Quantity'));
    const lineVal = getVerifiedInventoryRecordValue(rec, basis);

    const category = readCleanString(rec.canonical?.category, 'Uncategorized');
    const catEntry = categoryMap.get(category) || {
      category,
      recordCount: 0,
      productQuantity: 0,
      totalValue: 0,
    };
    catEntry.recordCount += 1;
    catEntry.productQuantity += qty;
    if (lineVal !== null) catEntry.totalValue += lineVal;
    categoryMap.set(category, catEntry);

    const location = readCleanString(rec.canonical?.location);
    const locEntry = locationMap.get(location) || {
      location,
      recordCount: 0,
      productQuantity: 0,
      totalValue: 0,
    };
    locEntry.recordCount += 1;
    locEntry.productQuantity += qty;
    if (lineVal !== null) locEntry.totalValue += lineVal;
    locationMap.set(location, locEntry);
  }

  const formatBucket = (b) => ({
    ...b,
    productQuantity: roundTwo(b.productQuantity),
    ...(basis.confirmed ? { totalValue: roundTwo(b.totalValue) } : {}),
  });

  return {
    supported: true,
    departmentId: 'inventory',
    dateRange: normalizedRange,
    totalRecords: records.length,
    totalProductQuantity: valInfo.totalQuantity,
    averageQuantityPerRecord:
      valInfo.qtyCount > 0 ? roundTwo(valInfo.totalQuantity / valInfo.qtyCount) : 0,
    ...(unitSummary ? { unitSummary } : {}),
    distinctBatchCount: valInfo.distinctBatchCount,
    distinctIntrSerialCount: valInfo.distinctIntrSerialCount,
    valuation: valInfo.valuation,
    topCategories: Array.from(categoryMap.values())
      .map(formatBucket)
      .sort((a, b) => b.productQuantity - a.productQuantity)
      .slice(0, safeLimit),
    topLocations: Array.from(locationMap.values())
      .map(formatBucket)
      .sort((a, b) => b.productQuantity - a.productQuantity)
      .slice(0, safeLimit),
  };
}

export async function getInventoryBreakdown({
  user,
  groupBy = 'zone',
  sortBy = 'quantity',
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
} = {}) {
  assertDepartmentReadAccess(user, 'inventory');
  const normalizedGroupBy = String(groupBy || 'zone').trim().toLowerCase();
  const csvField = INVENTORY_GROUP_FIELDS[normalizedGroupBy];
  if (!csvField) {
    throw createHttpError(
      400,
      'Invalid groupBy for Inventory. Allowed: zone, warehouse, location, aging, country, grade, variety, category, item, supplier.',
    );
  }

  const { dateRange: normalizedRange, dateWindow } = validateDateParams({
    dateRange,
    startDate,
    endDate,
  });
  const safeLimit = clampLimit(limit, 10, 25);

  const query = buildDepartmentQuery('inventory', dateWindow);
  const records = await DepartmentRecord.find(query).select('data canonical');

  let basis = verifyInventoryValuationBasis(records);
  if (!basis.confirmed && dateWindow) {
    const allInv = await DepartmentRecord.find({
      environment: APP_ENV,
      departmentId: 'inventory',
    })
      .limit(200)
      .select('canonical data');
    basis = verifyInventoryValuationBasis(allInv);
  }
  const currencyInfo = inferCurrencyFromRecords(records, 'inventory');

  const groups = new Map();
  for (const rec of records) {
    const key = readCleanString(rec.data?.[csvField]);
    const qty = toFiniteNumber(rec.canonical?.quantity ?? readNumericField(rec, 'Quantity'));
    const lineVal = getVerifiedInventoryRecordValue(rec, basis);

    const entry = groups.get(key) || {
      group: key,
      recordCount: 0,
      totalProductQuantity: 0,
      totalValue: 0,
    };
    entry.recordCount += 1;
    entry.totalProductQuantity += qty;
    if (lineVal !== null) entry.totalValue += lineVal;
    groups.set(key, entry);
  }

  const normalizedSort = String(sortBy || 'quantity').trim().toLowerCase();
  const breakdown = Array.from(groups.values())
    .map((entry) => ({
      group: entry.group,
      recordCount: entry.recordCount,
      totalProductQuantity: roundTwo(entry.totalProductQuantity),
      ...(basis.confirmed ? { totalValue: roundTwo(entry.totalValue) } : {}),
    }))
    .sort((a, b) => {
      if ((normalizedSort === 'value' || normalizedSort === 'amount') && basis.confirmed) {
        return (b.totalValue || 0) - (a.totalValue || 0);
      }
      if (normalizedSort === 'recordcount') return b.recordCount - a.recordCount;
      return b.totalProductQuantity - a.totalProductQuantity;
    })
    .slice(0, safeLimit);

  return {
    supported: true,
    departmentId: 'inventory',
    dateRange: normalizedRange,
    groupBy: normalizedGroupBy,
    field: csvField,
    totalRecords: records.length,
    valuationConfirmed: basis.confirmed,
    currency: currencyInfo.currency,
    valuationDescription: basis.description,
    breakdown,
  };
}

/**
 * Shared aggregator for Sales groupings, including raw Row Total sums and quantities.
 */
async function aggregateSalesRecords({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
  sortBy = 'amount',
  keyFn,
  groupLabelKey = 'group',
}) {
  assertDepartmentReadAccess(user, 'sales');
  const { dateRange: normalizedRange, dateWindow } = validateDateParams({
    dateRange,
    startDate,
    endDate,
  });
  const safeLimit = clampLimit(limit, 10, 25);

  const query = buildDepartmentQuery('sales', dateWindow);
  const records = await DepartmentRecord.find(query).select(
    'data canonical recordDate',
  );

  const groups = new Map();
  const distinctDocsAll = new Set();
  let totalQuantityAll = 0;
  let totalRowTotalAll = 0;

  for (const rec of records) {
    const qty = toFiniteNumber(rec.canonical?.quantity ?? readNumericField(rec, 'Quantity'));
    const rowTotal = toFiniteNumber(
      rec.canonical?.amount ?? readNumericField(rec, 'Row Total'),
    );
    totalQuantityAll += qty;
    totalRowTotalAll += rowTotal;

    const docNo = readCleanString(rec.data?.['Document Number'], '');
    if (docNo) distinctDocsAll.add(docNo);

    const groupVal = keyFn(rec);
    const entry = groups.get(groupVal) || {
      [groupLabelKey]: groupVal,
      recordCount: 0,
      documentNumbers: new Set(),
      totalProductQuantity: 0,
      rawRowTotalSum: 0,
    };
    entry.recordCount += 1;
    if (docNo) entry.documentNumbers.add(docNo);
    entry.totalProductQuantity += qty;
    entry.rawRowTotalSum += rowTotal;
    groups.set(groupVal, entry);
  }

  const normalizedSort = String(sortBy || 'amount').trim().toLowerCase();
  const breakdown = Array.from(groups.values())
    .map(({ documentNumbers, totalProductQuantity, rawRowTotalSum, ...rest }) => ({
      ...rest,
      distinctDocumentCount: documentNumbers.size,
      totalProductQuantity: roundTwo(totalProductQuantity),
      rawRowTotalSum: roundTwo(rawRowTotalSum),
      averageRowTotalPerRecord:
        rest.recordCount > 0 ? roundTwo(rawRowTotalSum / rest.recordCount) : 0,
    }))
    .sort((a, b) => {
      if (normalizedSort === 'quantity') {
        return b.totalProductQuantity - a.totalProductQuantity;
      }
      if (normalizedSort === 'recordcount') {
        return b.recordCount - a.recordCount;
      }
      return b.rawRowTotalSum - a.rawRowTotalSum;
    })
    .slice(0, safeLimit);

  const currencyInfo = inferCurrencyFromRecords(records, 'sales');
  const unitSummary = summarizeUnitsFromRecords(records);

  return {
    normalizedRange,
    currency: currencyInfo.currency,
    ...(unitSummary ? { unitSummary } : {}),
    totalRecords: records.length,
    distinctDocumentCount: distinctDocsAll.size,
    totalProductQuantity: roundTwo(totalQuantityAll),
    rawRowTotalSum: roundTwo(totalRowTotalAll),
    breakdown,
  };
}

export async function getSalesRecordCounts({
  user,
  dateRange = 'all',
  startDate,
  endDate,
} = {}) {
  return getSalesSummary({ user, dateRange, startDate, endDate });
}

export async function getSalesSummary({
  user,
  dateRange = 'all',
  startDate,
  endDate,
} = {}) {
  assertDepartmentReadAccess(user, 'sales');
  const { dateRange: normalizedRange, dateWindow } = validateDateParams({
    dateRange,
    startDate,
    endDate,
  });

  const query = buildDepartmentQuery('sales', dateWindow);
  const [records, latestUpload] = await Promise.all([
    DepartmentRecord.find(query).select({
      'data.Document Number': 1,
      'data.Row Total': 1,
      'data.Quantity': 1,
      'data.BOXTYPE': 1,
      'data.Group Name': 1,
      'data.Zone': 1,
      'canonical.quantity': 1,
      'canonical.amount': 1,
      recordDate: 1,
    }),
    getLatestUploadInfo('sales'),
  ]);

  const distinctDocs = new Set();
  let totalProductQuantity = 0;
  let rawRowTotalSum = 0;
  let minRowTotal = null;
  let maxRowTotal = null;
  let recordsWithDate = 0;
  let earliestDate = null;
  let latestDate = null;

  for (const rec of records) {
    const docNo = readCleanString(rec.data?.['Document Number'], '');
    if (docNo) distinctDocs.add(docNo);

    const qty = toFiniteNumber(rec.canonical?.quantity ?? readNumericField(rec, 'Quantity'));
    totalProductQuantity += qty;

    const amt = rec.canonical?.amount ?? readNumericField(rec, 'Row Total');
    if (amt !== null) {
      rawRowTotalSum += amt;
      if (minRowTotal === null || amt < minRowTotal) minRowTotal = amt;
      if (maxRowTotal === null || amt > maxRowTotal) maxRowTotal = amt;
    }

    if (rec.recordDate) {
      recordsWithDate += 1;
      const d = new Date(rec.recordDate);
      if (!earliestDate || d < earliestDate) earliestDate = d;
      if (!latestDate || d > latestDate) latestDate = d;
    }
  }

  const currencyInfo = inferCurrencyFromRecords(records, 'sales');
  const unitSummary = summarizeUnitsFromRecords(records);

  return {
    supported: true,
    hasData: records.length > 0,
    departmentId: 'sales',
    dateRange: normalizedRange,
    currency: currencyInfo.currency,
    totalRecords: records.length,
    recordsWithDate,
    distinctDocumentCount: distinctDocs.size,
    totalProductQuantity: roundTwo(totalProductQuantity),
    averageQuantityPerLine:
      records.length > 0 ? roundTwo(totalProductQuantity / records.length) : 0,
    ...(unitSummary ? { unitSummary } : {}),
    rawRowTotalSum: roundTwo(rawRowTotalSum),
    averageRowTotalPerLine:
      records.length > 0 ? roundTwo(rawRowTotalSum / records.length) : 0,
    averageOrderValuePerDocument:
      distinctDocs.size > 0 ? roundTwo(rawRowTotalSum / distinctDocs.size) : 0,
    minRowTotal: minRowTotal !== null ? roundTwo(minRowTotal) : null,
    maxRowTotal: maxRowTotal !== null ? roundTwo(maxRowTotal) : null,
    earliestPostingDate: earliestDate ? earliestDate.toISOString().slice(0, 10) : null,
    latestPostingDate: latestDate ? latestDate.toISOString().slice(0, 10) : null,
    latestUpload,
  };
}

export async function getSalesByZone({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
  sortBy = 'amount',
} = {}) {
  const agg = await aggregateSalesRecords({
    user,
    dateRange,
    startDate,
    endDate,
    limit,
    sortBy,
    groupLabelKey: 'zone',
    keyFn: (rec) => readCleanString(rec.data?.Zone),
  });

  return {
    supported: true,
    departmentId: 'sales',
    dateRange: agg.normalizedRange,
    currency: agg.currency,
    totalRecords: agg.totalRecords,
    distinctDocumentCount: agg.distinctDocumentCount,
    totalProductQuantity: agg.totalProductQuantity,
    ...(agg.unitSummary ? { unitSummary: agg.unitSummary } : {}),
    rawRowTotalSum: agg.rawRowTotalSum,
    zones: agg.breakdown,
  };
}

export async function getSalesByCustomerType({
  user,
  groupBy = 'segment',
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
  sortBy = 'amount',
} = {}) {
  const normalizedGroupBy = String(groupBy || 'segment').trim().toLowerCase();
  const csvField = SALES_CUSTOMER_TYPE_FIELDS[normalizedGroupBy];
  if (!csvField) {
    throw createHttpError(
      400,
      'Invalid groupBy for Sales customer type. Allowed: segment, customer_group, bp_type.',
    );
  }

  const agg = await aggregateSalesRecords({
    user,
    dateRange,
    startDate,
    endDate,
    limit,
    sortBy,
    groupLabelKey: 'customerType',
    keyFn: (rec) => readCleanString(rec.data?.[csvField]),
  });

  return {
    supported: true,
    departmentId: 'sales',
    dateRange: agg.normalizedRange,
    currency: agg.currency,
    groupBy: normalizedGroupBy,
    field: csvField,
    totalRecords: agg.totalRecords,
    distinctDocumentCount: agg.distinctDocumentCount,
    totalProductQuantity: agg.totalProductQuantity,
    ...(agg.unitSummary ? { unitSummary: agg.unitSummary } : {}),
    rawRowTotalSum: agg.rawRowTotalSum,
    customerTypes: agg.breakdown,
  };
}

export async function getSalesByCategory({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
  sortBy = 'amount',
} = {}) {
  return getSalesTopProducts({
    user,
    groupBy: 'category',
    dateRange,
    startDate,
    endDate,
    limit,
    sortBy,
  });
}

export async function getSalesTopProducts({
  user,
  groupBy = 'category',
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
  sortBy = 'amount',
} = {}) {
  const normalizedGroupBy = String(groupBy || 'category').trim().toLowerCase();
  const csvField = SALES_PRODUCT_GROUP_FIELDS[normalizedGroupBy];
  if (!csvField) {
    throw createHttpError(
      400,
      'Invalid groupBy for Sales products. Allowed: category, variety, item.',
    );
  }

  const agg = await aggregateSalesRecords({
    user,
    dateRange,
    startDate,
    endDate,
    limit,
    sortBy,
    groupLabelKey: 'product',
    keyFn: (rec) =>
      readCleanString(
        normalizedGroupBy === 'category'
          ? rec.canonical?.category ?? rec.data?.[csvField]
          : rec.data?.[csvField],
        'Uncategorized',
      ),
  });

  return {
    supported: true,
    departmentId: 'sales',
    dateRange: agg.normalizedRange,
    currency: agg.currency,
    groupBy: normalizedGroupBy,
    field: csvField,
    totalRecords: agg.totalRecords,
    distinctDocumentCount: agg.distinctDocumentCount,
    totalProductQuantity: agg.totalProductQuantity,
    ...(agg.unitSummary ? { unitSummary: agg.unitSummary } : {}),
    rawRowTotalSum: agg.rawRowTotalSum,
    products: agg.breakdown,
  };
}

export async function getSalesEmployeeSummary({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
  sortBy = 'amount',
} = {}) {
  assertDepartmentReadAccess(user, 'sales');
  const { dateRange: normalizedRange, dateWindow } = validateDateParams({
    dateRange,
    startDate,
    endDate,
  });
  const safeLimit = clampLimit(limit, 10, 25);

  const query = buildDepartmentQuery('sales', dateWindow);
  const records = await DepartmentRecord.find(query).select({
    'data.Sales Employee': 1,
    'data.Sales_Employee_Name': 1,
    'data.Sales_Employee_Name_11': 1,
    'data.Document Number': 1,
    'data.Row Total': 1,
    'data.Quantity': 1,
    'data.BOXTYPE': 1,
    'canonical.quantity': 1,
    'canonical.amount': 1,
  });

  const hasEmployee11Col = records.some(
    (rec) => rec.data && Object.prototype.hasOwnProperty.call(rec.data, 'Sales_Employee_Name_11'),
  );
  const employeeMap = new Map();
  for (const rec of records) {
    const code = readCleanString(rec.data?.['Sales Employee'], 'Unspecified');
    const branchOrLocation = readCleanString(rec.data?.Sales_Employee_Name, '');
    // Sales_Employee_Name stores the branch/city; Sales_Employee_Name_11 stores the salesperson name.
    const rawEmpName = hasEmployee11Col
      ? rec.data?.Sales_Employee_Name_11
      : rec.data?.Sales_Employee_Name;
    const name = readCleanString(rawEmpName, hasEmployee11Col ? 'Unassigned' : code);
    const key = `${code}::${name}`;
    const entry = employeeMap.get(key) || {
      salesEmployeeCode: code,
      salesEmployeeName: name,
      ...(branchOrLocation && branchOrLocation !== name ? { branchOrLocation } : {}),
      recordCount: 0,
      documentNumbers: new Set(),
      totalProductQuantity: 0,
      rawRowTotalSum: 0,
    };
    entry.recordCount += 1;
    const docNo = readCleanString(rec.data?.['Document Number'], '');
    if (docNo) entry.documentNumbers.add(docNo);
    entry.totalProductQuantity += toFiniteNumber(
      rec.canonical?.quantity ?? readNumericField(rec, 'Quantity'),
    );
    entry.rawRowTotalSum += toFiniteNumber(
      rec.canonical?.amount ?? readNumericField(rec, 'Row Total'),
    );
    employeeMap.set(key, entry);
  }

  const currencyInfo = inferCurrencyFromRecords(records, 'sales');
  const unitSummary = summarizeUnitsFromRecords(records);
  const normalizedSort = String(sortBy || 'amount').trim().toLowerCase();
  const employees = Array.from(employeeMap.values())
    .map(({ documentNumbers, totalProductQuantity, rawRowTotalSum, ...rest }) => ({
      ...rest,
      distinctDocumentCount: documentNumbers.size,
      totalProductQuantity: roundTwo(totalProductQuantity),
      rawRowTotalSum: roundTwo(rawRowTotalSum),
    }))
    .sort((a, b) => {
      if (normalizedSort === 'quantity') return b.totalProductQuantity - a.totalProductQuantity;
      if (normalizedSort === 'recordcount') return b.recordCount - a.recordCount;
      return b.rawRowTotalSum - a.rawRowTotalSum;
    })
    .slice(0, safeLimit);

  return {
    supported: true,
    departmentId: 'sales',
    dateRange: normalizedRange,
    currency: currencyInfo.currency,
    employeeNameField: hasEmployee11Col ? 'Sales_Employee_Name_11' : 'Sales_Employee_Name',
    ...(unitSummary ? { unitSummary } : {}),
    totalRecords: records.length,
    distinctEmployeeCount: employeeMap.size,
    employees,
  };
}

export async function getTopCustomersBySales({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
  sortBy = 'amount',
} = {}) {
  assertDepartmentReadAccess(user, 'sales');
  const { dateRange: normalizedRange, dateWindow } = validateDateParams({
    dateRange,
    startDate,
    endDate,
  });
  const safeLimit = clampLimit(limit, 10, 25);

  const query = buildDepartmentQuery('sales', dateWindow);
  const records = await DepartmentRecord.find(query).select({
    'data.Customer/Vendor Code': 1,
    'data.Customer/Vendor Name': 1,
    'data.BP Name': 1,
    'data.Zone': 1,
    'data.GROUPNAME': 1,
    'data.Group Name': 1,
    'data.Document Number': 1,
    'data.Row Total': 1,
    'data.Quantity': 1,
    'canonical.quantity': 1,
    'canonical.amount': 1,
  });

  const customerMap = new Map();
  let totalRowTotalAll = 0;
  for (const rec of records) {
    const code = readCleanString(rec.data?.['Customer/Vendor Code'], 'Unspecified');
    const preferredRawName =
      readCleanString(rec.data?.['BP Name'], '') ||
      readCleanString(rec.data?.['Customer/Vendor Name'], '') ||
      code;
    const name = sanitizeCustomerDisplayName(preferredRawName, code);
    const key = `${code}::${name}`;
    const qty = toFiniteNumber(rec.canonical?.quantity ?? readNumericField(rec, 'Quantity'));
    const rowTotal = toFiniteNumber(
      rec.canonical?.amount ?? readNumericField(rec, 'Row Total'),
    );
    totalRowTotalAll += rowTotal;

    const entry = customerMap.get(key) || {
      customerCode: code,
      customerName: name,
      zone: readCleanString(rec.data?.Zone),
      segment: readCleanString(rec.data?.GROUPNAME),
      recordCount: 0,
      documentNumbers: new Set(),
      totalProductQuantity: 0,
      rawRowTotalSum: 0,
    };
    entry.recordCount += 1;
    const docNo = readCleanString(rec.data?.['Document Number'], '');
    if (docNo) entry.documentNumbers.add(docNo);
    entry.totalProductQuantity += qty;
    entry.rawRowTotalSum += rowTotal;
    customerMap.set(key, entry);
  }

  const currencyInfo = inferCurrencyFromRecords(records, 'sales');
  const normalizedSort = String(sortBy || 'amount').trim().toLowerCase();
  const customers = Array.from(customerMap.values())
    .map(({ documentNumbers, totalProductQuantity, rawRowTotalSum, ...rest }) => ({
      ...rest,
      distinctDocumentCount: documentNumbers.size,
      totalProductQuantity: roundTwo(totalProductQuantity),
      rawRowTotalSum: roundTwo(rawRowTotalSum),
    }))
    .sort((a, b) => {
      if (normalizedSort === 'quantity') return b.totalProductQuantity - a.totalProductQuantity;
      if (normalizedSort === 'recordcount') return b.recordCount - a.recordCount;
      return b.rawRowTotalSum - a.rawRowTotalSum;
    })
    .slice(0, safeLimit);

  return {
    supported: true,
    departmentId: 'sales',
    dateRange: normalizedRange,
    currency: currencyInfo.currency,
    totalRecords: records.length,
    distinctCustomerCount: customerMap.size,
    rawRowTotalSum: roundTwo(totalRowTotalAll),
    customers,
  };
}

export async function getLogisticsSummary({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
} = {}) {
  return getDepartmentSummary({
    user,
    departmentId: 'logistics',
    dateRange,
    startDate,
    endDate,
    limit,
  });
}

export async function getFinanceSummary({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
} = {}) {
  return getDepartmentSummary({
    user,
    departmentId: 'finance',
    dateRange,
    startDate,
    endDate,
    limit,
  });
}

export async function getHrWorkforceSummary({
  user,
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
} = {}) {
  return getDepartmentSummary({
    user,
    departmentId: 'hr-workforce',
    dateRange,
    startDate,
    endDate,
    limit,
  });
}

function recordMatchesSearch(rec, normalizedQuery, tokens, fieldName) {
  const data = rec?.data || {};
  if (fieldName) {
    const rawVal = String(data[fieldName] ?? '');
    const safeVal = isCustomerOrNameField(fieldName)
      ? sanitizeCustomerDisplayName(rawVal, rawVal)
      : rawVal;
    return safeVal.toLowerCase().includes(normalizedQuery);
  }

  const searchableParts = [];
  for (const [k, v] of Object.entries(data)) {
    if (isRestrictedPersonalField(k)) continue;
    if (v === null || v === undefined || v === '') continue;
    const rawStr = String(v);
    const safeStr = isCustomerOrNameField(k)
      ? sanitizeCustomerDisplayName(rawStr, rawStr)
      : rawStr;
    const str = safeStr.toLowerCase();
    if (str.includes(normalizedQuery)) {
      return true;
    }
    searchableParts.push(str);
  }

  if (tokens.length > 1 && searchableParts.length > 0) {
    const combined = searchableParts.join(' ');
    return tokens.every((tok) => combined.includes(tok));
  }
  return false;
}

/**
 * Dynamically search and aggregate records matching any product, category,
 * location, origin, customer, or keyword across one or all permitted departments.
 */
export async function searchDepartmentData({
  user,
  query: searchQuery,
  departmentId = '',
  field = '',
  dateRange = 'all',
  startDate,
  endDate,
  limit = 10,
} = {}) {
  assertAuthenticatedUser(user);
  const cleanQuery = String(searchQuery || '').trim();
  if (!cleanQuery) {
    throw createHttpError(400, 'Search query is required.');
  }

  const cleanField = String(field || '').trim();
  if (cleanField && isRestrictedPersonalField(cleanField)) {
    throw createHttpError(
      403,
      `Field "${cleanField}" contains restricted personal information and cannot be searched.`,
    );
  }

  const cleanDeptId = departmentId ? normalizeDepartmentId(departmentId) : '';
  if (cleanDeptId) {
    assertDepartmentReadAccess(user, cleanDeptId);
  }

  const { dateRange: normalizedRange, dateWindow } = validateDateParams({
    dateRange,
    startDate,
    endDate,
  });
  const safeLimit = clampLimit(limit, 10, 25);

  const allDepartments = await Department.find().sort({ code: 1 }).lean();
  const targetDepts = cleanDeptId
    ? allDepartments.filter((d) => d.id === cleanDeptId)
    : allDepartments.filter((d) => userHasDepartmentAccess(user, d.id, 'read'));

  if (cleanDeptId && targetDepts.length === 0) {
    throw createHttpError(404, `Department "${cleanDeptId}" was not found.`);
  }

  const normalizedQuery = cleanQuery.toLowerCase();
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);

  const departmentMatches = [];

  for (const dept of targetDepts) {
    const dbQuery = buildDepartmentQuery(dept.id, dateWindow);
    let records = await DepartmentRecord.find(dbQuery).select('canonical data recordDate');
    let kbFallback = null;
    if (records.length === 0) {
      const totalAllDates = dateWindow
        ? await DepartmentRecord.countDocuments({ environment: APP_ENV, departmentId: dept.id })
        : 0;
      if (totalAllDates === 0) {
        kbFallback = await loadDepartmentKbCsvFallback({
          user,
          departmentId: dept.id,
          dateWindow,
        });
        if (kbFallback) {
          records = kbFallback.records;
        }
      }
    }
    const matched = records.filter((rec) =>
      recordMatchesSearch(rec, normalizedQuery, tokens, cleanField),
    );

    if (matched.length === 0) continue;

    let totalQuantity = 0;
    let quantityCount = 0;
    const itemMap = new Map();
    const locationMap = new Map();
    const currencyMap = new Map();
    let rawAmountSum = 0;
    let amountCount = 0;
    let hasExplicitCurrency = false;

    let invBasis = null;
    if (dept.id === 'inventory') {
      invBasis = verifyInventoryValuationBasis(records);
    }

    for (const rec of matched) {
      const c = rec.canonical || {};
      const qty =
        typeof c.quantity === 'number' && Number.isFinite(c.quantity)
          ? c.quantity
          : readNumericField(rec, 'Quantity') ?? readNumericField(rec, 'order qty');

      if (qty !== null) {
        totalQuantity += qty;
        quantityCount += 1;
      }

      const rawItemLabel = readCleanString(
        rec.data?.['Item/Service Description'] ??
          rec.data?.['Item Description'] ??
          rec.data?.VARIETY ??
          rec.data?.Variety ??
          rec.data?.['Vehicle Type'] ??
          rec.data?.['Trailer Type'] ??
          c.category,
        'Unspecified',
      );
      const itemLabel = sanitizeCustomerDisplayName(rawItemLabel, rawItemLabel);
      const itemEntry = itemMap.get(itemLabel) || {
        item: itemLabel,
        recordCount: 0,
        quantity: 0,
        amount: 0,
      };
      itemEntry.recordCount += 1;
      if (qty !== null) itemEntry.quantity += qty;

      const rawLocLabel = readCleanString(c.location ?? rec.data?.Zone, 'Unspecified');
      const locLabel = sanitizeCustomerDisplayName(rawLocLabel, rawLocLabel);
      const locEntry = locationMap.get(locLabel) || {
        location: locLabel,
        recordCount: 0,
        quantity: 0,
        amount: 0,
      };
      locEntry.recordCount += 1;
      if (qty !== null) locEntry.quantity += qty;

      if (dept.id === 'inventory') {
        const lineVal = getVerifiedInventoryRecordValue(rec, invBasis);
        if (lineVal !== null) {
          itemEntry.amount += lineVal;
          locEntry.amount += lineVal;
        }
      } else if (typeof c.amount === 'number' && Number.isFinite(c.amount)) {
        rawAmountSum += c.amount;
        amountCount += 1;
        itemEntry.amount += c.amount;
        locEntry.amount += c.amount;
        const cur = detectCurrencyFromRecord(rec);
        if (cur) hasExplicitCurrency = true;
        accumulateCurrencyAmount(currencyMap, cur, c.amount);
      }

      itemMap.set(itemLabel, itemEntry);
      locationMap.set(locLabel, locEntry);
    }

    const unitSummary = summarizeUnitsFromRecords(matched);
    const deptResult = {
      departmentId: dept.id,
      departmentName: dept.name,
      ...(kbFallback ? { sourceType: 'knowledge_csv' } : {}),
      matchedRecords: matched.length,
      totalQuantity: quantityCount > 0 ? roundTwo(totalQuantity) : null,
      ...(unitSummary ? { unitSummary } : {}),
    };
    const distinctCol = kbFallback?.roles?.distinctCol || (dept.id === 'logistics' ? 'DMR' : '');
    if (distinctCol) {
      const distinctVals = new Set();
      for (const r of matched) {
        const v = readCleanString(r.data?.[distinctCol], '');
        if (v) distinctVals.add(v);
      }
      if (distinctVals.size > 0) {
        deptResult.distinctEntityField = distinctCol;
        deptResult.distinctEntityCount = distinctVals.size;
        if (distinctCol.toUpperCase() === 'DMR') {
          deptResult.distinctDmrCount = distinctVals.size;
        }
      }
    }

    if (dept.id === 'inventory') {
      const valInfo = computeInventoryValuation(matched, invBasis);
      deptResult.distinctBatchCount = valInfo.distinctBatchCount;
      deptResult.valuation = valInfo.valuation;
    } else if (dept.id === 'sales') {
      const docNos = new Set();
      for (const r of matched) {
        const d = readCleanString(r.data?.['Document Number'], '');
        if (d) docNos.add(d);
      }
      const curInfo = inferCurrencyFromRecords(matched, 'sales');
      deptResult.distinctDocumentCount = docNos.size;
      deptResult.currency = curInfo.currency;
      deptResult.totalAmount = roundTwo(rawAmountSum);
    } else if (dept.id === 'import-procurement') {
      const refAudit = analyzeContainerRefs(matched, 'import-procurement');
      let activeOrderQty = 0;
      let canceledOrderQty = 0;
      const activeCurrencyMap = new Map();
      for (const r of matched) {
        const q = resolveImportOrderQuantity(r);
        const isCanceled = isImportRowCanceled(r);
        if (isCanceled) {
          canceledOrderQty += q;
        } else {
          activeOrderQty += q;
          if (typeof r.canonical?.amount === 'number' && Number.isFinite(r.canonical.amount)) {
            accumulateCurrencyAmount(
              activeCurrencyMap,
              detectCurrencyFromRecord(r),
              r.canonical.amount,
            );
          }
        }
      }
      deptResult.activeMatchedRecords = refAudit.activeRecordsCount;
      deptResult.canceledMatchedRecords = refAudit.canceledRecordsCount;
      deptResult.activeTotalQuantityExcludingCanceled = roundTwo(activeOrderQty);
      deptResult.canceledQuantity = roundTwo(canceledOrderQty);
      deptResult.distinctContainerCount = refAudit.all.distinctRefCount;
      deptResult.activeDistinctContainerCount =
        refAudit.activeExcludingCanceled.distinctRefCount;
      deptResult.strictIsoContainerCount = refAudit.all.isoStandardRefCount;
      deptResult.activeStrictIsoContainerCount =
        refAudit.activeExcludingCanceled.isoStandardRefCount;
      if (currencyMap.size > 0) {
        deptResult.totalsByCurrency = formatCurrencyBreakdown(currencyMap);
        deptResult.activeTotalsByCurrencyExcludingCanceled =
          formatCurrencyBreakdown(activeCurrencyMap);
      }
    } else if (amountCount > 0) {
      if (hasExplicitCurrency && currencyMap.size > 1) {
        deptResult.totalsByCurrency = formatCurrencyBreakdown(currencyMap);
      } else {
        const curInfo = inferCurrencyFromRecords(matched, dept.id);
        deptResult.currency = curInfo.currency;
        deptResult.totalAmount = roundTwo(rawAmountSum);
      }
    }

    deptResult.topItems = Array.from(itemMap.values())
      .map((entry) => ({
        item: entry.item,
        recordCount: entry.recordCount,
        quantity: roundTwo(entry.quantity),
        ...(dept.id !== 'import-procurement' &&
        (dept.id !== 'inventory' || invBasis?.confirmed)
          ? { value: roundTwo(entry.amount) }
          : {}),
      }))
      .sort((a, b) => b.quantity - a.quantity || b.recordCount - a.recordCount)
      .slice(0, safeLimit);

    deptResult.topLocations = Array.from(locationMap.values())
      .map((entry) => ({
        location: entry.location,
        recordCount: entry.recordCount,
        quantity: roundTwo(entry.quantity),
        ...(dept.id !== 'import-procurement' &&
        (dept.id !== 'inventory' || invBasis?.confirmed)
          ? { value: roundTwo(entry.amount) }
          : {}),
      }))
      .sort((a, b) => b.quantity - a.quantity || b.recordCount - a.recordCount)
      .slice(0, safeLimit);

    departmentMatches.push(deptResult);
  }

  return {
    supported: true,
    query: cleanQuery,
    dateRange: normalizedRange,
    matchedDepartmentCount: departmentMatches.length,
    totalMatchedRecords: departmentMatches.reduce((s, d) => s + d.matchedRecords, 0),
    departments: departmentMatches,
  };
}
