import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { STORAGE_BASE_DIR } from '../config/env.js';

export function parseCsvBuffer(buffer) {
  const text = buffer.toString('utf8');
  if (!text.trim()) {
    throw new Error('The uploaded CSV file is empty.');
  }

  let rawRows;
  try {
    rawRows = parse(text, {
      bom: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    });
  } catch (err) {
    throw new Error(`Invalid CSV format: ${err.message}`);
  }

  if (!Array.isArray(rawRows) || rawRows.length < 2) {
    throw new Error(
      'CSV must include a header row and at least one data row.',
    );
  }

  const headerRow = rawRows[0].map((h, idx) => {
    const clean = String(h || '').trim();
    return clean || `Column_${idx + 1}`;
  });

  // Ensure unique header names while preserving order
  const seen = new Map();
  const headers = headerRow.map((h) => {
    const count = seen.get(h) || 0;
    seen.set(h, count + 1);
    return count === 0 ? h : `${h}_${count + 1}`;
  });

  const rows = [];
  for (let i = 1; i < rawRows.length; i += 1) {
    const cells = rawRows[i];
    const hasAnyValue = cells.some((c) => String(c || '').trim() !== '');
    if (!hasAnyValue) continue;

    const record = {};
    for (let c = 0; c < headers.length; c += 1) {
      record[headers[c]] = cells[c] !== undefined ? String(cells[c]).trim() : '';
    }
    rows.push({ rowNumber: i + 1, raw: record, columnCount: cells.length });
  }

  if (rows.length === 0) {
    throw new Error('CSV contains headers but no non-empty data rows.');
  }

  return { headers, rows };
}

export function suggestMapping(headers, savedMapping = {}) {
  const headerSet = new Set(headers);
  const pickSavedOrMatch = (savedVal, patterns) => {
    if (savedVal && headerSet.has(savedVal)) return savedVal;
    for (const pattern of patterns) {
      const match = headers.find((h) => pattern.test(h.toLowerCase()));
      if (match) return match;
    }
    return '';
  };

  const validDuplicateCols = Array.isArray(savedMapping.duplicateKeyColumns)
    ? savedMapping.duplicateKeyColumns.filter((c) => headerSet.has(c))
    : [];

  return {
    dateColumn: pickSavedOrMatch(savedMapping.dateColumn, [
      /^posting[_\s-]?date$/,
      /^date$/,
      /^doc(?:ument)?[_\s-]?date$/,
      /posting.*date/,
      /date/,
      /period/,
      /timestamp/,
      /month/,
    ]),
    primaryKeyColumn: pickSavedOrMatch(savedMapping.primaryKeyColumn, [
      /^batch/,
      /^document[\s_-]*(number|no)$/,
      /invoice[\s_-]*(no|num|number)/,
      /order[\s_-]*(no|num|number)/,
      /\blot\b/,
      /customer.*ref/,
      /\bref\b/,
      /sku/,
      /\bid$/,
      /\bcode\b/,
      /name/,
    ]),
    categoryColumn: pickSavedOrMatch(savedMapping.categoryColumn, [
      /category/,
      /commodity/,
      /product/,
      /item/,
      /variety/,
      /fruit/,
      /type/,
    ]),
    statusColumn: pickSavedOrMatch(savedMapping.statusColumn, [
      /status/,
      /state/,
      /condition/,
      /stage/,
    ]),
    locationColumn: pickSavedOrMatch(savedMapping.locationColumn, [
      /location/,
      /chamber/,
      /warehouse/,
      /hub/,
      /port/,
      /origin/,
      /region/,
      /city/,
      /branch/,
      /zone/,
    ]),
    quantityColumn: pickSavedOrMatch(savedMapping.quantityColumn, [
      /qty/,
      /quantity/,
      /volume/,
      /weight/,
      /tonnage/,
      /units/,
      /boxes/,
      /pallets/,
      /stock/,
    ]),
    amountColumn: pickSavedOrMatch(savedMapping.amountColumn, [
      /amount/,
      /revenue/,
      /total/,
      /value/,
      /sales/,
      /price/,
      /cost/,
    ]),
    secondaryMetricColumn: pickSavedOrMatch(savedMapping.secondaryMetricColumn, [
      /temp/,
      /margin/,
      /utilization/,
      /rate/,
      /hours/,
    ]),
    secondaryMetricLabel:
      savedMapping.secondaryMetricLabel || 'Secondary Metric',
    duplicateKeyColumns: validDuplicateCols,
  };
}

