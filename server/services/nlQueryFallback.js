import {
  getCompanyWideSummary,
  getDepartmentRecordCounts,
  getDepartmentSummary,
  getImportContainerCount,
  getImportDataQuality,
  getImportFinancialSummary,
  getImportShipmentBreakdown,
  getInventorySummary,
  getSalesEmployeeSummary,
  getSalesSummary,
  getTopCustomersBySales,
} from './aiDataService.js';
import {
  discoverAvailableDatasets,
  loadKnowledgeCsvRecords,
  normalizeSmartText,
  queryDepartmentAnalytics,
} from './dynamicQueryService.js';
import { searchKnowledgeBase } from './ragService.js';
import { DepartmentRecord } from '../models/DepartmentRecord.js';
import { KnowledgeDocument } from '../models/KnowledgeDocument.js';
import { APP_ENV } from '../config/env.js';

const DEPARTMENT_HINTS = [
  { id: 'logistics', patterns: [/logistic/i, /\btrip/i, /\broute/i, /trailer/i, /truck/i, /fleet/i, /dispatch/i, /vehicle/i, /freight/i, /transit/i] },
  { id: 'sales', patterns: [/\bsale/i, /revenue/i, /customer/i, /\bzone\b/i, /wholesale/i, /supermarket/i, /row total/i, /sales employee/i] },
  { id: 'inventory', patterns: [/inventor/i, /warehouse/i, /cold storage/i, /\bstock\b/i, /aging/i, /\bbatch/i, /valuation/i] },
  { id: 'import-procurement', patterns: [/\bimport/i, /procurement/i, /container/i, /customs/i, /\bduty\b/i, /\bport\b/i, /\betd\b/i, /\beta\b/i, /shipping line/i, /vessel/i, /canceled/i] },
  { id: 'finance', patterns: [/financ/i, /payable/i, /receivable/i, /budget/i, /expense/i, /profit/i, /cash\s*flow/i, /invoice/i] },
  { id: 'hr-workforce', patterns: [/\bhr\b/i, /workforce/i, /employee/i, /attendance/i, /shift/i, /staff/i, /headcount/i] },
];

const EXPLICIT_DEPT_NAME_PATTERNS = [
  { id: 'logistics', regex: /\blogistics?\b/i },
  { id: 'sales', regex: /\bsales?\b/i },
  { id: 'inventory', regex: /\binventor(?:y|ies)\b/i },
  { id: 'import-procurement', regex: /\b(?:imports?|procurement)\b/i },
  { id: 'finance', regex: /\bfinanc(?:e|ial)\b/i },
  { id: 'hr-workforce', regex: /\b(?:hr|workforce|human\s+resources?)\b/i },
];

const GROUP_SYNONYMS = [
  { queryRegex: /\broutes?\b|\blanes?\b|\bcorridors?\b/i, fieldRegex: /^from\s*-\s*to$|route|lane|corridor/i },
  { queryRegex: /\bports?\b/i, fieldRegex: /^port$|port/i },
  { queryRegex: /\bcountr(?:y|ies)\b|\borigins?\b/i, fieldRegex: /country|origin/i },
  { queryRegex: /\bcategor(?:y|ies)\b/i, fieldRegex: /^(?:product[\s_]*cat(?:egory)?|category)$/i },
  { queryRegex: /\bvariet(?:y|ies)\b/i, fieldRegex: /^variety$/i },
  { queryRegex: /\bproducts?\b|\bitems?\b|\bfruits?\b/i, fieldRegex: /item.*description|^product[\s_]*cat(?:egory)?$|^variety$/i },
  { queryRegex: /\b(?:sales?\s*employees?|salespersons?|sales\s*reps?)\b/i, fieldRegex: /^sales_employee_name_11$|^sales_employee_name$/i },
  { queryRegex: /\bcustomers?\b|\bbuyers?\b|\bclients?\b/i, fieldRegex: /^bp\s*name$|customer.*name|client/i },
  { queryRegex: /\bzones?\b|\bregions?\b/i, fieldRegex: /zone|region/i },
  { queryRegex: /\bwarehouses?\b|\blocations?\b|\bfacilit(?:y|ies)\b/i, fieldRegex: /warehouse|location|city/i },
  { queryRegex: /\btrailers?\b|\bvehicles?\b|\btrucks?\b/i, fieldRegex: /trailer|vehicle|truck|fleet/i },
  { queryRegex: /\bshipping lines?\b|\bcarriers?\b/i, fieldRegex: /shipping line|carrier/i },
  { queryRegex: /\bdepartments?\b/i, fieldRegex: /department/i },
];

function extractDateHintFromQuestion(question) {
  const q = String(question || '').toLowerCase();
  if (/\btoday\b/.test(q)) return { dateRange: 'today' };
  if (/\b(?:last|past)\s*(?:7\s*days?|week)\b/.test(q)) return { dateRange: '7d' };
  if (/\b(?:last|past)\s*(?:30\s*days?|month)\b/.test(q)) return { dateRange: '30d' };
  if (/\bthis\s*quarter\b/.test(q)) return { dateRange: 'quarter' };

  const rangeMatch = q.match(/(\d{4}-\d{2}-\d{2})\s*(?:to|through|until|-)\s*(\d{4}-\d{2}-\d{2})/);
  if (rangeMatch) {
    return {
      dateRange: 'custom',
      startDate: rangeMatch[1],
      endDate: rangeMatch[2],
    };
  }

  const monthYear = q.match(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\s+(\d{4})\b/i,
  );
  if (monthYear) {
    const months = {
      jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2,
      apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6,
      aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9,
      nov: 10, november: 10, dec: 11, december: 11,
    };
    const m = months[monthYear[1].toLowerCase()];
    const y = Number(monthYear[2]);
    if (m !== undefined && y >= 2000 && y <= 2100) {
      const start = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
      const end = new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
      return { dateRange: 'custom', startDate: start, endDate: end };
    }
  }

  const yearOnly = q.match(/\bin\s+(20\d{2})\b/);
  if (yearOnly) {
    const y = yearOnly[1];
    return { dateRange: 'custom', startDate: `${y}-01-01`, endDate: `${y}-12-31` };
  }

  return { dateRange: 'all' };
}

const SHORT_AFFIRMATIVE_REGEX =
  /^(?:yes|yeah|yep|sure|ok|okay|please|go ahead|do that|show me|yes please)[.!?\s]*$/i;

