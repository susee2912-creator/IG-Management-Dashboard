import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { parse as parseCsvSync } from 'csv-parse/sync';
import mammoth from 'mammoth';
import mongoose from 'mongoose';
import { PDFParse } from 'pdf-parse';
import { APP_ENV, STORAGE_BASE_DIR } from '../config/env.js';
import { userHasDepartmentAccess } from '../middleware/auth.js';
import { KnowledgeChunk } from '../models/KnowledgeChunk.js';
import { KnowledgeDocument } from '../models/KnowledgeDocument.js';
import { recordAudit } from './auditService.js';

const KNOWLEDGE_STORAGE_DIR = path.join(STORAGE_BASE_DIR, 'knowledge-base');
const MAX_DOCUMENT_STORED_TEXT_CHARS = 2 * 1024 * 1024; // 2 MB text cap inside metadata doc
const CHUNK_TARGET_CHARS = 900;
const CHUNK_OVERLAP_CHARS = 150;
const CSV_ROWS_PER_CHUNK = 20;
const EMBEDDING_BATCH_SIZE = 20;
const DEFAULT_EMBEDDING_MODEL =
  process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001';

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have',
  'in', 'is', 'it', 'its', 'of', 'on', 'or', 'that', 'the', 'to', 'was', 'were',
  'will', 'with', 'this', 'these', 'those', 'what', 'which', 'who', 'whom', 'why',
  'how', 'when', 'where', 'can', 'could', 'should', 'would', 'may', 'might',
  'do', 'does', 'did', 'not', 'no', 'yes', 'all', 'any', 'our', 'your', 'their',
]);

let cachedEmbedClient = null;
let cachedEmbedKey = null;

function createHttpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function getGeminiApiKey() {
  const key = process.env.GEMINI_API_KEY;
  return typeof key === 'string' ? key.trim() : '';
}

function getEmbeddingClient(injectedClient = null) {
  if (injectedClient) return injectedClient;
  const key = getGeminiApiKey();
  if (!key) return null;
  if (!cachedEmbedClient || cachedEmbedKey !== key) {
    cachedEmbedClient = new GoogleGenAI({ apiKey: key });
    cachedEmbedKey = key;
  }
  return cachedEmbedClient;
}

export function detectKnowledgeFileType(originalFilename = '', mimeType = '') {
  const lower = String(originalFilename || '').trim().toLowerCase();
  const mime = String(mimeType || '').trim().toLowerCase();

  if (lower.endsWith('.pdf') || mime === 'application/pdf') return 'pdf';
  if (
    lower.endsWith('.docx') ||
    mime ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'docx';
  }
  if (lower.endsWith('.txt') || mime === 'text/plain') return 'txt';
  if (
    lower.endsWith('.csv') ||
    mime === 'text/csv' ||
    mime === 'application/csv' ||
    mime === 'application/vnd.ms-excel'
  ) {
    return 'csv';
  }
  return null;
}

export function getPermittedKnowledgeScopes(user) {
  if (!user) return [];
  if (user.role === 'super_admin') return null; // null => unrestricted
  const assigned = Array.isArray(user.assignedDepartments)
    ? user.assignedDepartments
    : [];
  if (assigned.includes('*')) return null;
  return Array.from(new Set(['general', ...assigned]));
}

export function userCanReadKnowledgeDoc(user, doc) {
  if (!user || !doc) return false;
  if (user.role === 'super_admin') return true;
  if (!doc.departmentId || doc.departmentId === 'general') return true;
  return userHasDepartmentAccess(user, doc.departmentId, 'read');
}

export function userCanWriteKnowledgeScope(user, departmentId = 'general') {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  if (user.role === 'senior_management') return false;
  const assigned = Array.isArray(user.assignedDepartments)
    ? user.assignedDepartments
    : [];
  if (assigned.includes('*')) return true;
  if (departmentId === 'general') return false;
  return userHasDepartmentAccess(user, departmentId, 'write');
}

export function userCanDeleteKnowledgeDoc(user, doc) {
  if (!user || !doc) return false;
  if (user.role === 'super_admin') return true;
  if (user.role === 'senior_management') return false;
  return (
    String(doc.uploadedBy) === String(user._id) &&
    userCanWriteKnowledgeScope(user, doc.departmentId || 'general')
  );
}