export function parseFlexibleNumber(val) {
  if (val === null || val === undefined) return null;
  const str = String(val).trim();
  if (!str) return null;
  // Strip common currency symbols, commas, percent signs, whitespace
  const cleaned = str.replace(/[₹$€£,\s%]/g, '');
  if (!/^[-+]?\d+(\.\d+)?$/.test(cleaned)) {
    return NaN;
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

function buildValidatedUtcDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return 'invalid';
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(d.getTime()) ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return 'invalid';
  }
  return d;
}

export function parseFlexibleDate(val) {
  if (!val) return null;
  const str = String(val).trim();
  if (!str) return null;

  // Compact YYYYMMDD (e.g. 20261205 used in SAP/Sales exports)
  const ymdCompact = str.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (ymdCompact) {
    return buildValidatedUtcDate(
      Number(ymdCompact[1]),
      Number(ymdCompact[2]),
      Number(ymdCompact[3]),
    );
  }

  // Strict YYYY-MM-DD or YYYY/MM/DD (with optional ISO/space time suffix)
  const ymd = str.match(
    /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/,
  );
  if (ymd) {
    const validated = buildValidatedUtcDate(
      Number(ymd[1]),
      Number(ymd[2]),
      Number(ymd[3]),
    );
    if (validated === 'invalid') return 'invalid';
    if (!ymd[4]) return validated;
    const parsed = new Date(str);
    return Number.isNaN(parsed.getTime()) ? validated : parsed;
  }

  // DD/MM/YYYY, DD-MM-YYYY, or DD.MM.YYYY
  const dmy = str.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) {
    return buildValidatedUtcDate(
      Number(dmy[3]),
      Number(dmy[2]),
      Number(dmy[1]),
    );
  }

  // Named month strings only (avoid JS Date.parse accepting bare numbers like "1010")
  if (/[a-zA-Z]{3}/.test(str) && /\d/.test(str)) {
    const fallback = new Date(str);
    return Number.isNaN(fallback.getTime()) ? 'invalid' : fallback;
  }

  return 'invalid';
}

export function isSuspiciousOperationalDate(
  date,
  { minYear = 2015, maxYear = new Date().getUTCFullYear() + 2 } = {},
) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
  const year = date.getUTCFullYear();
  return year < minYear || year > maxYear;
}

const MAPPING_ROLE_KEYS = [
  'dateColumn',
  'primaryKeyColumn',
  'categoryColumn',
  'statusColumn',
  'locationColumn',
  'quantityColumn',
  'amountColumn',
  'secondaryMetricColumn',
];

