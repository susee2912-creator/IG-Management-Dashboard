import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import zlib from 'node:zlib';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.APP_ENV = 'test';
process.env.JWT_SECRET = 'rag-test-suite-jwt-secret';

const { createApp } = await import('../app.js');
const { connectDatabase, disconnectDatabase } = await import('../config/db.js');
const { signToken } = await import('../middleware/auth.js');
const { KnowledgeChunk } = await import('../models/KnowledgeChunk.js');
const { KnowledgeDocument } = await import('../models/KnowledgeDocument.js');
const { User } = await import('../models/User.js');
const { ensureDefaultDepartments } = await import('../services/auditService.js');
const { createAiChatResponse } = await import('../services/aiService.js');
const {
  searchKnowledgeBase,
  uploadKnowledgeDocument,
} = await import('../services/ragService.js');

/**
 * Build a minimal valid multi-page PDF buffer in memory (no external fixtures required).
 */
function buildTestPdfBuffer(pageTexts) {
  const objects = [];
  // 1: Catalog, 2: Pages
  const pageObjIds = [];
  const contentObjIds = [];
  const fontObjId = 3 + pageTexts.length * 2;

  for (let i = 0; i < pageTexts.length; i += 1) {
    pageObjIds.push(3 + i * 2);
    contentObjIds.push(4 + i * 2);
  }

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageTexts.length} >>\nendobj\n`,
  );

  for (let i = 0; i < pageTexts.length; i += 1) {
    const escaped = String(pageTexts[i]).replace(/([()\\])/g, '\\$1');
    const stream = `BT\n/F1 12 Tf\n72 720 Td\n(${escaped}) Tj\nET\n`;
    objects.push(
      `${pageObjIds[i]} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObjId} 0 R >> >> /Contents ${contentObjIds[i]} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentObjIds[i]} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}endstream\nendobj\n`,
    );
  }

  objects.push(
    `${fontObjId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
  );

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

/**
 * Build a minimal valid uncompressed ZIP/DOCX buffer using Node's built-in zlib.crc32.
 */
function buildStoredZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const crc = zlib.crc32(dataBuf) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8); // store (uncompressed)
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, dataBuf);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function buildTestDocxBuffer(paragraphs) {
  const xmlBody = paragraphs
    .map(
      (p) =>
        `<w:p><w:r><w:t>${String(p).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:t></w:r></w:p>`,
    )
    .join('');
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${xmlBody}</w:body>
</w:document>`;
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  return buildStoredZipBuffer([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: relsXml },
    { name: 'word/document.xml', content: documentXml },
  ]);
}

let mongod;
let mongoUri;
let app;
let adminUser;
let salesStaff;
let importStaff;
let seniorSalesMgmt;
let adminToken;
let salesToken;
let importToken;
let seniorSalesToken;
const tempStoredPaths = [];

describe('Persistent MongoDB-Backed RAG Document Knowledge Base', () => {
  before(async () => {
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri('ig_dashboard_test');
    await connectDatabase(mongoUri);
    await ensureDefaultDepartments();

    const passwordHash = await bcrypt.hash('TestPass123!', 10);
    adminUser = await User.create({
      name: 'Super Admin',
      email: 'rag-admin@test.local',
      passwordHash,
      role: 'super_admin',
      assignedDepartments: ['*'],
      isActive: true,
    });
    salesStaff = await User.create({
      name: 'Sales Staff',
      email: 'rag-sales@test.local',
      passwordHash,
      role: 'department_staff',
      assignedDepartments: ['sales'],
      isActive: true,
    });
    importStaff = await User.create({
      name: 'Import Staff',
      email: 'rag-import@test.local',
      passwordHash,
      role: 'department_staff',
      assignedDepartments: ['import-procurement'],
      isActive: true,
    });
    seniorSalesMgmt = await User.create({
      name: 'Senior Mgmt Sales',
      email: 'rag-senior@test.local',
      passwordHash,
      role: 'senior_management',
      assignedDepartments: ['sales'],
      isActive: true,
    });

    adminToken = signToken(adminUser);
    salesToken = signToken(salesStaff);
    importToken = signToken(importStaff);
    seniorSalesToken = signToken(seniorSalesMgmt);
    app = createApp();
  });

  after(async () => {
    for (const p of tempStoredPaths) {
      await fs.rm(p, { force: true }).catch(() => {});
    }
    await disconnectDatabase();
    if (mongod) await mongod.stop();
  });

  it('uploads, extracts, chunks, and indexes PDF, DOCX, TXT, and CSV documents and supports viewing & downloading', async () => {
    const pdfBuf = buildTestPdfBuffer([
      'IG International Cold Chain Overview: Apples must be stored at 0.5 to 1.5 degrees Celsius.',
      'Port Detention Policy: Free days at Nhava Sheva are 7 calendar days for reefer containers.',
    ]);
    const docxBuf = buildTestDocxBuffer([
      'Sales Credit Policy Manual',
      'Wholesale fruit buyers have a 15-day credit window for Royal Gala shipments.',
    ]);
    const txtBuf = Buffer.from(
      '# Warehouse Safety SOP\n\nAll cold storage staff must wear insulated gloves inside Chamber A and Chamber B.\n',
      'utf8',
    );
    const csvBuf = Buffer.from(
      'Country,Port,TransitDays\nNew Zealand,Nhava Sheva,24\nEgypt,ENNORE,14\n',
      'utf8',
    );

    const pdfRes = await request(app)
      .post('/api/ai/documents')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'general')
      .attach('file', pdfBuf, 'Cold_Chain_SOP.pdf');
    assert.equal(pdfRes.status, 201);
    assert.equal(pdfRes.body.document.status, 'ready');
    assert.equal(pdfRes.body.document.fileType, 'pdf');
    assert.equal(pdfRes.body.document.pageCount, 2);
    assert.ok(pdfRes.body.document.chunkCount >= 2);
    tempStoredPaths.push(pdfRes.body.document.storedPath);

    const docxRes = await request(app)
      .post('/api/ai/documents')
      .set('Authorization', `Bearer ${salesToken}`)
      .field('departmentId', 'sales')
      .attach('file', docxBuf, 'Sales_Credit_Policy.docx');
    assert.equal(docxRes.status, 201);
    assert.equal(docxRes.body.document.status, 'ready');
    assert.equal(docxRes.body.document.fileType, 'docx');
    tempStoredPaths.push(docxRes.body.document.storedPath);

    const txtRes = await request(app)
      .post('/api/ai/documents')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'inventory')
      .attach('file', txtBuf, 'Warehouse_Safety.txt');
    assert.equal(txtRes.status, 201);
    assert.equal(txtRes.body.document.status, 'ready');
    tempStoredPaths.push(txtRes.body.document.storedPath);

    const csvRes = await request(app)
      .post('/api/ai/documents')
      .set('Authorization', `Bearer ${importToken}`)
      .field('departmentId', 'import-procurement')
      .attach('file', csvBuf, 'Transit_Benchmarks.csv');
    assert.equal(csvRes.status, 201);
    assert.equal(csvRes.body.document.status, 'ready');
    tempStoredPaths.push(csvRes.body.document.storedPath);

    // View & download PDF
    const viewRes = await request(app)
      .get(`/api/ai/documents/${pdfRes.body.document._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(viewRes.status, 200);
    assert.equal(viewRes.body.chunks[1].pageNumber, 2);
    assert.equal(viewRes.body.chunks[1].sectionLabel, 'Page 2');

    const dlRes = await request(app)
      .get(`/api/ai/documents/${pdfRes.body.document._id}/download`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(dlRes.status, 200);
    assert.equal(Buffer.compare(dlRes.body, pdfBuf), 0);

    // Search library
    const listSearch = await request(app)
      .get('/api/ai/documents?search=Detention')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(listSearch.status, 200);
    assert.equal(listSearch.body.documents.length, 1);
    assert.equal(listSearch.body.documents[0].originalFilename, 'Cold_Chain_SOP.pdf');
  });

  it('persists documents, chunks, and embeddings across backend restarts and multiple conversations', async () => {
    const mockEmbedClient = {
      models: {
        embedContent: async ({ contents }) => ({
          embeddings: contents.map((txt) => {
            const lower = String(txt).toLowerCase();
            return {
              values: [
                lower.includes('reefer') || lower.includes('detention') ? 0.95 : 0.1,
                lower.includes('royal gala') || lower.includes('credit') ? 0.95 : 0.1,
                0.2,
              ],
            };
          }),
        }),
      },
    };

    const embeddedDoc = await uploadKnowledgeDocument({
      file: {
        originalname: 'Customs_Guide.txt',
        mimetype: 'text/plain',
        buffer: Buffer.from(
          '# Customs Clearance\n\nReefer customs clearance requires phytosanitary certificate verification within 24 hours.\n',
          'utf8',
        ),
        size: 110,
      },
      departmentId: 'general',
      user: adminUser,
      embedClient: mockEmbedClient,
    });
    tempStoredPaths.push(embeddedDoc.storedPath);
    assert.equal(embeddedDoc.status, 'ready');
    assert.equal(embeddedDoc.embeddingsGenerated, true);

    // Simulate backend restart: disconnect Mongoose and reconnect to the same persistent MongoDB
    await disconnectDatabase();
    await connectDatabase(mongoUri);
    app = createApp();

    // Verify document library & retrieval still work after restart
    const listAfterRestart = await request(app)
      .get('/api/ai/documents')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(listAfterRestart.status, 200);
    assert.ok(
      listAfterRestart.body.documents.some(
        (d) => d.originalFilename === 'Customs_Guide.txt',
      ),
    );

    const ragHits = await searchKnowledgeBase({
      query: 'Nhava Sheva free days reefer detention',
      user: adminUser,
      embedClient: mockEmbedClient,
    });
    assert.ok(ragHits.results.length > 0);
    const pdfHit = ragHits.results.find(
      (r) => r.documentName === 'Cold_Chain_SOP.pdf',
    );
    assert.ok(pdfHit);
    assert.equal(pdfHit.pageNumber, 2);
    assert.equal(pdfHit.sectionLabel, 'Page 2');

    // Verify AI Assistant retrieves persisted docs across two independent conversations
    for (const convo of [1, 2]) {
      let step = 0;
      const mockGemini = {
        models: {
          generateContent: async () => {
            step += 1;
            if (step === 1) {
              return {
                functionCalls: [
                  {
                    id: `rag-${convo}`,
                    name: 'search_knowledge_documents',
                    args: { query: 'free days at Nhava Sheva reefer containers' },
                  },
                ],
                candidates: [{ content: { role: 'model', parts: [] } }],
              };
            }
            return {
              text: 'Nhava Sheva provides 7 calendar free days for reefer containers (Cold_Chain_SOP.pdf, Page 2).',
              modelVersion: 'gemini-test',
              functionCalls: [],
            };
          },
        },
      };

      const chatRes = await createAiChatResponse({
        message: 'How many free days are allowed at Nhava Sheva for reefer containers?',
        history: [],
        user: adminUser,
        client: mockGemini,
      });
      assert.match(chatRes.reply, /Cold_Chain_SOP\.pdf/i);
      assert.match(chatRes.reply, /Page 2/i);
      assert.ok(chatRes.sources.some((s) => s.documentName === 'Cold_Chain_SOP.pdf' && s.pageNumber === 2));
    }
  });

  it('enforces user roles and department access permissions on upload, view, download, search, and delete', async () => {
    // senior_management cannot upload
    const seniorUpload = await request(app)
      .post('/api/ai/documents')
      .set('Authorization', `Bearer ${seniorSalesToken}`)
      .field('departmentId', 'sales')
      .attach('file', Buffer.from('Senior test', 'utf8'), 'senior.txt');
    assert.equal(seniorUpload.status, 403);

    // salesStaff cannot upload into general or import-procurement
    const staffGeneralUpload = await request(app)
      .post('/api/ai/documents')
      .set('Authorization', `Bearer ${salesToken}`)
      .field('departmentId', 'general')
      .attach('file', Buffer.from('Not allowed', 'utf8'), 'forbidden.txt');
    assert.equal(staffGeneralUpload.status, 403);

    // salesStaff / seniorSalesMgmt CANNOT see import-procurement doc (Transit_Benchmarks.csv) or inventory doc
    const seniorList = await request(app)
      .get('/api/ai/documents')
      .set('Authorization', `Bearer ${seniorSalesToken}`);
    assert.equal(seniorList.status, 200);
    const filenames = seniorList.body.documents.map((d) => d.originalFilename);
    assert.ok(filenames.includes('Cold_Chain_SOP.pdf')); // general
    assert.ok(filenames.includes('Sales_Credit_Policy.docx')); // sales
    assert.equal(filenames.includes('Transit_Benchmarks.csv'), false); // import-procurement
    assert.equal(filenames.includes('Warehouse_Safety.txt'), false); // inventory

    const importDoc = await KnowledgeDocument.findOne({
      originalFilename: 'Transit_Benchmarks.csv',
    });
    const forbiddenView = await request(app)
      .get(`/api/ai/documents/${importDoc._id}`)
      .set('Authorization', `Bearer ${seniorSalesToken}`);
    assert.equal(forbiddenView.status, 403);

    const forbiddenSearch = await searchKnowledgeBase({
      query: 'New Zealand Nhava Sheva TransitDays',
      user: seniorSalesMgmt,
    });
    assert.equal(
      forbiddenSearch.results.some((r) => r.documentName === 'Transit_Benchmarks.csv'),
      false,
    );

    // senior_management cannot delete sales doc
    const salesDoc = await KnowledgeDocument.findOne({
      originalFilename: 'Sales_Credit_Policy.docx',
    });
    const seniorDel = await request(app)
      .delete(`/api/ai/documents/${salesDoc._id}`)
      .set('Authorization', `Bearer ${seniorSalesToken}`);
    assert.equal(seniorDel.status, 403);
  });

  it('supports retry for failed processing and deletes chunks + embeddings cleanly when a document is deleted', async () => {
    // Upload an empty TXT file -> fails cleanly
    const failedRes = await request(app)
      .post('/api/ai/documents')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'general')
      .attach('file', Buffer.from('   ', 'utf8'), 'Retryable_Note.txt');
    assert.equal(failedRes.status, 201);
    assert.equal(failedRes.body.document.status, 'failed');
    const docId = failedRes.body.document._id;
    const storedPath = failedRes.body.document.storedPath;
    tempStoredPaths.push(storedPath);

    // Fix underlying stored file and trigger retry
    await fs.writeFile(
      storedPath,
      '# Export Quality Rule\n\nMangoes require pre-cooling to 12 degrees Celsius prior to stuffing.\n',
      'utf8',
    );
    const retryRes = await request(app)
      .post(`/api/ai/documents/${docId}/retry`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.body.document.status, 'ready');
    assert.ok(retryRes.body.document.chunkCount >= 1);

    const beforeDeleteSearch = await searchKnowledgeBase({
      query: 'Mangoes pre-cooling 12 degrees stuffing',
      user: adminUser,
    });
    assert.ok(
      beforeDeleteSearch.results.some((r) => r.documentName === 'Retryable_Note.txt'),
    );

    // Delete document and verify document, chunks/embeddings, and disk file are gone
    const delRes = await request(app)
      .delete(`/api/ai/documents/${docId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(delRes.status, 200);
    assert.ok(delRes.body.deletedChunksCount >= 1);

    assert.equal(await KnowledgeDocument.findById(docId), null);
    assert.equal(await KnowledgeChunk.countDocuments({ documentId: docId }), 0);
    await assert.rejects(() => fs.access(storedPath));

    const afterDeleteSearch = await searchKnowledgeBase({
      query: 'Mangoes pre-cooling 12 degrees stuffing',
      user: adminUser,
    });
    assert.equal(
      afterDeleteSearch.results.some((r) => r.documentName === 'Retryable_Note.txt'),
      false,
    );
  });
});