export function resolveUploadDepartmentScope(user, requestedDepartmentId) {
  const cleanRequested = String(requestedDepartmentId || '').trim();
  if (user.role === 'super_admin') {
    return cleanRequested || 'general';
  }
  const assigned = Array.isArray(user.assignedDepartments)
    ? user.assignedDepartments
    : [];
  if (assigned.includes('*')) {
    return cleanRequested || 'general';
  }
  if (!cleanRequested) {
    if (assigned.length === 1) return assigned[0];
    if (assigned.length > 1) return assigned[0];
    throw createHttpError(
      403,
      'You do not have write permission to upload knowledge documents.',
    );
  }
  if (!userCanWriteKnowledgeScope(user, cleanRequested)) {
    throw createHttpError(
      403,
      `You do not have permission to upload documents for scope "${cleanRequested}".`,
    );
  }
  return cleanRequested;
}

export async function preserveKnowledgeFile(originalFilename, buffer) {
  await fs.mkdir(KNOWLEDGE_STORAGE_DIR, { recursive: true });
  const safeName = path
    .basename(originalFilename || 'document.txt')
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  const storedFilename = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safeName}`;
  const storedPath = path.join(KNOWLEDGE_STORAGE_DIR, storedFilename);
  await fs.writeFile(storedPath, buffer);
  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
  return { storedFilename, storedPath, fileHash };
}

function normalizeWhitespace(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\0')
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function tokenizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[._-]+|[._-]+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function extractKeywords(text, limit = 60) {
  const counts = new Map();
  for (const tok of tokenizeText(text)) {
    counts.set(tok, (counts.get(tok) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([tok]) => tok);
}

function splitMarkdownOrProseIntoSections(rawText, defaultPrefix = 'Section') {
  const text = normalizeWhitespace(rawText);
  if (!text) return [];

  const lines = text.split('\n');
  const sections = [];
  let currentLabel = `${defaultPrefix} 1`;
  let currentLines = [];
  let sectionCounter = 0;

  const flush = () => {
    const content = normalizeWhitespace(currentLines.join('\n'));
    if (content) {
      sections.push({
        pageNumber: null,
        sectionLabel: currentLabel,
        text: content,
        isAtomic: false,
      });
    }
    currentLines = [];
  };

  for (const line of lines) {
    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      flush();
      sectionCounter += 1;
      const cleanHeading = headingMatch[1]
        .replace(/[*_`]/g, '')
        .trim()
        .slice(0, 120);
      currentLabel = cleanHeading
        ? `Section: ${cleanHeading}`
        : `${defaultPrefix} ${sectionCounter}`;
      continue;
    }
    currentLines.push(line);
  }
  flush();

  if (sections.length === 0) {
    return [
      {
        pageNumber: null,
        sectionLabel: `${defaultPrefix} 1`,
        text,
        isAtomic: false,
      },
    ];
  }
  return sections;
}

async function extractPdfSections(buffer) {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    const pages = Array.isArray(result?.pages) ? result.pages : [];
    const sections = [];
    for (const page of pages) {
      const clean = normalizeWhitespace(page?.text || '');
      if (!clean) continue;
      sections.push({
        pageNumber: page.num,
        sectionLabel: `Page ${page.num}`,
        text: clean,
        isAtomic: false,
      });
    }
    const fullText = normalizeWhitespace(
      sections.map((s) => `[${s.sectionLabel}]\n${s.text}`).join('\n\n'),
    );
    if (!fullText) {
      throw new Error(
        'No extractable text found in PDF (it may be scanned or image-only).',
      );
    }
    return {
      extractedText: fullText,
      pageCount: result?.total || sections.length,
      sections,
    };
  } finally {
    await parser.destroy().catch(() => {});
  }
}

