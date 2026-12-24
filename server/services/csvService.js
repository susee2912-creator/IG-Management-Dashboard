import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import { STORAGE_BASE_DIR } from '../config/env.js';

export const ALLOWED_SPREADSHEET_EXTENSIONS = new Set(['.csv', '.xlsx', '.xls']);

const EXCEL_MIME_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/x-msexcel',
]);

const CSV_MIME_TYPES = new Set(['text/csv', 'text/plain']);

export function getFileExtension(filename = '') {
  return path.extname(String(filename || '').trim().toLowerCase());
}

export function isAllowedSpreadsheetFile(filename = '', mimetype = '') {
  const ext = getFileExtension(filename);
  if (ext) {
    return ALLOWED_SPREADSHEET_EXTENSIONS.has(ext);
  }
  const mime = String(mimetype || '').trim().toLowerCase();
  return CSV_MIME_TYPES.has(mime) || EXCEL_MIME_TYPES.has(mime);
}

function buildNormalizedTable(
  rawRows,
  {
    minRowsError = 'Spreadsheet must include a header row and at least one data row.',
    emptyRowsError = 'Spreadsheet contains headers but no non-empty data rows.',
  } = {},
) {
  if (!Array.isArray(rawRows) || rawRows.length < 2) {
    throw new Error(minRowsError);
  }

  const headerRow = rawRows[0].map((h, idx) => {
    const clean = String(h ?? '').trim();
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
    const entry = rawRows[i];
    const cells = Array.isArray(entry) ? entry : entry.cells;
    const rowNumber = Array.isArray(entry) ? i + 1 : entry.rowNumber;
    const hasAnyValue = cells.some((c) => String(c ?? '').trim() !== '');
    if (!hasAnyValue) continue;

    const record = {};
    for (let c = 0; c < headers.length; c += 1) {
      record[headers[c]] = cells[c] !== undefined && cells[c] !== null ? String(cells[c]).trim() : '';
    }
    rows.push({ rowNumber, raw: record, columnCount: cells.length });
  }

  if (rows.length === 0) {
    throw new Error(emptyRowsError);
  }

  return { headers, rows };
}

function formatExcelCell(rawVal, formattedVal) {
  if (rawVal === null || rawVal === undefined || rawVal === '') {
    return formattedVal !== undefined && formattedVal !== null ? String(formattedVal).trim() : '';
  }

  if (rawVal instanceof Date && !Number.isNaN(rawVal.getTime())) {
    // Round to nearest minute to eliminate BIFF8/serial sub-second rounding drift
    const rounded = new Date(Math.round(rawVal.getTime() / 60000) * 60000);
    const iso = rounded.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 19).replace('T', ' ');
  }

  if (typeof rawVal === 'number') {
    const fmt = formattedVal !== undefined && formattedVal !== null ? String(formattedVal).trim() : '';
    if (fmt.endsWith('%')) {
      return fmt;
    }
    return Number.isFinite(rawVal) ? String(rawVal) : '';
  }

  return String(rawVal).trim();
}

export function parseCsvBuffer(buffer) {
  if (!buffer || buffer.length === 0) {
    throw new Error('The uploaded CSV file is empty.');
  }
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

  return buildNormalizedTable(rawRows, {
    minRowsError: 'CSV must include a header row and at least one data row.',
    emptyRowsError: 'CSV contains headers but no non-empty data rows.',
  });
}

export function parseExcelBuffer(buffer) {
  if (!buffer || buffer.length === 0) {
    throw new Error('The uploaded Excel file is empty.');
  }

  let workbook;
  try {
    workbook = XLSX.read(buffer, {
      type: 'buffer',
      cellDates: true,
      cellNF: true,
      cellText: true,
    });
  } catch (err) {
    throw new Error(`Invalid or corrupted Excel file: ${err.message}`);
  }

  const sheetNames = Array.isArray(workbook?.SheetNames) ? workbook.SheetNames : [];
  if (sheetNames.length === 0) {
    throw new Error('The uploaded Excel file contains no worksheets.');
  }

  // Pick the first worksheet that contains at least one non-empty cell
  let selectedRowsRaw = null;
  let selectedRowsFmt = null;
  for (const name of sheetNames) {
    const sheet = workbook.Sheets?.[name];
    if (!sheet) continue;
    const rawGrid = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' });
    const hasContent = rawGrid.some(
      (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== ''),
    );
    if (hasContent) {
      selectedRowsRaw = rawGrid;
      selectedRowsFmt = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
      break;
    }
  }

  if (!selectedRowsRaw) {
    throw new Error('The uploaded Excel worksheet is empty.');
  }

  // Collect non-empty rows while preserving 1-based Excel row numbers
  const nonEmptyRows = [];
  for (let r = 0; r < selectedRowsRaw.length; r += 1) {
    const rawRow = Array.isArray(selectedRowsRaw[r]) ? selectedRowsRaw[r] : [];
    const fmtRow = Array.isArray(selectedRowsFmt[r]) ? selectedRowsFmt[r] : [];
    const maxLen = Math.max(rawRow.length, fmtRow.length);
    const cells = [];
    for (let c = 0; c < maxLen; c += 1) {
      cells.push(formatExcelCell(rawRow[c], fmtRow[c]));
    }
    if (cells.some((v) => v !== '')) {
      nonEmptyRows.push({ rowNumber: r + 1, cells });
    }
  }

  if (nonEmptyRows.length < 2) {
    throw new Error('Excel worksheet must include a header row and at least one data row.');
  }

  // Trim leading/trailing empty columns across all non-empty rows
  let minCol = Infinity;
  let maxCol = -1;
  for (const row of nonEmptyRows) {
    for (let c = 0; c < row.cells.length; c += 1) {
      if (row.cells[c] !== '') {
        if (c < minCol) minCol = c;
        if (c > maxCol) maxCol = c;
      }
    }
  }

  if (maxCol < minCol) {
    throw new Error('The uploaded Excel worksheet is empty.');
  }

  const trimmedHeaderCells = nonEmptyRows[0].cells.slice(minCol, maxCol + 1);
  if (trimmedHeaderCells.every((h) => h === '')) {
    throw new Error('Excel worksheet is missing a header row.');
  }

  const tableRows = [
    trimmedHeaderCells,
    ...nonEmptyRows.slice(1).map((row) => ({
      rowNumber: row.rowNumber,
      cells: row.cells.slice(minCol, maxCol + 1),
    })),
  ];

  return buildNormalizedTable(tableRows, {
    minRowsError: 'Excel worksheet must include a header row and at least one data row.',
    emptyRowsError: 'Excel worksheet contains headers but no non-empty data rows.',
  });
}

export function parseSpreadsheetBuffer(buffer, originalFilename = '', mimeType = '') {
  const ext = getFileExtension(originalFilename);
  const mime = String(mimeType || '').trim().toLowerCase();

  if (ext === '.xlsx' || ext === '.xls') {
    return parseExcelBuffer(buffer);
  }
  if (ext === '.csv') {
    return parseCsvBuffer(buffer);
  }
  if (!ext) {
    if (EXCEL_MIME_TYPES.has(mime)) {
      return parseExcelBuffer(buffer);
    }
    if (CSV_MIME_TYPES.has(mime)) {
      return parseCsvBuffer(buffer);
    }
  }

  throw new Error('Unsupported file format. Only .csv, .xlsx, and .xls files are allowed.');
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