export function buildEffectiveQuestionContext(message, history = []) {
  const cleanMsg = String(message || '').trim();
  const validHistory = Array.isArray(history)
    ? history.filter((h) => h && !h.failed && typeof h.content === 'string' && h.content.trim())
    : [];

  if (validHistory.length === 0) return cleanMsg;

  const recentUserTurns = validHistory
    .filter((h) => h.role === 'user')
    .slice(-2)
    .map((h) => h.content.trim());

  if (SHORT_AFFIRMATIVE_REGEX.test(cleanMsg)) {
    const lastAssistant = [...validHistory]
      .reverse()
      .find((h) => h.role === 'assistant' || h.role === 'model');
    const offerSentence = lastAssistant
      ? lastAssistant.content
          .split(/(?<=[.?!])\s+/)
          .reverse()
          .find((s) => /\?|would you like|want me to|shall i|breakdown|by /i.test(s)) || ''
      : '';
    const prevUser = recentUserTurns[recentUserTurns.length - 1] || '';
    const merged = [prevUser, offerSentence].filter(Boolean).join(' ').trim();
    return merged || cleanMsg;
  }

  const isShortFollowUp =
    cleanMsg.split(/\s+/).length <= 10 &&
    /\b(those|them|that|it|these|which|what about|break.*down|by month|by route|by warehouse|by zone|by origin|same|also|only|active|canceled)\b/i.test(
      cleanMsg,
    );

  if (!isShortFollowUp) {
    return cleanMsg;
  }

  return recentUserTurns.length > 0
    ? `${recentUserTurns.join(' ')} ${cleanMsg}`
    : cleanMsg;
}

const IGNORED_SAMPLE_FILTER_FIELDS =
  /^(?:nomination|active|canceled|whatsapp|bp\s*type|tax|gst|tds|flag)$/i;
const IGNORED_SAMPLE_VALUES = new Set([
  'yes',
  'no',
  'true',
  'false',
  'none',
  'null',
  'nan',
  'all',
  'n/a',
  'active',
  'canceled',
  'unspecified',
]);