async function extractDocxSections(buffer) {
  let rawText = '';
  try {
    const mdResult = await mammoth.convertToMarkdown({ buffer });
    rawText = mdResult?.value || '';
  } catch {
    rawText = '';
  }
  if (!normalizeWhitespace(rawText)) {
    const txtResult = await mammoth.extractRawText({ buffer });
    rawText = txtResult?.value || '';
  }
  const cleanText = normalizeWhitespace(rawText);
  if (!cleanText) {
    throw new Error('No extractable text found in DOCX document.');
  }
  const sections = splitMarkdownOrProseIntoSections(cleanText, 'Section');
  return {
    extractedText: cleanText,
    pageCount: null,
    sections,
  };
}

function extractTxtSections(buffer) {
  const cleanText = normalizeWhitespace(buffer.toString('utf8'));
  if (!cleanText) {
    throw new Error('The uploaded TXT file is empty.');
  }
  const sections = splitMarkdownOrProseIntoSections(cleanText, 'Section');
  return {
    extractedText: cleanText,
    pageCount: null,
    sections,
  };
}

function extractCsvSections(buffer) {
  const raw = buffer.toString('utf8');
  if (!raw.trim()) {
    throw new Error('The uploaded CSV file is empty.');
  }
  const rows = parseCsvSync(raw, {
    bom: true,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
  });
  if (!Array.isArray(rows) || rows.length < 2) {
    throw new Error('CSV must include a header row and at least one data row.');
  }

  const headers = rows[0].map((h, i) => String(h || '').trim() || `Column_${i + 1}`);
  const dataLines = [];
  for (let i = 1; i < rows.length; i += 1) {
    const cells = rows[i];
    if (!cells.some((c) => String(c || '').trim() !== '')) continue;
    const pairs = headers
      .map((h, idx) => {
        const val = cells[idx] !== undefined ? String(cells[idx]).trim() : '';
        return val !== '' ? `${h}: ${val}` : null;
      })
      .filter(Boolean);
    if (pairs.length > 0) {
      dataLines.push(`Row ${i}: ${pairs.join(' | ')}`);
    }
  }

  if (dataLines.length === 0) {
    throw new Error('CSV contains headers but no non-empty data rows.');
  }

  const sections = [];
  for (let i = 0; i < dataLines.length; i += CSV_ROWS_PER_CHUNK) {
    const slice = dataLines.slice(i, i + CSV_ROWS_PER_CHUNK);
    const startRow = i + 1;
    const endRow = i + slice.length;
    const sectionLabel = `Rows ${startRow}-${endRow}`;
    sections.push({
      pageNumber: null,
      sectionLabel,
      text: `Columns: ${headers.join(', ')}\n${slice.join('\n')}`,
      isAtomic: true,
    });
  }

  const extractedText = `Columns: ${headers.join(', ')}\n${dataLines.join('\n')}`;
  return {
    extractedText,
    pageCount: null,
    sections,
  };
}

export async function extractDocumentContent(buffer, fileType) {
  if (fileType === 'pdf') return extractPdfSections(buffer);
  if (fileType === 'docx') return extractDocxSections(buffer);
  if (fileType === 'txt') return extractTxtSections(buffer);
  if (fileType === 'csv') return extractCsvSections(buffer);
  throw new Error(`Unsupported file type: "${fileType}".`);
}

function splitLongTextWithOverlap(text, maxChars = CHUNK_TARGET_CHARS, overlapChars = CHUNK_OVERLAP_CHARS) {
  const clean = normalizeWhitespace(text);
  if (!clean) return [];
  if (clean.length <= maxChars + 150) return [clean];

  const parts = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(start + maxChars, clean.length);
    if (end < clean.length) {
      const paragraphBreak = clean.lastIndexOf('\n\n', end);
      const newlineBreak = clean.lastIndexOf('\n', end);
      const sentenceBreak = clean.lastIndexOf('. ', end);
      const spaceBreak = clean.lastIndexOf(' ', end);
      const threshold = start + Math.floor(maxChars * 0.55);
      if (paragraphBreak >= threshold) end = paragraphBreak;
      else if (newlineBreak >= threshold) end = newlineBreak;
      else if (sentenceBreak >= threshold) end = sentenceBreak + 1;
      else if (spaceBreak >= threshold) end = spaceBreak;
    }

    const chunkText = clean.slice(start, end).trim();
    if (chunkText) parts.push(chunkText);
    if (end >= clean.length) break;
    start = Math.max(end - overlapChars, start + 1);
  }
  return parts;
}

