import { parseFlexibleNumber } from './csvService.js';

const DEPARTMENT_ALIASES = {
  sales: 'sales',
  sale: 'sales',
  inventory: 'inventory',
  stock: 'inventory',
  'cold-storage': 'inventory',
  'import-procurement': 'import-procurement',
  imports: 'import-procurement',
  import: 'import-procurement',
  procurement: 'import-procurement',
  logistics: 'logistics',
  'logistics-distribution': 'logistics',
  fleet: 'logistics',
  finance: 'finance',
  accounting: 'finance',
  'hr-workforce': 'hr-workforce',
  hr: 'hr-workforce',
  workforce: 'hr-workforce',
};

export function normalizeDepartmentId(departmentId) {
  const clean = String(departmentId || '').trim().toLowerCase();
  return DEPARTMENT_ALIASES[clean] || String(departmentId || '').trim();
}

const EMBEDDED_PHONE_PATTERN = /(?:\s*[-–—|/]\s*)?(?:\+?\d[\d\s-]{6,}\d|\b\d{8,12}\b)/g;

/**
 * Remove embedded 8-12 digit phone/WhatsApp numbers from customer/entity display names.
 */
export function sanitizeCustomerDisplayName(rawName, fallback = 'Unspecified') {
  if (rawName === null || rawName === undefined) return fallback;
  let cleaned = String(rawName).trim();
  if (!cleaned) return fallback;
  cleaned = cleaned
    .replace(EMBEDDED_PHONE_PATTERN, (match) => {
      const digitsOnly = match.replace(/\D/g, '');
      return digitsOnly.length >= 8 && digitsOnly.length <= 13 ? '' : match;
    })
    .replace(/[\s\-–—|/]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || fallback;
}

const NON_SUMMABLE_ID_OR_CODE_PATTERN =
  /^(?:#|sr\.?\s*no|s\.?\s*no|document\s*(?:number|no)|invoice\s*(?:no|number)|purchase\s*order\s*(?:no|number)|bill\s*of\s*entry\s*(?:no|number)|voucher\s*(?:no|number)|file\s*no|reference\s*1|ref\.?\s*no|dmr|trip[\s_-]*(?:id|no|num|number|code)?|employee[\s_-]*(?:id|code)|bp[\s_-]*code|customer\/vendor[\s_-]*code|group[\s_-]*code|warehouse[\s_-]*code|payment[\s_-]*terms[\s_-]*code|sales[\s_-]*employee(?:\s*code)?|user[\s_-]*signature|object[\s_-]*type|series|doc[\s_-]*status|posting[_\s-]?date|week|days|count|no[\s_-]*of[\s_-]*container)$/i;

const NON_SUMMABLE_RATIO_OR_UNIT_PATTERN =
  /^(?:list\s*price|unit\s*price|rate\s*per\s*\w+|per[\s/]*km.*)$/i;

const ENTITY_LEVEL_REPEATED_BALANCE_PATTERN =
  /^(?:account\s*balance|credit\s*limit)$/i;

/**
 * Classify whether a numeric column is safely additive across line-item rows.
 */
export function classifyNumericColumn(fieldName, { departmentId = '', inventoryListPriceIsLineTotal = false } = {}) {
  const clean = String(fieldName || '').trim();
  if (!clean) return { kind: 'additive', summable: true };

  if (ENTITY_LEVEL_REPEATED_BALANCE_PATTERN.test(clean)) {
    return {
      kind: 'entity_level_balance',
      summable: false,
      reason: `"${clean}" is an entity-level balance/limit repeated on every transaction line and must not be summed across rows.`,
    };
  }

  if (NON_SUMMABLE_ID_OR_CODE_PATTERN.test(clean)) {
    return {
      kind: 'identifier_or_code',
      summable: false,
      reason: `"${clean}" is an identifier, code, date, or counter column and cannot be summed.`,
    };
  }

  if (
    NON_SUMMABLE_RATIO_OR_UNIT_PATTERN.test(clean) &&
    !(departmentId === 'inventory' && inventoryListPriceIsLineTotal && /^list\s*price$/i.test(clean))
  ) {
    return {
      kind: 'unit_price_or_ratio',
      summable: false,
      allowAverage: true,
      reason: `"${clean}" is a per-unit price or ratio and should not be summed across rows.`,
    };
  }

  return { kind: 'additive', summable: true };
}

export function resolveDateWindow(dateRange, startDate, endDate) {
  const now = new Date();

  if (dateRange === 'custom' || startDate || endDate) {
    const range = {};
    if (startDate) {
      const start = new Date(startDate);
      if (!Number.isNaN(start.getTime())) {
        start.setUTCHours(0, 0, 0, 0);
        range.$gte = start;
      }
    }
    if (endDate) {
      const end = new Date(endDate);
      if (!Number.isNaN(end.getTime())) {
        end.setUTCHours(23, 59, 59, 999);
        range.$lte = end;
      }
    }
    return Object.keys(range).length > 0 ? range : null;
  }

  if (!dateRange || dateRange === 'all') {
    return null;
  }

  const end = new Date(now);
  end.setUTCHours(23, 59, 59, 999);

  const start = new Date(now);
  if (dateRange === 'today') {
    start.setUTCHours(0, 0, 0, 0);
  } else if (dateRange === '7d') {
    start.setUTCDate(start.getUTCDate() - 6);
    start.setUTCHours(0, 0, 0, 0);
  } else if (dateRange === '30d') {
    start.setUTCDate(start.getUTCDate() - 29);
    start.setUTCHours(0, 0, 0, 0);
  } else if (dateRange === 'quarter') {
    const qMonth = Math.floor(start.getUTCMonth() / 3) * 3;
    start.setUTCMonth(qMonth, 1);
    start.setUTCHours(0, 0, 0, 0);
  } else {
    return null;
  }

  return { $gte: start, $lte: end };
}

export const CONTAINER_FIELD_BY_DEPT = {
  'import-procurement': 'Customer/Vendor Ref. No.',
  inventory: 'IntrSerial',
};

const ISO_CONTAINER_REF_REGEX = /^[A-Z]{4}\d{7}$/i;
const SUFFIXED_ISO_CONTAINER_REF_REGEX = /^[A-Z]{4}\d{7}(?:[.\s]+|-\d+)$/i;

export function classifyContainerRef(rawRef) {
  const ref = rawRef === null || rawRef === undefined ? '' : String(rawRef).trim();
  if (!ref) return 'empty';
  if (ISO_CONTAINER_REF_REGEX.test(ref)) return 'iso_standard';
  if (SUFFIXED_ISO_CONTAINER_REF_REGEX.test(ref)) return 'punctuated_or_suffixed_iso';
  return 'incomplete_or_malformed';
}

export function extractContainerRef(record, departmentId) {
  const deptId = departmentId || record?.departmentId;
  const field = CONTAINER_FIELD_BY_DEPT[deptId];
  if (!field) return '';
  const raw = record?.data?.[field];
  return raw === null || raw === undefined ? '' : String(raw).trim();
}

export function countDistinctContainerRefs(records, departmentId) {
  const distinctRefs = new Set();
  for (const rec of records) {
    const ref = extractContainerRef(rec, departmentId);
    if (ref) {
      distinctRefs.add(ref);
    }
  }
  return distinctRefs.size;
}

export function analyzeContainerRefs(records, departmentId = 'import-procurement') {
  const allRefs = new Map();
  const activeRefs = new Map();
  let activeRecordsCount = 0;
  let canceledRecordsCount = 0;
  let emptyRefRowsAll = 0;
  let emptyRefRowsActive = 0;

  const noOfContainerValues = new Set();
  let noOfContainerPopulated = 0;
  let noOfContainerSumAll = 0;
  let noOfContainerSumActive = 0;

  for (const rec of records) {
    const isCanceled = String(rec?.data?.Canceled || '').trim().toUpperCase() === 'Y';
    if (isCanceled) canceledRecordsCount += 1;
    else activeRecordsCount += 1;

    const rawNoOfCont = rec?.data?.['No of Container'];
    if (rawNoOfCont !== undefined && rawNoOfCont !== null && String(rawNoOfCont).trim() !== '') {
      const strVal = String(rawNoOfCont).trim();
      noOfContainerValues.add(strVal);
      noOfContainerPopulated += 1;
      const numVal = Number(strVal.replace(/,/g, ''));
      if (Number.isFinite(numVal)) {
        noOfContainerSumAll += numVal;
        if (!isCanceled) noOfContainerSumActive += numVal;
      }
    }

    const ref = extractContainerRef(rec, departmentId);
    if (!ref) {
      emptyRefRowsAll += 1;
      if (!isCanceled) emptyRefRowsActive += 1;
      continue;
    }

    allRefs.set(ref, (allRefs.get(ref) || 0) + 1);
    if (!isCanceled) {
      activeRefs.set(ref, (activeRefs.get(ref) || 0) + 1);
    }
  }

  const summarizeRefMap = (refMap) => {
    let isoStandard = 0;
    let punctuatedOrSuffixed = 0;
    let incompleteOrMalformed = 0;
    const malformedList = [];
    const punctuatedList = [];
    const duplicates = [];

    for (const [ref, count] of refMap.entries()) {
      if (count > 1) {
        duplicates.push({ ref, rowCount: count });
      }
      const cls = classifyContainerRef(ref);
      if (cls === 'iso_standard') {
        isoStandard += 1;
      } else if (cls === 'punctuated_or_suffixed_iso') {
        punctuatedOrSuffixed += 1;
        punctuatedList.push({ ref, rowCount: count });
      } else {
        incompleteOrMalformed += 1;
        malformedList.push({ ref, rowCount: count });
      }
    }

    malformedList.sort((a, b) => a.ref.length - b.ref.length || b.rowCount - a.rowCount);
    duplicates.sort((a, b) => b.rowCount - a.rowCount);

    return {
      distinctRefCount: refMap.size,
      isoStandardRefCount: isoStandard,
      punctuatedOrSuffixedRefCount: punctuatedOrSuffixed,
      incompleteOrMalformedRefCount: incompleteOrMalformed,
      duplicateRefCount: duplicates.length,
      duplicateExamples: duplicates.slice(0, 10),
      sampleMalformedRefs: malformedList.slice(0, 15),
      samplePunctuatedRefs: punctuatedList.slice(0, 10),
    };
  };

  const allStats = summarizeRefMap(allRefs);
  const activeStats = summarizeRefMap(activeRefs);

  return {
    totalRecords: records.length,
    activeRecordsCount,
    canceledRecordsCount,
    emptyRefRowsAll,
    emptyRefRowsActive,
    all: allStats,
    activeExcludingCanceled: activeStats,
    noOfContainerColumn: {
      populatedRows: noOfContainerPopulated,
      distinctValues: Array.from(noOfContainerValues).slice(0, 10),
      sumAllRows: Number(noOfContainerSumAll.toFixed(2)),
      sumActiveRows: Number(noOfContainerSumActive.toFixed(2)),
      isConstantOnePerRow:
        noOfContainerPopulated === records.length &&
        noOfContainerValues.size === 1 &&
        noOfContainerValues.has('1'),
    },
  };
}

export function isImportRowCanceled(rec) {
  return String(rec?.data?.Canceled || '').trim().toUpperCase() === 'Y';
}

export function detectCurrencyFromRecord(rec) {
  const data = rec?.data || {};
  const raw =
    data['Document Currency'] ??
    data.Currency ??
    data.currency ??
    data.CURRENCY ??
    null;
  if (raw === null || raw === undefined) return null;
  const clean = String(raw).trim();
  return clean || null;
}

const INDIAN_NUMBER_FORMAT_REGEX = /^\s*₹?\s*-?\d{1,3}(,\d{2})*(,\d{3})(\.\d+)?\s*$/;
const INDIAN_GEO_CLUE_REGEX =
  /\b(india|mumbai|delhi|bangalore|bengaluru|chennai|kolkata|hyderabad|pune|ahmedabad|nashik|nagpur|indore|surat|jaipur|kochi|jmb|inr)\b/i;

export const ANALYTICS_DATA_FIELDS = [
  'Document Currency',
  'Currency',
  'currency',
  'CURRENCY',
  'Canceled',
  'Customer/Vendor Ref. No.',
  'IntrSerial',
  'Quantity',
  'List Price',
  'Rate',
  'Row Total',
  'Amount',
  'Location',
  'Warehouse Name',
  'City',
  'Group Name',
  'Customer/Vendor Name',
];

/**
 * Build a MongoDB $project stage that strips heavy unused CSV columns on the DB server
 * while preserving key names (for table headers) and analytics-relevant field pairs.
 */
export function buildAnalyticsProjectionStage({ includeDataKeys = true } = {}) {
  const dataAsEntries = {
    $cond: [
      { $eq: [{ $type: '$data' }, 'object'] },
      { $objectToArray: '$data' },
      [],
    ],
  };

  const project = {
    _id: 0,
    departmentId: 1,
    recordDate: 1,
    createdAt: 1,
    canonical: 1,
    relevantData: {
      $filter: {
        input: dataAsEntries,
        as: 'kv',
        cond: { $in: ['$$kv.k', ANALYTICS_DATA_FIELDS] },
      },
    },
  };

  if (includeDataKeys) {
    project.dataKeys = {
      $map: {
        input: dataAsEntries,
        as: 'kv',
        in: '$$kv.k',
      },
    };
  }

  return { $project: project };
}

/**
 * Convert an aggregated record with `relevantData` entries back into a minimal `{ data }` shape.
 */
export function normalizeProjectedRecord(rec) {
  if (!rec || !Array.isArray(rec.relevantData)) return rec;
  const data = {};
  for (const pair of rec.relevantData) {
    if (pair && pair.k) {
      data[pair.k] = pair.v;
    }
  }
  return {
    ...rec,
    data,
  };
}

export function createCurrencyInferenceAccumulator(departmentId) {
  const explicit = new Set();
  let indianFormatDetected = false;
  let indianGeoDetected = false;
  let seenCount = 0;

  return {
    add(rec) {
      const cur = detectCurrencyFromRecord(rec);
      if (cur) {
        explicit.add(cur);
      }

      if (!indianFormatDetected && seenCount < 100) {
        const data = rec?.data || {};
        const amtRaw = data['Row Total'] ?? data['List Price'] ?? data.Rate ?? data.Amount;
        if (typeof amtRaw === 'string' && INDIAN_NUMBER_FORMAT_REGEX.test(amtRaw.trim())) {
          indianFormatDetected = true;
        }
        if (!indianGeoDetected) {
          const geoText = [
            data.Location,
            data['Warehouse Name'],
            data.City,
            data['Group Name'],
            data['Customer/Vendor Name'],
          ]
            .filter(Boolean)
            .join(' ');
          if (INDIAN_GEO_CLUE_REGEX.test(geoText)) {
            indianGeoDetected = true;
          }
        }
      }
      seenCount += 1;
    },
    finalize() {
      if (explicit.size > 1) {
        return { multiCurrency: true, currency: null, currencies: Array.from(explicit) };
      }
      if (explicit.size === 1) {
        const only = Array.from(explicit)[0];
        return { multiCurrency: false, currency: only, currencies: [only] };
      }

      if (
        (indianFormatDetected || indianGeoDetected) &&
        (departmentId === 'sales' || departmentId === 'inventory')
      ) {
        return { multiCurrency: false, currency: 'INR', currencies: ['INR'] };
      }

      return { multiCurrency: false, currency: null, currencies: [] };
    },
  };
}

export function inferCurrencyFromRecords(records, departmentId) {
  const acc = createCurrencyInferenceAccumulator(departmentId);
  for (const rec of records) {
    acc.add(rec);
  }
  return acc.finalize();
}

function readNum(rec, fieldName) {
  const raw = rec?.data?.[fieldName];
  if (raw === undefined || raw === null || raw === '') return null;
  const parsed = parseFlexibleNumber(raw);
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

export function createInventoryValuationAccumulator() {
  let comparableCount = 0;
  let rateEqualsQtyTimesListPriceCount = 0;
  let listPriceEqualsQtyTimesRateCount = 0;
  let totalCount = 0;

  return {
    add(rec) {
      totalCount += 1;
      const qty =
        typeof rec.canonical?.quantity === 'number' && Number.isFinite(rec.canonical.quantity)
          ? rec.canonical.quantity
          : readNum(rec, 'Quantity');
      const listPrice =
        typeof rec.canonical?.amount === 'number' && Number.isFinite(rec.canonical.amount)
          ? rec.canonical.amount
          : readNum(rec, 'List Price');
      const rate =
        typeof rec.canonical?.secondaryMetric === 'number' &&
        Number.isFinite(rec.canonical.secondaryMetric)
          ? rec.canonical.secondaryMetric
          : readNum(rec, 'Rate');

      if (
        qty !== null &&
        qty > 0 &&
        listPrice !== null &&
        listPrice > 0 &&
        rate !== null &&
        rate > 0
      ) {
        comparableCount += 1;
        if (Math.abs(rate - qty * listPrice) / Math.max(rate, 1) <= 0.02) {
          rateEqualsQtyTimesListPriceCount += 1;
        }
        if (Math.abs(listPrice - qty * rate) / Math.max(listPrice, 1) <= 0.02) {
          listPriceEqualsQtyTimesRateCount += 1;
        }
      }
    },
    hasRecords() {
      return totalCount > 0;
    },
    finalize() {
      if (comparableCount > 0) {
        if (rateEqualsQtyTimesListPriceCount / comparableCount >= 0.9) {
          return {
            confirmed: true,
            formula: 'rate_line_total',
            comparableCount,
            matchedCount: rateEqualsQtyTimesListPriceCount,
            description:
              'Rate is the line-item stock value (verified equal to Quantity × List Price).',
          };
        }
        if (listPriceEqualsQtyTimesRateCount / comparableCount >= 0.9) {
          return {
            confirmed: true,
            formula: 'list_price_line_total',
            comparableCount,
            matchedCount: listPriceEqualsQtyTimesRateCount,
            description:
              'List Price is the line-item stock value (verified equal to Quantity × Rate).',
          };
        }
      }

      return {
        confirmed: false,
        formula: 'unconfirmed',
        comparableCount,
        matchedCount: 0,
        description:
          'Inventory valuation cannot yet be confirmed because the uploaded data does not establish whether Rate and List Price represent per-unit prices or line-item totals.',
      };
    },
  };
}

/**
 * Dynamically verify whether Inventory stock value resides in Rate (= Quantity * List Price)
 * or List Price (= Quantity * Rate), preventing unit-price summation or double multiplication.
 */
export function verifyInventoryValuationBasis(records) {
  const acc = createInventoryValuationAccumulator();
  for (const rec of records) {
    acc.add(rec);
  }
  return acc.finalize();
}

export function getVerifiedInventoryRecordValue(rec, basis) {
  if (!basis?.confirmed) return null;
  const qty =
    typeof rec.canonical?.quantity === 'number' && Number.isFinite(rec.canonical.quantity)
      ? rec.canonical.quantity
      : readNum(rec, 'Quantity');
  const listPrice =
    typeof rec.canonical?.amount === 'number' && Number.isFinite(rec.canonical.amount)
      ? rec.canonical.amount
      : readNum(rec, 'List Price');
  const rate =
    typeof rec.canonical?.secondaryMetric === 'number' &&
    Number.isFinite(rec.canonical.secondaryMetric)
      ? rec.canonical.secondaryMetric
      : readNum(rec, 'Rate');

  if (basis.formula === 'rate_line_total') {
    if (rate !== null) return rate;
    if (qty !== null && listPrice !== null) return qty * listPrice;
    return null;
  }

  if (basis.formula === 'list_price_line_total') {
    if (listPrice !== null) return listPrice;
    if (qty !== null && rate !== null) return qty * rate;
    return null;
  }

  return null;
}

const UNSPECIFIED_CURRENCY_KEY = '__UNSPECIFIED__';

function resolveCurrencyTotalsMap(rawMap, fallbackCurrency) {
  const resolved = new Map();
  for (const [cur, val] of rawMap.entries()) {
    const key = cur === UNSPECIFIED_CURRENCY_KEY ? fallbackCurrency : cur;
    resolved.set(key, (resolved.get(key) || 0) + val);
  }
  return resolved;
}

/**
 * Incremental streaming accumulator for department dashboard analytics.
 * Computes exact KPIs, charts, currency totals, and columns in O(1) document retention.
 */
export function createDepartmentAnalyticsAccumulator(department, { invBasis = null } = {}) {
  const mapping = department?.csvMapping || {};
  const deptId = department?.id || '';
  const isInventory = deptId === 'inventory';
  const isImports = deptId === 'import-procurement';

  const currencyAcc = createCurrencyInferenceAccumulator(deptId);

  let totalRecords = 0;
  let quantitySum = 0;
  let quantityCount = 0;
  let amountSum = 0;
  let amountCount = 0;
  let secondarySum = 0;
  let secondaryCount = 0;
  let datedCount = 0;
  let activeRecordsCount = 0;
  let canceledRecordsCount = 0;

  const activeCurrencyTotals = new Map();
  const allCurrencyTotals = new Map();
  const activeContainerRefs = new Set();
  const allContainerRefs = new Set();

  const categoryTotals = new Map();
  const statusCounts = new Map();
  const locationCounts = new Map();
  const timelineBuckets = new Map();
  const headerSet = new Set();

  return {
    add(rawRec) {
      const rec = normalizeProjectedRecord(rawRec);
      totalRecords += 1;

      if (Array.isArray(rec.dataKeys)) {
        for (const key of rec.dataKeys) {
          headerSet.add(key);
        }
      } else {
        const dataObj = rec.data || {};
        for (const key of Object.keys(dataObj)) {
          headerSet.add(key);
        }
      }

      currencyAcc.add(rec);

      const isCanceled = isImports && isImportRowCanceled(rec);
      if (isImports) {
        if (isCanceled) canceledRecordsCount += 1;
        else activeRecordsCount += 1;
      }

      const c = rec.canonical || {};
      const hasQty = typeof c.quantity === 'number' && Number.isFinite(c.quantity);
      const verifiedInvVal = isInventory ? getVerifiedInventoryRecordValue(rec, invBasis) : null;
      const effectiveAmt = isInventory
        ? verifiedInvVal
        : typeof c.amount === 'number' && Number.isFinite(c.amount)
          ? c.amount
          : null;
      const hasAmt = typeof effectiveAmt === 'number' && Number.isFinite(effectiveAmt);
      const hasSec =
        typeof c.secondaryMetric === 'number' && Number.isFinite(c.secondaryMetric);

      if (hasQty && !isCanceled) {
        quantitySum += c.quantity;
        quantityCount += 1;
      }
      if (hasAmt) {
        const curKey = detectCurrencyFromRecord(rec) || UNSPECIFIED_CURRENCY_KEY;
        allCurrencyTotals.set(curKey, (allCurrencyTotals.get(curKey) || 0) + effectiveAmt);
        if (!isCanceled) {
          amountSum += effectiveAmt;
          amountCount += 1;
          activeCurrencyTotals.set(curKey, (activeCurrencyTotals.get(curKey) || 0) + effectiveAmt);
        }
      }
      if (hasSec && !isCanceled) {
        secondarySum += c.secondaryMetric;
        secondaryCount += 1;
      }
      if (rec.recordDate) {
        datedCount += 1;
      }

      const containerRef = extractContainerRef(rec, deptId);
      if (containerRef) {
        allContainerRefs.add(containerRef);
        if (!isCanceled) activeContainerRefs.add(containerRef);
      }

      const catKey = c.category || c.location || 'Uncategorized';
      const existingCat = categoryTotals.get(catKey) || {
        label: catKey,
        count: 0,
        containerRefs: new Set(),
        amount: 0,
      };
      if (!isCanceled) {
        existingCat.count += 1;
        if (containerRef) existingCat.containerRefs.add(containerRef);
        if (hasAmt) existingCat.amount += effectiveAmt;
      }
      categoryTotals.set(catKey, existingCat);

      if (c.status) {
        statusCounts.set(c.status, (statusCounts.get(c.status) || 0) + 1);
      }
      if (c.location) {
        locationCounts.set(c.location, (locationCounts.get(c.location) || 0) + 1);
      }

      const dateSource = rec.recordDate || rec.createdAt;
      if (dateSource) {
        const isoDay = new Date(dateSource).toISOString().slice(0, 10);
        const bucket = timelineBuckets.get(isoDay) || {
          period: isoDay,
          records: 0,
          quantity: 0,
          amount: 0,
        };
        bucket.records += 1;
        if (hasQty && !isCanceled) bucket.quantity += c.quantity;
        if (hasAmt && !isCanceled) bucket.amount += effectiveAmt;
        timelineBuckets.set(isoDay, bucket);
      }
    },
    getTotalCount() {
      return totalRecords;
    },
    finalize() {
      const currencyInfo = currencyAcc.finalize();
      const fallbackCurrency = currencyInfo.currency || 'Unspecified';
      const resolvedActiveCurrencyTotals = resolveCurrencyTotalsMap(
        activeCurrencyTotals,
        fallbackCurrency,
      );
      const resolvedAllCurrencyTotals = resolveCurrencyTotalsMap(
        allCurrencyTotals,
        fallbackCurrency,
      );

      const kpis = [
        {
          key: 'totalRecords',
          label: isImports ? 'Active Records' : 'Total Records',
          value: (isImports ? activeRecordsCount : totalRecords).toLocaleString(),
          subtitle: isImports
            ? `${totalRecords.toLocaleString()} total (${canceledRecordsCount.toLocaleString()} canceled)`
            : `${datedCount} with mapped date`,
        },
      ];

      const containerField = CONTAINER_FIELD_BY_DEPT[deptId];
      if (containerField) {
        kpis.push({
          key: 'numberOfContainers',
          label: isInventory ? 'Distinct Serials' : 'Number of Containers',
          value: (isImports ? activeContainerRefs.size : allContainerRefs.size).toLocaleString(),
          subtitle: isImports
            ? `Active distinct ${containerField} (${allContainerRefs.size.toLocaleString()} total)`
            : `Distinct ${containerField} (unconfirmed as containers)`,
        });
      }

      if (isInventory) {
        if (invBasis?.confirmed) {
          const curLabel = currencyInfo.currency ? `${currencyInfo.currency} ` : '';
          kpis.push({
            key: 'totalAmount',
            label: 'Verified Stock Value',
            value: `${curLabel}${Number(amountSum.toFixed(2)).toLocaleString()}`,
            subtitle: `Across ${amountCount.toLocaleString()} stock rows (Rate)`,
          });
        } else {
          kpis.push({
            key: 'totalAmount',
            label: 'Stock Value',
            value: 'Unconfirmed',
            subtitle: 'Unit vs line-total basis unverified',
          });
        }
      } else if (currencyInfo.multiCurrency && resolvedActiveCurrencyTotals.size > 0) {
        const formattedCurrencies = Array.from(resolvedActiveCurrencyTotals.entries())
          .filter(([, val]) => val !== 0)
          .map(
            ([cur, val]) =>
              `${cur} ${Number(val.toFixed(2)).toLocaleString(cur === 'INR' ? 'en-IN' : 'en-US')}`,
          );
        kpis.push({
          key: 'totalAmount',
          label: mapping.amountColumn || 'Total Value / Amount',
          value: formattedCurrencies.length > 0 ? formattedCurrencies.join(' · ') : '0',
          subtitle: isImports
            ? `Active by currency (${canceledRecordsCount} canceled excluded)`
            : 'Separated by currency',
        });
      } else if (amountCount > 0) {
        const curPrefix = currencyInfo.currency ? `${currencyInfo.currency} ` : '';
        const loc = currencyInfo.currency === 'INR' ? 'en-IN' : 'en-US';
        kpis.push({
          key: 'totalAmount',
          label: mapping.amountColumn || 'Total Value / Amount',
          value: `${curPrefix}${Number(amountSum.toFixed(2)).toLocaleString(loc)}`,
          subtitle: isImports
            ? `Across ${activeRecordsCount.toLocaleString()} active records`
            : `Across ${amountCount.toLocaleString()} records`,
        });
      }

      if (!isInventory && secondaryCount > 0) {
        const avg = secondarySum / secondaryCount;
        kpis.push({
          key: 'secondaryMetric',
          label: `Avg ${mapping.secondaryMetricLabel || mapping.secondaryMetricColumn || 'Metric'}`,
          value: Number(avg.toFixed(2)).toLocaleString(),
          subtitle: `Across ${secondaryCount} records`,
        });
      } else if (isInventory && quantityCount > 0) {
        kpis.push({
          key: 'totalQuantity',
          label: 'Total Stock Quantity',
          value: Number(quantitySum.toFixed(2)).toLocaleString(),
          subtitle: `Across ${quantityCount} rows (mixed units)`,
        });
      }

      if (statusCounts.size > 0 && kpis.length < 4) {
        kpis.push({
          key: 'distinctStatuses',
          label: 'Distinct Statuses',
          value: String(statusCounts.size),
          subtitle: mapping.statusColumn || 'Status field',
        });
      }

      if (locationCounts.size > 0 && kpis.length < 4) {
        kpis.push({
          key: 'distinctLocations',
          label: 'Locations / Hubs',
          value: String(locationCounts.size),
          subtitle: mapping.locationColumn || 'Location field',
        });
      }

      const categoryChartData = Array.from(categoryTotals.values())
        .map(({ containerRefs, ...rest }) => ({
          ...rest,
          amount: currencyInfo.multiCurrency ? 0 : Number(rest.amount.toFixed(2)),
          containers: containerRefs.size,
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);

      const timelineChartData = Array.from(timelineBuckets.values())
        .map((bucket) => (currencyInfo.multiCurrency ? { ...bucket, amount: 0 } : bucket))
        .sort((a, b) => a.period.localeCompare(b.period));

      const statusChartData = Array.from(statusCounts.entries()).map(
        ([name, value]) => ({ name, value }),
      );

      const totalsByCurrency = Array.from(resolvedActiveCurrencyTotals.entries()).map(
        ([currency, val]) => ({
          currency,
          activeAmount: Number(val.toFixed(2)),
          totalAmountIncludingCanceled: Number(
            (resolvedAllCurrencyTotals.get(currency) || 0).toFixed(2),
          ),
        }),
      );

      return {
        kpis,
        totalsByCurrency,
        multiCurrency: currencyInfo.multiCurrency,
        ...(isInventory ? { valuation: invBasis } : {}),
        ...(isImports ? { activeRecordsCount, canceledRecordsCount } : {}),
        charts: {
          byCategory: categoryChartData,
          timeline: timelineChartData,
          byStatus: statusChartData,
          hasContainers: Boolean(containerField),
          hasAmount:
            !currencyInfo.multiCurrency &&
            amountCount > 0 &&
            (!isInventory || Boolean(invBasis?.confirmed)),
        },
        columns: Array.from(headerSet),
      };
    },
  };
}

export function buildDepartmentAnalytics(records, department) {
  const deptId = department?.id || '';
  const invBasis = deptId === 'inventory' ? verifyInventoryValuationBasis(records) : null;
  const acc = createDepartmentAnalyticsAccumulator(department, { invBasis });
  for (const rec of records) {
    acc.add(rec);
  }
  return acc.finalize();
}