async function detectFilterMatchesInDataset(dataset, combinedQuestion) {
  const filters = [];
  const normQuestion = normalizeSmartText(combinedQuestion);
  if (!dataset?.hasData) return filters;

  // 1. Check categorical sample values directly against the question
  const candidateFields = dataset.fields.filter((f) => f.type !== 'date');
  const matchedFilters = [];

  // Look for dimension tokens like "40 feet" / "40ft" / "20ft"
  const sizeMatch = normQuestion.match(/\b(\d+ft)\b/);
  if (sizeMatch) {
    const targetToken = sizeMatch[1];
    let sampleDocs = [];
    if (dataset.sourceType === 'knowledge_csv' && dataset.documentId) {
      const kbDoc = await KnowledgeDocument.findById(dataset.documentId).lean();
      if (kbDoc) {
        const loaded = await loadKnowledgeCsvRecords(kbDoc);
        sampleDocs = loaded.records.slice(0, 300);
      }
    } else {
      sampleDocs = await DepartmentRecord.find({
        environment: APP_ENV,
        departmentId: dataset.departmentId,
      })
        .limit(300)
        .select('data')
        .lean();
    }

    for (const field of candidateFields) {
      let hits = 0;
      for (const doc of sampleDocs) {
        const val = doc?.data?.[field.name];
        if (val && normalizeSmartText(val).includes(targetToken)) {
          hits += 1;
        }
      }
      if (hits > 0) {
        matchedFilters.push({
          field: field.name,
          operator: 'smart_contains',
          value: targetToken,
        });
        break;
      }
    }
  }

  // 2. Also match explicit sampleValues (length >= 3) mentioned in the question
  if (matchedFilters.length === 0) {
    for (const field of candidateFields) {
      if (IGNORED_SAMPLE_FILTER_FIELDS.test(field.name.trim())) continue;
      for (const sampleVal of field.sampleValues || []) {
        const cleanSample = String(sampleVal).trim();
        if (cleanSample.length < 3) continue;
        const normSample = normalizeSmartText(cleanSample);
        if (
          normSample.length < 3 ||
          IGNORED_SAMPLE_VALUES.has(normSample) ||
          /^\d+$/.test(normSample)
        ) {
          continue;
        }
        if (
          new RegExp(`\\b${normSample.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(
            normQuestion,
          )
        ) {
          matchedFilters.push({
            field: field.name,
            operator: 'smart_contains',
            value: cleanSample,
          });
          break;
        }
      }
      if (matchedFilters.length >= 2) break;
    }
  }

  return matchedFilters;
}

function chooseGroupByFields(dataset, combinedQuestion, filters = []) {
  const fields = dataset?.fields?.map((f) => f.name) || [];
  const filteredFields = new Set(
    (filters || []).map((f) => String(f?.field || '').toLowerCase()),
  );
  const matched = [];
  for (const rule of GROUP_SYNONYMS) {
    if (rule.queryRegex.test(combinedQuestion)) {
      const col = fields.find((f) => rule.fieldRegex.test(f));
      if (!col || matched.includes(col)) continue;
      // Don't group by a field already constrained by a filter unless user asked "by <field>" / "<field>-wise"
      if (filteredFields.has(col.toLowerCase())) {
        const explicitGroupPattern = new RegExp(
          `\\b(by|per|each)\\s+${col.split(/[^a-z0-9]+/i)[0]}|${col.split(/[^a-z0-9]+/i)[0]}[\\s-]*wise`,
          'i',
        );
        if (!explicitGroupPattern.test(combinedQuestion)) continue;
      }
      matched.push(col);
    }
  }
  return matched;
}

function chooseDistinctField(dataset, combinedQuestion) {
  const fields = dataset?.fields?.map((f) => f.name) || [];
  if (/\b(?:trips?|dmrs?|trailers?|vehicles?)\b/i.test(combinedQuestion)) {
    return (
      fields.find((f) => /^dmr$/i.test(f)) ||
      fields.find((f) => /^trip[\s_-]*(id|no|num|number|code)?$/i.test(f)) ||
      ''
    );
  }
  if (/\borders?\b|\binvoices?\b|\bdocuments?\b/i.test(combinedQuestion)) {
    return fields.find((f) => /document[\s_-]*(number|no)|invoice[\s_-]*(no|number)/i.test(f)) || '';
  }
  if (/\bcontainers?\b/i.test(combinedQuestion)) {
    return fields.find((f) => /customer\/vendor ref|container/i.test(f)) || '';
  }
  return '';
}

export function chooseMetricFields(dataset, combinedQuestion) {
  const numericFields = dataset?.numericFields || [];
  const nonSummableFields = dataset?.nonSummableNumericFields || [];
  const allMetricCandidates = [...numericFields, ...nonSummableFields];
  if (allMetricCandidates.length === 0) return [];
  const qLower = String(combinedQuestion || '').toLowerCase();
  const qNorm = normalizeSmartText(combinedQuestion);
  const picked = [];
  const addField = (f) => {
    if (f && allMetricCandidates.includes(f) && !picked.includes(f)) picked.push(f);
  };

  if (/\b(sales|revenue|amount|value|freight|cost|spend|fare|invoice)\b/i.test(qLower)) {
    addField(dataset?.csvMapping?.amountColumn);
    addField(
      numericFields.find((f) =>
        /row\s*total|freight|invoice\s*value|rate|amount|total\s*value/i.test(f),
      ),
    );
  }
  if (/\b(quantity|qty|volume|units|cartons|crates|bags|km|distance|weight|ton)\b/i.test(qLower)) {
    addField(dataset?.csvMapping?.quantityColumn);
    addField(
      numericFields.find((f) => /^(?:quantity|order\s*qty|total\s*km|km|weight)$/i.test(f)),
    );
  }

  // Only add explicitly named non-summable fields (like Account Balance, Credit Limit, Per/km) so
  // queryDepartmentAnalytics can apply distinct-entity deduplication or average/min/max safety.
  for (const f of nonSummableFields) {
    const fNorm = normalizeSmartText(f);
    if (fNorm.length >= 4 && qNorm.includes(fNorm)) {
      addField(f);
    }
  }

  for (const f of numericFields) {
    const words = f
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !['sales', 'item', 'number', 'code'].includes(w));
    if (words.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(qLower))) {
      addField(f);
    }
  }

  return picked.slice(0, 3);
}

function chooseBestDepartment(datasets, combinedQuestion) {
  const populated = datasets.filter((d) => d.hasData);
  if (populated.length === 0) return null;

  const qLower = String(combinedQuestion || '').toLowerCase();
  const qNorm = normalizeSmartText(combinedQuestion);

  // If the question explicitly names an empty department (e.g. HR or Finance) with no populated
  // department matching a stronger department hint, do not misroute it to another department.
  const deptHintScores = new Map();
  let topHintScore = 0;
  for (const ds of datasets) {
    const hint = DEPARTMENT_HINTS.find((h) => h.id === ds.departmentId);
    let hintScore = 0;
    if (hint) {
      for (const pat of hint.patterns) {
        if (pat.test(combinedQuestion)) hintScore += 3;
      }
    }
    const prev = deptHintScores.get(ds.departmentId) || { score: 0, hasData: false };
    deptHintScores.set(ds.departmentId, {
      score: Math.max(prev.score, hintScore),
      hasData: prev.hasData || ds.hasData,
    });
    if (hintScore > topHintScore) topHintScore = hintScore;
  }

  if (topHintScore > 0) {
    const topHintedHasData = Array.from(deptHintScores.values()).some(
      (entry) => entry.score === topHintScore && entry.hasData,
    );
    if (!topHintedHasData) return null;
  }

  let best = null;
  let bestScore = -1;

  for (const ds of populated) {
    let score = 0;
    const explicitDept = EXPLICIT_DEPT_NAME_PATTERNS.find((e) => e.id === ds.departmentId);
    if (explicitDept && explicitDept.regex.test(combinedQuestion)) {
      score += 12;
    }
    const hint = DEPARTMENT_HINTS.find((h) => h.id === ds.departmentId);
    if (hint) {
      for (const pat of hint.patterns) {
        if (pat.test(combinedQuestion)) score += 3;
      }
    }
    for (const f of ds.fields || []) {
      const words = f.name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
      for (const w of words) {
        if (new RegExp(`\\b${w}\\b`, 'i').test(qLower)) score += 2;
      }
      for (const sv of f.sampleValues || []) {
        const normSv = normalizeSmartText(sv);
        if (
          normSv.length >= 3 &&
          new RegExp(`\\b${normSv.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(qNorm)
        ) {
          score += 4;
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = ds;
    }
  }

  return bestScore > 0 ? best : null;
}

function formatNum(val) {
  return Number(val || 0).toLocaleString('en-US');
}

function formatMetricLine(fieldName, m) {
  if (!m || m.populatedCount === 0) return `${fieldName}: no numeric values recorded`;
  const prefix = m.currency ? `${m.currency} ` : '';
  if (m.nonSummableKind === 'identifier_or_code') {
    return `${fieldName}: identifier/code across ${formatNum(m.populatedCount)} records (not summed)`;
  }
  if (m.nonSummableKind === 'unit_price_or_ratio') {
    return `${fieldName}: avg ${prefix}${formatNum(m.average)}, min ${prefix}${formatNum(m.min)}, max ${prefix}${formatNum(m.max)} (ratio/unit rate — not summed)`;
  }
  if (m.nonSummableKind === 'entity_level_balance') {
    const distinctTotal =
      typeof m.distinctEntitySum === 'number' ? formatNum(m.distinctEntitySum) : 'N/A';
    return `${fieldName}: distinct-entity total ${prefix}${distinctTotal} across ${formatNum(m.distinctEntityCount || m.populatedCount)} entities (line-item sum suppressed to prevent repeated balance double-counting)`;
  }
  if (m.multiCurrency && Array.isArray(m.totalsByCurrency)) {
    const parts = m.totalsByCurrency.map(
      (c) => `${c.currency} ${formatNum(c.sum)} (avg ${formatNum(c.average)}, min ${formatNum(c.min)}, max ${formatNum(c.max)})`,
    );
    return `${fieldName}: ${parts.join('; ')}`;
  }
  return `${fieldName}: total ${prefix}${formatNum(m.sum)} (avg ${prefix}${formatNum(m.average)}, min ${prefix}${formatNum(m.min)}, max ${prefix}${formatNum(m.max)})`;
}

export function formatDynamicQueryResultText(res) {
  if (!res?.hasData || res.matchedRecords === 0) {
    return (
      res?.message ||
      `No matching records were found in ${res?.departmentName || 'the selected department'}.`
    );
  }

  const lines = [];
  const countLabel =
    res.distinctField && typeof res.distinctCount === 'number'
      ? `**${res.distinctCount.toLocaleString()}** distinct ${res.distinctField} across **${res.matchedRecords.toLocaleString()}** matching record(s)`
      : `**${res.matchedRecords.toLocaleString()}** matching record(s)`;

  const scopeParts = [];
  if (res.dateRange && res.dateRange !== 'all') {
    scopeParts.push(`date window ${res.dateRange} using ${res.dateFieldUsed}`);
  } else if (res.earliestMatchedDate && res.latestMatchedDate) {
    scopeParts.push(
      `covering ${res.earliestMatchedDate} to ${res.latestMatchedDate} (${res.dateFieldUsed})`,
    );
  }
  if (res.sourceFilename) {
    scopeParts.push(`source: ${res.sourceFilename}`);
  }

  lines.push(
    `In ${res.departmentName}, there are ${countLabel}${scopeParts.length ? ` (${scopeParts.join('; ')})` : ''}.`,
  );

  if (typeof res.canceledMatchedRecords === 'number' && res.canceledMatchedRecords > 0) {
    lines.push(
      `- Active vs. canceled: **${res.activeMatchedRecords.toLocaleString()}** active and **${res.canceledMatchedRecords.toLocaleString()}** canceled (\`Canceled = Y\`).`,
    );
  }

  for (const [mField, mVal] of Object.entries(res.metrics || {})) {
    lines.push(`- ${formatMetricLine(mField, mVal)}`);
  }

  if (res.autoDistinctSummary && !res.distinctField) {
    const distinctRows =
      res.autoDistinctSummary.rowCount ??
      res.autoDistinctSummary.populatedCount ??
      res.matchedRecords ??
      0;
    lines.push(
      `- Distinct ${res.autoDistinctSummary.field}: **${Number(res.autoDistinctSummary.distinctCount || 0).toLocaleString()}** (across ${Number(distinctRows).toLocaleString()} matching records).`,
    );
  }
  if (res.unitSummary?.hasMixedUnits && res.unitSummary?.unitNote) {
    lines.push(`- Packaging units note: ${res.unitSummary.unitNote}`);
  }

  if (Array.isArray(res.groups) && res.groups.length > 0) {
    lines.push('');
    const groupHeader = res.groupByFields?.join(' / ') || 'Group';
    const hasDistinct = res.distinctField && res.groups.some((g) => g.distinctCount !== undefined);
    if (hasDistinct) {
      lines.push(`| ${groupHeader} | Distinct ${res.distinctField} | Records |`);
      lines.push('| --- | --- | --- |');
      for (const g of res.groups) {
        lines.push(`| ${g.group} | ${g.distinctCount.toLocaleString()} | ${g.recordCount.toLocaleString()} |`);
      }
    } else {
      lines.push(`| ${groupHeader} | Records |`);
      lines.push('| --- | --- |');
      for (const g of res.groups) {
        lines.push(`| ${g.group} | ${g.recordCount.toLocaleString()} |`);
      }
    }
    if (res.truncated) {
      lines.push(
        `\n_Showing top ${res.groups.length} of ${res.totalDistinctGroups} distinct groups._`,
      );
    }
  }

  if (Array.isArray(res.timeline) && res.timeline.length > 0) {
    lines.push('');
    lines.push('| Period | Records |');
    lines.push('| --- | --- |');
    for (const t of res.timeline.slice(-12)) {
      lines.push(`| ${t.period} | ${t.recordCount.toLocaleString()} |`);
    }
  }

  return lines.join('\n');
}

const SCHEMA_ONLY_TOOLS = new Set([
  'discover_available_datasets',
  'get_department_schema',
]);

function formatCurrencyTotalsList(totalsByCurrency = []) {
  if (!Array.isArray(totalsByCurrency) || totalsByCurrency.length === 0) return 'No monetary values recorded';
  return totalsByCurrency
    .map((c) => {
      const amt = c.activeInvoiceValueExcludingCanceled ?? c.totalAmount ?? c.sum ?? 0;
      return `${c.currency} ${formatNum(amt)}`;
    })
    .join('; ');
}

function formatSingleToolOutput(name, r) {
  if (name === 'query_department_records') {
    return formatDynamicQueryResultText(r);
  }
  if (name === 'search_knowledge_documents' && Array.isArray(r.results)) {
    if (r.results.length === 0) {
      return 'No matching passages were found in the uploaded Knowledge Base documents.';
    }
    return r.results
      .slice(0, 4)
      .map(
        (hit) =>
          `- **${hit.documentName}** (${hit.sectionLabel}): ${hit.text.slice(0, 320)}${hit.text.length > 320 ? '...' : ''}`,
      )
      .join('\n');
  }
  if (name === 'list_knowledge_documents') {
    if (!Array.isArray(r.documents) || r.documents.length === 0) {
      return 'No uploaded documents are currently available in the Knowledge Base.';
    }
    return [
      `Available Knowledge Base documents (${r.documents.length}):`,
      ...r.documents.slice(0, 15).map((d) => `- **${d.documentName}** (${d.fileType.toUpperCase()}, ${d.departmentId})`),
    ].join('\n');
  }
  if (name === 'discover_available_datasets') {
    const active = (r.datasets || []).filter((d) => d.hasData);
    const kb = r.knowledgeCsvDocuments || [];
    const lines = [
      `Permitted datasets with live records (${active.length} of ${r.permittedDepartmentCount || 0} departments):`,
      ...active.map((d) => `- **${d.departmentName}**: ${formatNum(d.recordCount)} records`),
    ];
    if (kb.length > 0) {
      lines.push(`Knowledge Base CSV datasets (${kb.length}):`);
      kb.forEach((k) => lines.push(`- **${k.originalFilename}**: ${formatNum(k.recordCount)} rows`));
    }
    return lines.join('\n');
  }
  if (name === 'get_company_wide_summary') {
    const lines = [
      `Across ${r.permittedDepartmentCount} permitted departments, ${r.departmentsWithDataCount} currently have data totaling **${formatNum(r.totalRecords)}** records.`,
      '',
      '| Department | Records | Key Total |',
      '| --- | --- | --- |',
      ...(r.departments || []).map((d) => {
        let amtText = d.hasData ? 'Active' : 'No data';
        if (d.amountSummary?.multiCurrency) {
          amtText = formatCurrencyTotalsList(d.amountSummary.totalsByCurrency);
        } else if (typeof d.amountSummary?.totalAmount === 'number') {
          amtText = `${d.amountSummary.currency ? `${d.amountSummary.currency} ` : ''}${formatNum(d.amountSummary.totalAmount)}`;
        } else if (d.valuation && !d.valuation.valuationConfirmed) {
          amtText = 'Valuation unconfirmed';
        }
        return `| ${d.departmentName} | ${formatNum(d.recordCount)} | ${amtText} |`;
      }),
    ];
    return lines.join('\n');
  }
  if (name === 'get_department_record_counts') {
    return [
      `Total records across permitted departments: **${formatNum(r.totalRecords)}**.`,
      ...(r.departments || []).map(
        (d) => `- **${d.name}**: ${formatNum(d.recordCount)} records${d.hasData ? '' : ' (no data uploaded)'}`,
      ),
    ].join('\n');
  }
  if (
    name === 'get_department_summary' ||
    name === 'get_logistics_summary' ||
    name === 'get_finance_summary' ||
    name === 'get_hr_workforce_summary'
  ) {
    if (!r.hasData || r.recordCount === 0) {
      return r.message || `No records are currently uploaded for ${r.departmentName || 'this department'}.`;
    }
    const amtText = r.amountSummary?.multiCurrency
      ? formatCurrencyTotalsList(r.amountSummary.totalsByCurrency)
      : typeof r.amountSummary?.totalAmount === 'number'
        ? `${r.amountSummary.currency ? `${r.amountSummary.currency} ` : ''}${formatNum(r.amountSummary.totalAmount)}`
        : null;
    return [
      `**${r.departmentName}** has **${formatNum(r.recordCount)}** records${r.totalProductQuantity !== undefined ? ` and **${formatNum(r.totalProductQuantity)}** units` : ''}${amtText ? `, totaling **${amtText}**` : ''}.`,
    ].join('\n');
  }
  if (name === 'get_sales_summary') {
    const curPrefix = r.currency ? `${r.currency} ` : '';
    return `Sales has **${formatNum(r.totalRecords)}** line items across **${formatNum(r.distinctDocumentCount)}** orders, totaling ${curPrefix}${formatNum(r.rawRowTotalSum)} (${formatNum(r.totalProductQuantity)} units).`;
  }
  if (name === 'get_sales_by_zone' && Array.isArray(r.zones)) {
    const cur = r.currency ? `${r.currency} ` : '';
    return [
      `Sales by Zone (${formatNum(r.totalRecords)} line items, ${formatNum(r.distinctDocumentCount)} orders):`,
      '',
      '| Zone | Orders | Quantity | Amount |',
      '| --- | --- | --- | --- |',
      ...r.zones.map(
        (z) => `| ${z.zone} | ${formatNum(z.distinctDocumentCount)} | ${formatNum(z.totalProductQuantity)} | ${cur}${formatNum(z.rawRowTotalSum)} |`,
      ),
    ].join('\n');
  }
  if (name === 'get_sales_by_customer_type' && Array.isArray(r.customerTypes)) {
    const cur = r.currency ? `${r.currency} ` : '';
    return [
      `Sales by ${r.field || 'Customer Type'}:`,
      '',
      '| Segment | Orders | Quantity | Amount |',
      '| --- | --- | --- | --- |',
      ...r.customerTypes.map(
        (c) => `| ${c.customerType} | ${formatNum(c.distinctDocumentCount)} | ${formatNum(c.totalProductQuantity)} | ${cur}${formatNum(c.rawRowTotalSum)} |`,
      ),
    ].join('\n');
  }
  if (name === 'get_sales_top_products' && Array.isArray(r.products)) {
    const cur = r.currency ? `${r.currency} ` : '';
    return [
      `Top Sales Products (${r.field || r.groupBy}):`,
      '',
      '| Product | Orders | Quantity | Amount |',
      '| --- | --- | --- | --- |',
      ...r.products.map(
        (p) => `| ${p.product} | ${formatNum(p.distinctDocumentCount)} | ${formatNum(p.totalProductQuantity)} | ${cur}${formatNum(p.rawRowTotalSum)} |`,
      ),
    ].join('\n');
  }
  if (name === 'get_sales_top_customers' && Array.isArray(r.customers)) {
    const cur = r.currency ? `${r.currency} ` : '';
    return [
      `Top Sales Customers (${formatNum(r.distinctCustomerCount)} distinct customers):`,
      '',
      '| Customer | Zone | Orders | Amount |',
      '| --- | --- | --- | --- |',
      ...r.customers.map(
        (c) => `| ${c.customerName} | ${c.zone} | ${formatNum(c.distinctDocumentCount)} | ${cur}${formatNum(c.rawRowTotalSum)} |`,
      ),
    ].join('\n');
  }
  if (name === 'get_sales_employee_summary' && Array.isArray(r.employees)) {
    const cur = r.currency ? `${r.currency} ` : '';
    return [
      `Sales Employee Summary (${formatNum(r.distinctEmployeeCount)} employees):`,
      '',
      '| Employee | Orders | Quantity | Amount |',
      '| --- | --- | --- | --- |',
      ...r.employees.map(
        (e) => `| ${e.salesEmployeeName} | ${formatNum(e.distinctDocumentCount)} | ${formatNum(e.totalProductQuantity)} | ${cur}${formatNum(e.rawRowTotalSum)} |`,
      ),
    ].join('\n');
  }
  if (name === 'get_inventory_summary') {
    const valText = r.valuation?.valuationConfirmed
      ? `verified stock value ${r.valuation.currency ? `${r.valuation.currency} ` : ''}${formatNum(r.valuation.totalValue)}`
      : r.valuation?.description || 'stock valuation could not be confirmed';
    return `Inventory holds **${formatNum(r.totalProductQuantity)}** units across **${formatNum(r.totalRecords)}** records (${valText}).`;
  }
  if (name === 'get_inventory_breakdown' && Array.isArray(r.breakdown)) {
    const cur = r.currency ? `${r.currency} ` : '';
    return [
      `Inventory breakdown by ${r.field || r.groupBy}:`,
      '',
      `| ${r.field || 'Group'} | Records | Quantity |${r.valuationConfirmed ? ' Value |' : ''}`,
      `| --- | --- | --- |${r.valuationConfirmed ? ' --- |' : ''}`,
      ...r.breakdown.map(
        (b) => `| ${b.group} | ${formatNum(b.recordCount)} | ${formatNum(b.totalProductQuantity)} |${r.valuationConfirmed ? ` ${cur}${formatNum(b.totalValue)} |` : ''}`,
      ),
    ].join('\n');
  }
  if (name === 'get_import_container_count') {
    return `Imports contains **${formatNum(r.totalRecords)}** rows (**${formatNum(r.activeRecordsCount)}** active, **${formatNum(r.canceledRecordsCount)}** canceled), with **${formatNum(r.distinctReferenceCountAll)}** distinct references (**${formatNum(r.distinctReferenceCountActive)}** active) and **${formatNum(r.strictIsoContainerCountActive)}** strict ISO active container IDs.`;
  }
  if (name === 'get_import_financial_summary' && Array.isArray(r.totalsByCurrency)) {
    return [
      `Imports financial summary across **${formatNum(r.totalRecords)}** records (**${formatNum(r.activeRecordsCount)}** active, **${formatNum(r.canceledRecordsCount)}** canceled):`,
      ...r.totalsByCurrency.map(
        (c) =>
          `- **${c.currency}**: ${formatNum(c.activeRecords)} active (${formatNum(c.canceledRecords)} canceled), active invoice value ${formatNum(c.activeInvoiceValueExcludingCanceled)} (total including canceled: ${formatNum(c.totalInvoiceValue)})${c.completenessNote ? ` — ${c.completenessNote}` : ''}`,
      ),
    ].join('\n');
  }
  if (name === 'get_import_document_status_summary' && Array.isArray(r.statuses)) {
    return [
      `Imports status summary (${formatNum(r.activeRecordsCount)} active, ${formatNum(r.canceledRecordsCount)} canceled):`,
      ...r.statuses.map((s) => `- Status **${s.code}**: ${formatNum(s.count)} total (${formatNum(s.activeCount)} active, ${formatNum(s.canceledCount)} canceled)`),
    ].join('\n');
  }
  if (name === 'get_import_shipment_breakdown' && Array.isArray(r.breakdown)) {
    return [
      `Imports breakdown by ${r.field} (${formatNum(r.totalRecords)} records):`,
      '',
      `| ${r.field} | Active | Canceled | Active Order Qty |`,
      '| --- | --- | --- | --- |',
      ...r.breakdown.map(
        (g) => `| ${g.group} | ${formatNum(g.activeRecordCount)} | ${formatNum(g.canceledRecordCount)} | ${formatNum(g.activeOrderQuantityExcludingCanceled)} |`,
      ),
    ].join('\n');
  }
  if (name === 'get_import_data_quality') {
    const warnings = Array.isArray(r.warnings) ? r.warnings : [];
    return [
      `Imports Data Quality Audit (${formatNum(r.rowCounts?.totalRecords)} records: ${formatNum(r.rowCounts?.activeRecordsCount)} active, ${formatNum(r.rowCounts?.canceledRecordsCount)} canceled):`,
      ...warnings.map((w) => `- ${w}`),
    ].join('\n');
  }
  if (name === 'analyze_department_data' && Array.isArray(r.groups)) {
    return [
      `${r.departmentName} grouped by ${r.groupByField} (${formatNum(r.totalRecords)} records):`,
      '',
      `| ${r.groupByField} | Records | Quantity |`,
      '| --- | --- | --- |',
      ...r.groups.map((g) => `| ${g.group} | ${formatNum(g.recordCount)} | ${formatNum(g.totalQuantity)} |`),
    ].join('\n');
  }
  if (name === 'compare_department_periods') {
    return `${r.departmentName} comparison (${r.currentPeriod?.startDate} to ${r.currentPeriod?.endDate} vs ${r.previousPeriod?.startDate} to ${r.previousPeriod?.endDate}): ${formatNum(r.currentPeriod?.recordCount)} vs ${formatNum(r.previousPeriod?.recordCount)} records, quantity ${formatNum(r.currentPeriod?.totalQuantity)} vs ${formatNum(r.previousPeriod?.totalQuantity)}.`;
  }
  if (name === 'get_department_trends' && Array.isArray(r.timeline)) {
    return [
      `${r.departmentName} ${r.granularity} trends (${formatNum(r.totalRecords)} records):`,
      '',
      '| Period | Records | Quantity |',
      '| --- | --- | --- |',
      ...r.timeline.slice(-12).map((t) => `| ${t.period} | ${formatNum(t.recordCount)} | ${formatNum(t.totalQuantity)} |`),
    ].join('\n');
  }
  if (name === 'search_department_records' && Array.isArray(r.departments)) {
    if (r.departments.length === 0) {
      return `No matching records found for "${r.query}".`;
    }
    return r.departments
      .map(
        (d) =>
          `- **${d.departmentName}**: ${formatNum(d.matchedRecords)} matching records${d.totalQuantity !== null ? `, ${formatNum(d.totalQuantity)} units` : ''}`,
      )
      .join('\n');
  }

  return r?.message || 'Live business data was retrieved, but could not be summarized automatically.';
}

export function formatToolOutputsFallback(executedTools = [], failureNote = '') {
  const successful = executedTools.filter(
    (t) => t?.result && t.result.supported !== false && !t.result.error,
  );
  const failed = executedTools.filter(
    (t) => !t?.result || t.result.supported === false || t.result.error,
  );

  if (successful.length === 0) {
    return null;
  }

  // If Gemini only ran schema/discovery before failing, let the NL query fallback answer the user's actual question
  const hasSubstantiveTool = successful.some((t) => !SCHEMA_ONLY_TOOLS.has(t.name));
  if (!hasSubstantiveTool) {
    return null;
  }

  const sections = [];
  for (const item of successful) {
    if (SCHEMA_ONLY_TOOLS.has(item.name)) continue;
    sections.push(formatSingleToolOutput(item.name, item.result));
  }

  if (failed.length > 0) {
    const errNotes = failed
      .map((f) => `${f.name}: ${f.result?.error || 'unavailable'}`)
      .join('; ');
    sections.push(`\n_Partial limitation: some lookups could not complete (${errNotes})._`);
  }

  if (failureNote) {
    sections.push(`\n_${failureNote}_`);
  }

  return sections.join('\n\n');
}

/**
 * Deterministic direct-database & RAG fallback when the LLM provider is unavailable,
 * rate-limited, timed out, or unconfigured. Never throws generic 500s for data queries.
 */
export async function answerQuestionFromDatabaseFallback({
  message,
  history = [],
  user,
  notice = '',
} = {}) {
  const combinedQuestion = buildEffectiveQuestionContext(message, history);
  const dateParams = extractDateHintFromQuestion(combinedQuestion);
  const toolsUsed = [];
  const sources = [];

  try {
    const discovery = await discoverAvailableDatasets({ user });
    toolsUsed.push({
      name: 'discover_available_datasets',
      authorized: true,
      supported: true,
    });

    const allCandidates = [
      ...(discovery.datasets || []),
      ...(discovery.knowledgeCsvDocuments || []),
    ];
    const targetDataset = chooseBestDepartment(allCandidates, combinedQuestion);
    const asksAboutDocs =
      /\b(policy|policies|sop|manual|guide|guideline|document|pdf|docx|txt|contract|detention policy|knowledge base)\b/i.test(
        combinedQuestion,
      );

    // Multi-department side-by-side comparison (e.g., "Compare Sales and Inventory")
    // Require at least 2 explicitly named departments so phrases like "active vs canceled" or
    // "invoice values ... in imports" are never misrouted into a cross-department comparison.
    const matchedComparisonDepts = EXPLICIT_DEPT_NAME_PATTERNS.filter((e) =>
      e.regex.test(combinedQuestion),
    ).map((e) => e.id);
    if (
      matchedComparisonDepts.length >= 2 &&
      /\b(compare|vs\.?|versus|side\s*by\s*side|difference)\b/i.test(combinedQuestion)
    ) {
      const summaries = await Promise.all(
        matchedComparisonDepts.map((deptId) =>
          getDepartmentSummary({ user, departmentId: deptId, ...dateParams }).catch(() => null),
        ),
      );
      const valid = summaries.filter(Boolean);
      if (valid.length >= 2) {
        toolsUsed.push({
          name: 'get_department_summary',
          authorized: true,
          supported: true,
        });
        const rows = valid.map((s) => {
          const amtText = s.amountSummary?.multiCurrency
            ? s.amountSummary.totalsByCurrency
                .map((c) => `${c.currency} ${c.totalAmount.toLocaleString()}`)
                .join('; ')
            : typeof s.amountSummary?.totalAmount === 'number'
              ? `${s.amountSummary.currency || ''} ${s.amountSummary.totalAmount.toLocaleString()}`.trim()
              : 'N/A';
          const qtyText =
            typeof s.totalProductQuantity === 'number'
              ? `${s.totalProductQuantity.toLocaleString()}${s.unitSummary?.hasMixedUnits ? ' (mixed units)' : ''}`
              : 'N/A';
          return `| ${s.departmentName} | ${s.recordCount.toLocaleString()} | ${qtyText} | ${amtText} |`;
        });
        const table = [
          `Side-by-side comparison across ${valid.map((v) => v.departmentName).join(' and ')}:`,
          '',
          '| Department | Records | Total Quantity | Financial Total |',
          '| --- | --- | --- | --- |',
          ...rows,
        ].join('\n');
        return {
          reply: `${table}${notice ? `\n\n_${notice}_` : ''}`,
          model: 'database-query-engine',
          provider: 'direct-database-engine',
          degradedMode: true,
          toolsUsed,
          sources,
        };
      }
    }

    // Company-wide overview (evaluate before RAG doc fallback when targetDataset is null)
    if (
      /\b(company[\s-]*wide|all departments|overall summary|across departments|record counts?)\b/i.test(
        combinedQuestion,
      )
    ) {
      const summary = await getCompanyWideSummary({ user, ...dateParams });
      toolsUsed.push({
        name: 'get_company_wide_summary',
        authorized: true,
        supported: true,
      });
      const lines = [
        `Across your ${summary.permittedDepartmentCount} permitted departments, ${summary.departmentsWithDataCount} currently have data totaling **${summary.totalRecords.toLocaleString()}** records.`,
        '',
        '| Department | Records | Status |',
        '| --- | --- | --- |',
        ...summary.departments.map(
          (d) =>
            `| ${d.departmentName} | ${d.recordCount.toLocaleString()} | ${d.hasData ? 'Active data' : 'No data uploaded'} |`,
        ),
      ];
      return {
        reply: `${lines.join('\n')}${notice ? `\n\n_${notice}_` : ''}`,
        model: 'database-query-engine',
        provider: 'direct-database-engine',
        degradedMode: true,
        toolsUsed,
        sources,
      };
    }

    if (asksAboutDocs || !targetDataset) {
      const ragRes = await searchKnowledgeBase({
        query: combinedQuestion,
        user,
        limit: 5,
      });
      toolsUsed.push({
        name: 'search_knowledge_documents',
        authorized: true,
        supported: true,
      });
      for (const hit of ragRes.results || []) {
        sources.push({
          documentId: hit.documentId,
          documentName: hit.documentName,
          fileType: hit.fileType,
          pageNumber: hit.pageNumber ?? null,
          sectionLabel: hit.sectionLabel || '',
        });
      }
      if (ragRes.results?.length > 0 && (!targetDataset || asksAboutDocs)) {
        const docText = ragRes.results
          .map(
            (h) =>
              `- **${h.documentName}** (${h.sectionLabel}): ${h.text.slice(0, 350)}${h.text.length > 350 ? '...' : ''}`,
          )
          .join('\n');
        return {
          reply: `${docText}${notice ? `\n\n_${notice}_` : ''}`,
          model: 'database-query-engine',
          provider: 'direct-database-engine',
          degradedMode: true,
          toolsUsed,
          sources,
        };
      }
    }

    if (!targetDataset) {
      const counts = await getDepartmentRecordCounts({ user });
      const populatedNames = counts.departments
        .filter((d) => d.hasData)
        .map((d) => `${d.name} (${d.recordCount.toLocaleString()} records)`);
      const emptyNames = counts.departments
        .filter((d) => !d.hasData)
        .map((d) => d.name);
      return {
        reply:
          `I could not find a matching dataset or uploaded document for "${message}". ` +
          (populatedNames.length > 0
            ? `Currently available datasets: ${populatedNames.join(', ')}. `
            : '') +
          (emptyNames.length > 0
            ? `Departments with no uploaded CSV data yet: ${emptyNames.join(', ')}.`
            : ''),
        model: 'database-query-engine',
        provider: 'direct-database-engine',
        degradedMode: true,
        toolsUsed,
        sources,
      };
    }

    // Specialized Import data quality or financial/container shortcuts if specifically requested
    if (
      targetDataset.departmentId === 'import-procurement' &&
      /\b(quality|malformed|suspicious|anomal|historical date)\b/i.test(combinedQuestion)
    ) {
      const quality = await getImportDataQuality({ user, ...dateParams });
      toolsUsed.push({ name: 'get_import_data_quality', authorized: true, supported: true });
      return {
        reply: `Import Data Quality Audit (${quality.rowCounts.totalRecords.toLocaleString()} records: ${quality.rowCounts.activeRecordsCount.toLocaleString()} active, ${quality.rowCounts.canceledRecordsCount.toLocaleString()} canceled):\n${quality.warnings.map((w) => `- ${w}`).join('\n')}${notice ? `\n\n_${notice}_` : ''}`,
        model: 'database-query-engine',
        provider: 'direct-database-engine',
        degradedMode: true,
        toolsUsed,
        sources,
      };
    }

    // General-purpose dynamic query engine on the matched dataset
    const filters = await detectFilterMatchesInDataset(targetDataset, combinedQuestion);
    const groupBy = chooseGroupByFields(targetDataset, combinedQuestion, filters);
    const distinctField = chooseDistinctField(targetDataset, combinedQuestion);
    const metricFields = chooseMetricFields(targetDataset, combinedQuestion);
    const trendGranularity = /\bmonthly|by month|month[\s-]*wise\b/i.test(combinedQuestion)
      ? 'month'
      : /\bdaily|by day\b/i.test(combinedQuestion)
        ? 'day'
        : '';

    const queryResult = await queryDepartmentAnalytics({
      user,
      departmentId:
        targetDataset.sourceType === 'knowledge_csv' ? '' : targetDataset.departmentId,
      documentId:
        targetDataset.sourceType === 'knowledge_csv' ? targetDataset.documentId : '',
      filters,
      groupBy,
      distinctField,
      metricFields,
      sortBy: distinctField ? 'distinctCount' : 'recordCount',
      trendGranularity,
      ...dateParams,
      limit: 25,
    });
    toolsUsed.push({
      name: 'query_department_records',
      authorized: true,
      supported: true,
    });

    // Preserve specialized Import/Inventory/Sales safety context when applicable
    if (
      targetDataset.departmentId === 'import-procurement' &&
      filters.length === 0 &&
      groupBy.length === 0 &&
      /\bcontainers?\b/i.test(combinedQuestion)
    ) {
      const cont = await getImportContainerCount({ user, ...dateParams });
      toolsUsed.push({ name: 'get_import_container_count', authorized: true, supported: true });
      return {
        reply:
          `Imports has **${cont.totalRecords.toLocaleString()}** total rows (**${cont.activeRecordsCount.toLocaleString()}** active, **${cont.canceledRecordsCount.toLocaleString()}** canceled). Distinct \`Customer/Vendor Ref. No.\` count is **${cont.distinctReferenceCountAll.toLocaleString()}** (**${cont.distinctReferenceCountActive.toLocaleString()}** active), while strict ISO-6346 container IDs total **${cont.strictIsoContainerCountAll.toLocaleString()}** (**${cont.strictIsoContainerCountActive.toLocaleString()}** active). ${cont.dataQualityWarnings.join(' ')}${notice ? `\n\n_${notice}_` : ''}`,
        model: 'database-query-engine',
        provider: 'direct-database-engine',
        degradedMode: true,
        toolsUsed,
        sources,
      };
    }

    if (
      targetDataset.departmentId === 'import-procurement' &&
      filters.length === 0 &&
      groupBy.length === 0 &&
      /\b(invoice|duty|financial|currency)\b/i.test(combinedQuestion)
    ) {
      const fin = await getImportFinancialSummary({ user, ...dateParams });
      toolsUsed.push({ name: 'get_import_financial_summary', authorized: true, supported: true });
      const curLines = fin.totalsByCurrency.map(
        (c) =>
          `- **${c.currency}**: ${c.totalRecords.toLocaleString()} records (${c.activeRecords.toLocaleString()} active, ${c.canceledRecords.toLocaleString()} canceled), invoice value ${c.totalInvoiceValue.toLocaleString()} (active: ${c.activeInvoiceValueExcludingCanceled.toLocaleString()})${c.completenessNote ? ` — ${c.completenessNote}` : ''}`,
      );
      return {
        reply: `Imports financial summary across **${fin.totalRecords.toLocaleString()}** records:\n${curLines.join('\n')}${notice ? `\n\n_${notice}_` : ''}`,
        model: 'database-query-engine',
        provider: 'direct-database-engine',
        degradedMode: true,
        toolsUsed,
        sources,
      };
    }

    if (
      targetDataset.departmentId === 'import-procurement' &&
      filters.length === 0 &&
      groupBy.length === 1 &&
      ['COUNTRY OF ORIGIN', 'PORT', 'Product_Cat', 'Shipping Line', 'Variety'].includes(groupBy[0])
    ) {
      const mapGroup = {
        'COUNTRY OF ORIGIN': 'origin',
        PORT: 'port',
        Product_Cat: 'category',
        'Shipping Line': 'shipping_line',
        Variety: 'variety',
      }[groupBy[0]];
      const brk = await getImportShipmentBreakdown({
        user,
        groupBy: mapGroup,
        ...dateParams,
        limit: 15,
      });
      toolsUsed.push({ name: 'get_import_shipment_breakdown', authorized: true, supported: true });
      const rowsTxt = brk.breakdown
        .map(
          (g) =>
            `| ${g.group} | ${g.activeRecordCount.toLocaleString()} | ${g.canceledRecordCount.toLocaleString()} | ${g.activeOrderQuantityExcludingCanceled.toLocaleString()} |`,
        )
        .join('\n');
      const warnTxt = brk.dataQualityWarnings?.length
        ? `\n\nData quality notes: ${brk.dataQualityWarnings.join(' ')}`
        : '';
      return {
        reply: `Imports breakdown by ${brk.field} (${brk.totalRecords.toLocaleString()} records):\n\n| ${brk.field} | Active | Canceled | Active Order Qty |\n| --- | --- | --- | --- |\n${rowsTxt}${warnTxt}${notice ? `\n\n_${notice}_` : ''}`,
        model: 'database-query-engine',
        provider: 'direct-database-engine',
        degradedMode: true,
        toolsUsed,
        sources,
      };
    }

    if (
      targetDataset.departmentId === 'inventory' &&
      filters.length === 0 &&
      groupBy.length === 0 &&
      /\bvalu/i.test(combinedQuestion)
    ) {
      const inv = await getInventorySummary({ user, ...dateParams });
      toolsUsed.push({ name: 'get_inventory_summary', authorized: true, supported: true });
      const valLine = inv.valuation.valuationConfirmed
        ? `Verified stock value is **${inv.valuation.currency || ''} ${inv.valuation.totalValue.toLocaleString()}** across ${inv.totalProductQuantity.toLocaleString()} units.`
        : `${inv.valuation.description} Verified stock quantity is **${inv.totalProductQuantity.toLocaleString()}** units across ${inv.totalRecords.toLocaleString()} records.`;
      return {
        reply: `${valLine}${notice ? `\n\n_${notice}_` : ''}`,
        model: 'database-query-engine',
        provider: 'direct-database-engine',
        degradedMode: true,
        toolsUsed,
        sources,
      };
    }

    if (
      targetDataset.departmentId === 'sales' &&
      filters.length === 0 &&
      /\b(?:sales?\s*employees?|salespersons?|sales\s*reps?)\b/i.test(combinedQuestion)
    ) {
      const emp = await getSalesEmployeeSummary({ user, ...dateParams, limit: 10 });
      toolsUsed.push({ name: 'get_sales_employee_summary', authorized: true, supported: true });
      const empRows = emp.employees
        .map(
          (e) =>
            `| ${e.salesEmployeeName}${e.branchOrLocation ? ` (${e.branchOrLocation})` : ''} | ${e.distinctDocumentCount.toLocaleString()} | ${e.recordCount.toLocaleString()} | ${emp.currency || ''} ${e.rawRowTotalSum.toLocaleString()} |`,
        )
        .join('\n');
      const unitNote = emp.unitSummary?.hasMixedUnits ? `\n\n${emp.unitSummary.unitNote}` : '';
      return {
        reply: `Top Sales Employees (using \`${emp.employeeNameField}\`) across **${emp.totalRecords.toLocaleString()}** records:\n\n| Sales Employee | Orders | Records | Revenue |\n| --- | --- | --- | --- |\n${empRows}${unitNote}${notice ? `\n\n_${notice}_` : ''}`,
        model: 'database-query-engine',
        provider: 'direct-database-engine',
        degradedMode: true,
        toolsUsed,
        sources,
      };
    }

    if (
      targetDataset.departmentId === 'sales' &&
      filters.length === 0 &&
      /\b(?:top\s+customers?|customers?\s+by\s+sales|best\s+customers?)\b/i.test(combinedQuestion)
    ) {
      const cust = await getTopCustomersBySales({ user, ...dateParams, limit: 10 });
      toolsUsed.push({ name: 'get_top_customers_by_sales', authorized: true, supported: true });
      const custRows = cust.customers
        .map(
          (c) =>
            `| ${c.customerName} | ${c.distinctDocumentCount.toLocaleString()} | ${c.recordCount.toLocaleString()} | ${cust.currency || ''} ${c.rawRowTotalSum.toLocaleString()} |`,
        )
        .join('\n');
      return {
        reply: `Top Sales Customers (**${cust.distinctCustomerCount.toLocaleString()}** distinct accounts across **${cust.totalRecords.toLocaleString()}** records):\n\n| Customer | Orders | Records | Revenue |\n| --- | --- | --- | --- |\n${custRows}${notice ? `\n\n_${notice}_` : ''}`,
        model: 'database-query-engine',
        provider: 'direct-database-engine',
        degradedMode: true,
        toolsUsed,
        sources,
      };
    }

    if (
      targetDataset.departmentId === 'sales' &&
      filters.length === 0 &&
      groupBy.length === 0 &&
      metricFields.every((f) => /^(?:row\s*total|quantity)$/i.test(f)) &&
      !/\b(account\s*balance|credit\s*limit)\b/i.test(combinedQuestion)
    ) {
      const s = await getSalesSummary({ user, ...dateParams });
      toolsUsed.push({ name: 'get_sales_summary', authorized: true, supported: true });
      const unitNote = s.unitSummary?.hasMixedUnits ? ` (${s.unitSummary.unitNote})` : '';
      return {
        reply: `Sales recorded **${s.currency || ''} ${s.rawRowTotalSum.toLocaleString()}** across **${s.distinctDocumentCount.toLocaleString()}** orders (${s.totalRecords.toLocaleString()} line items) and **${s.totalProductQuantity.toLocaleString()}** ${s.unitSummary?.hasMixedUnits ? 'mixed packaging units' : s.unitSummary?.primaryUnit || 'units'}${unitNote}.${notice ? `\n\n_${notice}_` : ''}`,
        model: 'database-query-engine',
        provider: 'direct-database-engine',
        degradedMode: true,
        toolsUsed,
        sources,
      };
    }

    return {
      reply: `${formatDynamicQueryResultText(queryResult)}${notice ? `\n\n_${notice}_` : ''}`,
      model: 'database-query-engine',
      provider: 'direct-database-engine',
      degradedMode: true,
      toolsUsed,
      sources,
    };
  } catch (err) {
    return {
      reply: `I checked your permitted datasets, but encountered a temporary data lookup limitation (${err?.message || 'database query unavailable'}). Please try again or narrow your question to a specific department.`,
      model: 'database-query-engine',
      provider: 'direct-database-engine',
      degradedMode: true,
      toolsUsed,
      sources,
    };
  }
}