export function buildChunksFromSections(sections) {
  const chunks = [];
  let chunkIndex = 0;

  for (const sec of sections) {
    const pieces = sec.isAtomic
      ? [sec.text]
      : splitLongTextWithOverlap(sec.text);

    for (let p = 0; p < pieces.length; p += 1) {
      const text = pieces[p];
      const sectionLabel =
        pieces.length > 1 && !sec.isAtomic
          ? `${sec.sectionLabel} (Part ${p + 1}/${pieces.length})`
          : sec.sectionLabel;
      chunks.push({
        chunkIndex,
        pageNumber: sec.pageNumber ?? null,
        sectionLabel,
        text,
        keywords: extractKeywords(text),
        tokenEstimate: Math.ceil(text.length / 4),
      });
      chunkIndex += 1;
    }
  }

  return chunks;
}

async function generateEmbeddingsForTexts(texts, { embedClient = null } = {}) {
  if (!Array.isArray(texts) || texts.length === 0) {
    return { embeddings: [], model: '' };
  }
  const client = getEmbeddingClient(embedClient);
  if (!client || typeof client?.models?.embedContent !== 'function') {
    return { embeddings: [], model: '' };
  }

  const allVectors = [];
  const model = DEFAULT_EMBEDDING_MODEL;

  try {
    for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
      const batch = texts.slice(i, i + EMBEDDING_BATCH_SIZE);
      const response = await client.models.embedContent({
        model,
        contents: batch,
      });

      const batchEmbeddings = Array.isArray(response?.embeddings)
        ? response.embeddings.map((e) => e?.values).filter((v) => Array.isArray(v) && v.length > 0)
        : response?.embedding?.values
          ? [response.embedding.values]
          : [];

      if (batchEmbeddings.length !== batch.length) {
        return { embeddings: [], model: '' };
      }
      allVectors.push(...batchEmbeddings);
    }
    return { embeddings: allVectors, model };
  } catch {
    // Gracefully fall back to lexical hybrid retrieval when embeddings API is unavailable
    return { embeddings: [], model: '' };
  }
}