export function validateCsvMappingAgainstHeaders({
  headers = [],
  mapping = {},
  savedMapping = {},
  previousHeaders = [],
} = {}) {
  const headerSet = new Set(headers);
  const invalidMappedColumns = [];

  for (const roleKey of MAPPING_ROLE_KEYS) {
    const col = String(mapping?.[roleKey] || '').trim();
    if (col && !headerSet.has(col)) {
      invalidMappedColumns.push({ field: roleKey, column: col });
    }
  }

  const dupCols = Array.isArray(mapping?.duplicateKeyColumns)
    ? mapping.duplicateKeyColumns
    : [];
  for (const col of dupCols) {
    const cleanCol = String(col || '').trim();
    if (cleanCol && !headerSet.has(cleanCol)) {
      invalidMappedColumns.push({ field: 'duplicateKeyColumns', column: cleanCol });
    }
  }

  const missingSavedColumns = [];
  for (const roleKey of MAPPING_ROLE_KEYS) {
    const savedCol = String(savedMapping?.[roleKey] || '').trim();
    if (savedCol && !headerSet.has(savedCol)) {
      missingSavedColumns.push({ field: roleKey, column: savedCol });
    }
  }

  const prevSet = new Set(Array.isArray(previousHeaders) ? previousHeaders : []);
  const newColumns =
    prevSet.size > 0 ? headers.filter((h) => !prevSet.has(h)) : [];
  const missingPreviousColumns =
    prevSet.size > 0 ? [...prevSet].filter((h) => !headerSet.has(h)) : [];

  const mappedRoleCount = MAPPING_ROLE_KEYS.filter(
    (k) => String(mapping?.[k] || '').trim() !== '',
  ).length;

  const hasSavedMapping = MAPPING_ROLE_KEYS.some(
    (k) => String(savedMapping?.[k] || '').trim() !== '',
  );
  const matchesPreviousSchema =
    prevSet.size === 0 ||
    (newColumns.length === 0 && missingPreviousColumns.length === 0);

  return {
    invalidMappedColumns,
    missingSavedColumns,
    newColumns,
    missingPreviousColumns,
    hasMappedFields: mappedRoleCount > 0,
    mappedRoleCount,
    hasSavedMapping,
    matchesPreviousSchema,
    requiresManualMappingReview:
      invalidMappedColumns.length > 0 ||
      missingSavedColumns.length > 0 ||
      !matchesPreviousSchema ||
      mappedRoleCount === 0,
  };
}

export function computeRowHash(rawObj, duplicateKeyColumns = []) {
  const keysToUse =
    Array.isArray(duplicateKeyColumns) && duplicateKeyColumns.length > 0
      ? [...duplicateKeyColumns].sort()
      : Object.keys(rawObj).sort();

  const normalized = {};
  for (const key of keysToUse) {
    normalized[key] = String(rawObj[key] ?? '')
      .trim()
      .toLowerCase();
  }

  return crypto
    .createHash('sha256')
    .update(JSON.stringify(normalized))
    .digest('hex');
}

export function buildCanonicalFields(raw, mapping = {}) {
  const warnings = [];
  let recordDate = null;

  if (mapping.dateColumn && raw[mapping.dateColumn] !== undefined) {
    const rawDate = raw[mapping.dateColumn];
    if (rawDate !== '') {
      const parsed = parseFlexibleDate(rawDate);
      if (parsed === 'invalid') {
        warnings.push(`Invalid date "${rawDate}" in "${mapping.dateColumn}"`);
      } else {
        recordDate = parsed;
        if (isSuspiciousOperationalDate(parsed)) {
          warnings.push(
            `Suspicious historical/out-of-range date "${rawDate}" in "${mapping.dateColumn}"`,
          );
        }
      }
    }
  }

  const readNumber = (colName, label) => {
    if (!colName || raw[colName] === undefined || raw[colName] === '') {
      return null;
    }
    const n = parseFlexibleNumber(raw[colName]);
    if (Number.isNaN(n)) {
      warnings.push(`Non-numeric ${label} "${raw[colName]}" in "${colName}"`);
      return null;
    }
    return n;
  };

  const readText = (colName) => {
    if (!colName || raw[colName] === undefined) return null;
    const val = String(raw[colName]).trim();
    return val || null;
  };

  const canonical = {
    primaryId: readText(mapping.primaryKeyColumn),
    category: readText(mapping.categoryColumn),
    status: readText(mapping.statusColumn),
    location: readText(mapping.locationColumn),
    quantity: readNumber(mapping.quantityColumn, 'quantity'),
    amount: readNumber(mapping.amountColumn, 'amount'),
    secondaryMetric: readNumber(mapping.secondaryMetricColumn, 'metric'),
  };

  return { recordDate, canonical, warnings };
}

export async function preserveUploadedCsvFile(departmentId, originalFilename, buffer) {
  const deptDir = path.join(STORAGE_BASE_DIR, departmentId);
  await fs.mkdir(deptDir, { recursive: true });

  const safeName = path
    .basename(originalFilename || 'upload.csv')
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  const storedFilename = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safeName}`;
  const storedPath = path.join(deptDir, storedFilename);

  await fs.writeFile(storedPath, buffer);

  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    storedFilename,
    storedPath,
    fileHash,
  };
}