function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i += 1) {
    const a = vecA[i];
    const b = vecB[i];
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function processKnowledgeDocument(doc, buffer, { embedClient = null } = {}) {
  try {
    const { extractedText, pageCount, sections } = await extractDocumentContent(
      buffer,
      doc.fileType,
    );
    const chunkDrafts = buildChunksFromSections(sections);
    if (chunkDrafts.length === 0) {
      throw new Error('Document produced zero searchable chunks.');
    }

    const { embeddings, model } = await generateEmbeddingsForTexts(
      chunkDrafts.map((c) => c.text),
      { embedClient },
    );
    const hasEmbeddings = embeddings.length === chunkDrafts.length;

    await KnowledgeChunk.deleteMany({
      documentId: doc._id,
      environment: APP_ENV,
    });

    const chunkDocs = chunkDrafts.map((c, idx) => ({
      documentId: doc._id,
      environment: APP_ENV,
      departmentId: doc.departmentId,
      documentTitle: doc.title,
      fileType: doc.fileType,
      chunkIndex: c.chunkIndex,
      pageNumber: c.pageNumber,
      sectionLabel: c.sectionLabel,
      text: c.text,
      keywords: c.keywords,
      ...(hasEmbeddings ? { embedding: embeddings[idx] } : {}),
      tokenEstimate: c.tokenEstimate,
    }));

    await KnowledgeChunk.insertMany(chunkDocs, { ordered: true });

    const truncatedInDoc = extractedText.length > MAX_DOCUMENT_STORED_TEXT_CHARS;
    doc.status = 'ready';
    doc.errorMessage = '';
    doc.extractedText = truncatedInDoc
      ? extractedText.slice(0, MAX_DOCUMENT_STORED_TEXT_CHARS)
      : extractedText;
    doc.textTruncatedInDoc = truncatedInDoc;
    doc.pageCount = pageCount;
    doc.sectionCount = sections.length;
    doc.chunkCount = chunkDocs.length;
    doc.embeddingModel = hasEmbeddings ? model : '';
    doc.embeddingsGenerated = hasEmbeddings;
    doc.processedAt = new Date();
    await doc.save();

    return doc;
  } catch (err) {
    await KnowledgeChunk.deleteMany({
      documentId: doc._id,
      environment: APP_ENV,
    }).catch(() => {});

    doc.status = 'failed';
    doc.errorMessage = err?.message || 'Document processing failed.';
    doc.chunkCount = 0;
    doc.embeddingsGenerated = false;
    doc.processedAt = new Date();
    await doc.save();
    return doc;
  }
}

export async function uploadKnowledgeDocument({
  file,
  departmentId = '',
  title = '',
  user,
  embedClient = null,
} = {}) {
  if (!user) throw createHttpError(401, 'Authentication required.');
  if (!file || !file.buffer) {
    throw createHttpError(400, 'Please select a document file to upload.');
  }

  const fileType = detectKnowledgeFileType(file.originalname, file.mimetype);
  if (!fileType) {
    throw createHttpError(
      400,
      'Unsupported file format. Only PDF, DOCX, TXT, and CSV files are allowed.',
    );
  }

  const targetScope = resolveUploadDepartmentScope(user, departmentId);
  const preserved = await preserveKnowledgeFile(file.originalname, file.buffer);
  const cleanTitle =
    String(title || '').trim() || String(file.originalname || 'Untitled').trim();

  const doc = await KnowledgeDocument.create({
    environment: APP_ENV,
    departmentId: targetScope,
    title: cleanTitle.slice(0, 255),
    originalFilename: file.originalname,
    storedFilename: preserved.storedFilename,
    storedPath: preserved.storedPath,
    fileHash: preserved.fileHash,
    fileType,
    mimeType: file.mimetype || 'application/octet-stream',
    sizeBytes: file.size || file.buffer.length,
    status: 'processing',
    uploadedBy: user._id,
    uploadedByName: user.name,
    uploadedByEmail: user.email,
    uploadedByRole: user.role,
  });

  await processKnowledgeDocument(doc, file.buffer, { embedClient });

  await recordAudit({
    action: 'UPLOAD_KNOWLEDGE_DOC',
    departmentId: targetScope === 'general' ? null : targetScope,
    targetType: 'KnowledgeDocument',
    targetId: doc._id,
    summary: `Uploaded RAG document "${doc.originalFilename}" (${doc.fileType.toUpperCase()}, status: ${doc.status}, chunks: ${doc.chunkCount})`,
    details: {
      documentId: String(doc._id),
      originalFilename: doc.originalFilename,
      fileType: doc.fileType,
      departmentId: targetScope,
      status: doc.status,
      chunkCount: doc.chunkCount,
    },
    user,
  });

  return doc;
}

export async function retryKnowledgeDocument({
  documentId,
  user,
  embedClient = null,
} = {}) {
  if (!user) throw createHttpError(401, 'Authentication required.');
  if (!mongoose.isValidObjectId(documentId)) {
    throw createHttpError(400, 'Invalid document ID.');
  }

  const doc = await KnowledgeDocument.findOne({
    _id: documentId,
    environment: APP_ENV,
  });
  if (!doc) {
    throw createHttpError(404, 'Knowledge document not found.');
  }

  if (!userCanWriteKnowledgeScope(user, doc.departmentId || 'general')) {
    throw createHttpError(
      403,
      'You do not have permission to retry processing for this document.',
    );
  }

  let buffer;
  try {
    buffer = await fs.readFile(doc.storedPath);
  } catch {
    throw createHttpError(
      404,
      'Original preserved file is missing on disk and cannot be reprocessed.',
    );
  }

  doc.status = 'processing';
  doc.errorMessage = '';
  await doc.save();

  await processKnowledgeDocument(doc, buffer, { embedClient });

  await recordAudit({
    action: 'RETRY_KNOWLEDGE_DOC',
    departmentId: doc.departmentId === 'general' ? null : doc.departmentId,
    targetType: 'KnowledgeDocument',
    targetId: doc._id,
    summary: `Retried RAG document "${doc.originalFilename}" (status: ${doc.status}, chunks: ${doc.chunkCount})`,
    details: {
      documentId: String(doc._id),
      status: doc.status,
      chunkCount: doc.chunkCount,
    },
    user,
  });

  return doc;
}

export async function listKnowledgeDocuments({
  user,
  search = '',
  fileType = '',
  status = '',
  departmentId = '',
  limit = 100,
} = {}) {
  if (!user) throw createHttpError(401, 'Authentication required.');

  const permittedScopes = getPermittedKnowledgeScopes(user);
  const query = { environment: APP_ENV };

  const cleanDept = String(departmentId || '').trim();
  if (cleanDept && cleanDept !== 'all') {
    if (permittedScopes && !permittedScopes.includes(cleanDept)) {
      throw createHttpError(
        403,
        `You do not have permission to view documents in "${cleanDept}".`,
      );
    }
    query.departmentId = cleanDept;
  } else if (permittedScopes) {
    query.departmentId = { $in: permittedScopes };
  }

  const cleanType = String(fileType || '').trim().toLowerCase();
  if (cleanType && cleanType !== 'all') {
    query.fileType = cleanType;
  }

  const cleanStatus = String(status || '').trim().toLowerCase();
  if (cleanStatus && cleanStatus !== 'all') {
    query.status = cleanStatus;
  }

  const cleanSearch = String(search || '').trim();
  if (cleanSearch) {
    const escaped = cleanSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    query.$or = [
      { originalFilename: regex },
      { title: regex },
      { uploadedByName: regex },
      { extractedText: regex },
    ];
  }

  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const docs = await KnowledgeDocument.find(query)
    .select('-extractedText')
    .sort({ createdAt: -1 })
    .limit(safeLimit)
    .lean();

  return docs.map((d) => ({
    ...d,
    canDelete: userCanDeleteKnowledgeDoc(user, d),
    canRetry: userCanWriteKnowledgeScope(user, d.departmentId || 'general'),
  }));
}

export async function getKnowledgeDocumentDetail({
  documentId,
  user,
  includeChunks = true,
} = {}) {
  if (!user) throw createHttpError(401, 'Authentication required.');
  if (!mongoose.isValidObjectId(documentId)) {
    throw createHttpError(400, 'Invalid document ID.');
  }

  const doc = await KnowledgeDocument.findOne({
    _id: documentId,
    environment: APP_ENV,
  }).lean();
  if (!doc) {
    throw createHttpError(404, 'Knowledge document not found.');
  }
  if (!userCanReadKnowledgeDoc(user, doc)) {
    throw createHttpError(
      403,
      'You do not have permission to view this document.',
    );
  }

  let chunks = [];
  if (includeChunks) {
    chunks = await KnowledgeChunk.find({
      documentId: doc._id,
      environment: APP_ENV,
    })
      .select('chunkIndex pageNumber sectionLabel text tokenEstimate')
      .sort({ chunkIndex: 1 })
      .limit(200)
      .lean();
  }

  return {
    document: {
      ...doc,
      canDelete: userCanDeleteKnowledgeDoc(user, doc),
      canRetry: userCanWriteKnowledgeScope(user, doc.departmentId || 'general'),
    },
    chunks,
  };
}

export async function getKnowledgeDocumentDownload({ documentId, user } = {}) {
  if (!user) throw createHttpError(401, 'Authentication required.');
  if (!mongoose.isValidObjectId(documentId)) {
    throw createHttpError(400, 'Invalid document ID.');
  }

  const doc = await KnowledgeDocument.findOne({
    _id: documentId,
    environment: APP_ENV,
  }).lean();
  if (!doc) {
    throw createHttpError(404, 'Knowledge document not found.');
  }
  if (!userCanReadKnowledgeDoc(user, doc)) {
    throw createHttpError(
      403,
      'You do not have permission to download this document.',
    );
  }

  try {
    await fs.access(doc.storedPath);
  } catch {
    throw createHttpError(404, 'Original file is missing on disk.');
  }

  return doc;
}

export async function deleteKnowledgeDocument({ documentId, user } = {}) {
  if (!user) throw createHttpError(401, 'Authentication required.');
  if (!mongoose.isValidObjectId(documentId)) {
    throw createHttpError(400, 'Invalid document ID.');
  }

  const doc = await KnowledgeDocument.findOne({
    _id: documentId,
    environment: APP_ENV,
  });
  if (!doc) {
    throw createHttpError(404, 'Knowledge document not found.');
  }
  if (!userCanDeleteKnowledgeDoc(user, doc)) {
    throw createHttpError(
      403,
      'You do not have permission to delete this document.',
    );
  }

  const chunkDelRes = await KnowledgeChunk.deleteMany({
    documentId: doc._id,
    environment: APP_ENV,
  });

  await KnowledgeDocument.deleteOne({
    _id: doc._id,
    environment: APP_ENV,
  });

  if (doc.storedPath) {
    await fs.rm(doc.storedPath, { force: true }).catch(() => {});
  }

  await recordAudit({
    action: 'DELETE_KNOWLEDGE_DOC',
    departmentId: doc.departmentId === 'general' ? null : doc.departmentId,
    targetType: 'KnowledgeDocument',
    targetId: doc._id,
    summary: `Deleted RAG document "${doc.originalFilename}" and ${chunkDelRes.deletedCount || 0} chunk(s)`,
    details: {
      documentId: String(doc._id),
      originalFilename: doc.originalFilename,
      deletedChunksCount: chunkDelRes.deletedCount || 0,
    },
    user,
  });

  return {
    deletedDocumentId: String(doc._id),
    originalFilename: doc.originalFilename,
    deletedChunksCount: chunkDelRes.deletedCount || 0,
  };
}

export async function searchKnowledgeBase({
  query,
  user,
  departmentId = '',
  documentId = '',
  limit = 6,
  embedClient = null,
} = {}) {
  if (!user) throw createHttpError(401, 'Authentication required.');
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    throw createHttpError(400, 'Search query is required.');
  }

  const safeLimit = Math.min(Math.max(Number(limit) || 6, 1), 12);
  const permittedScopes = getPermittedKnowledgeScopes(user);

  const docQuery = {
    environment: APP_ENV,
    status: 'ready',
  };

  if (documentId) {
    if (!mongoose.isValidObjectId(documentId)) {
      throw createHttpError(400, 'Invalid documentId.');
    }
    docQuery._id = documentId;
  }

  const cleanDept = String(departmentId || '').trim();
  if (cleanDept && cleanDept !== 'all') {
    if (permittedScopes && !permittedScopes.includes(cleanDept)) {
      throw createHttpError(
        403,
        `You do not have permission to search documents in "${cleanDept}".`,
      );
    }
    docQuery.departmentId = cleanDept;
  } else if (permittedScopes) {
    docQuery.departmentId = { $in: permittedScopes };
  }

  const readyDocs = await KnowledgeDocument.find(docQuery)
    .select('_id originalFilename title fileType departmentId pageCount embeddingsGenerated')
    .lean();

  if (readyDocs.length === 0) {
    return {
      supported: true,
      query: cleanQuery,
      totalSearchedDocuments: 0,
      results: [],
      message:
        'No processed documents are available in the Knowledge Base for your permissions.',
    };
  }

  const docMap = new Map(readyDocs.map((d) => [String(d._id), d]));
  const docIds = readyDocs.map((d) => d._id);

  const chunks = await KnowledgeChunk.find({
    environment: APP_ENV,
    documentId: { $in: docIds },
  })
    .select('documentId chunkIndex pageNumber sectionLabel text keywords embedding')
    .lean();

  if (chunks.length === 0) {
    return {
      supported: true,
      query: cleanQuery,
      totalSearchedDocuments: readyDocs.length,
      results: [],
      message: 'No searchable document chunks were found.',
    };
  }

  const queryTokens = Array.from(new Set(tokenizeText(cleanQuery)));
  const normalizedPhrase = cleanQuery.toLowerCase();

  // Compute IDF across permitted chunks for BM25-style lexical relevance
  const docFreq = new Map();
  for (const ch of chunks) {
    const chunkSet = new Set(
      Array.isArray(ch.keywords) && ch.keywords.length > 0
        ? ch.keywords
        : tokenizeText(ch.text),
    );
    for (const tok of queryTokens) {
      if (chunkSet.has(tok)) {
        docFreq.set(tok, (docFreq.get(tok) || 0) + 1);
      }
    }
  }

  // Optional query embedding if any searched document has embeddings stored
  const anyDocHasEmbeddings = readyDocs.some((d) => d.embeddingsGenerated);
  let queryVector = null;
  if (anyDocHasEmbeddings) {
    const embRes = await generateEmbeddingsForTexts([cleanQuery], { embedClient });
    if (embRes.embeddings.length === 1) {
      queryVector = embRes.embeddings[0];
    }
  }

  const maxPossibleIdf = queryTokens.reduce((sum, tok) => {
    const df = docFreq.get(tok) || 0;
    const idf = Math.log((chunks.length - df + 0.5) / (df + 0.5) + 1);
    return sum + idf;
  }, 0);

  const scored = [];
  for (const ch of chunks) {
    const docMeta = docMap.get(String(ch.documentId));
    if (!docMeta) continue;

    const lowerText = String(ch.text || '').toLowerCase();
    const lowerTitle = String(docMeta.originalFilename || docMeta.title || '').toLowerCase();
    const lowerSection = String(ch.sectionLabel || '').toLowerCase();

    let rawLexical = 0;
    let matchedTokenCount = 0;
    for (const tok of queryTokens) {
      const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const matches = lowerText.match(new RegExp(`\\b${escaped}`, 'g'));
      const tf = matches ? matches.length : 0;
      const inMeta = lowerTitle.includes(tok) || lowerSection.includes(tok) ? 1 : 0;
      if (tf > 0 || inMeta > 0) {
        matchedTokenCount += 1;
        const df = docFreq.get(tok) || 0;
        const idf = Math.log((chunks.length - df + 0.5) / (df + 0.5) + 1);
        const tfNorm = (tf * 1.8) / (tf + 1.2) + inMeta * 0.5;
        rawLexical += idf * tfNorm;
      }
    }

    const phraseBonus =
      normalizedPhrase.length >= 4 && lowerText.includes(normalizedPhrase) ? 0.35 : 0;
    const lexicalScore =
      maxPossibleIdf > 0
        ? Math.min(1, rawLexical / (maxPossibleIdf * 1.5) + phraseBonus)
        : phraseBonus;

    let vectorScore = 0;
    let hasVector = false;
    if (
      queryVector &&
      Array.isArray(ch.embedding) &&
      ch.embedding.length === queryVector.length
    ) {
      hasVector = true;
      vectorScore = Math.max(0, cosineSimilarity(queryVector, ch.embedding));
    }

    const combinedScore = hasVector
      ? 0.65 * vectorScore + 0.35 * lexicalScore
      : lexicalScore;

    const passesRelevance = hasVector
      ? combinedScore >= 0.28 || matchedTokenCount > 0 || phraseBonus > 0
      : matchedTokenCount > 0 || phraseBonus > 0;

    if (!passesRelevance) continue;

    scored.push({
      documentId: String(docMeta._id),
      documentName: docMeta.originalFilename,
      documentTitle: docMeta.title,
      fileType: docMeta.fileType,
      departmentId: docMeta.departmentId,
      chunkIndex: ch.chunkIndex,
      pageNumber: ch.pageNumber ?? null,
      sectionLabel: ch.sectionLabel || (ch.pageNumber ? `Page ${ch.pageNumber}` : 'Excerpt'),
      score: Number(combinedScore.toFixed(4)),
      retrievalMethod: hasVector ? 'hybrid-vector-lexical' : 'lexical-bm25',
      text: ch.text,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.chunkIndex - b.chunkIndex);

  return {
    supported: true,
    query: cleanQuery,
    totalSearchedDocuments: readyDocs.length,
    totalEvaluatedChunks: chunks.length,
    results: scored.slice(0, safeLimit),
  };
}
