import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.APP_ENV = 'test';
process.env.JWT_SECRET = 'dynamic-intel-test-secret';

const { createApp } = await import('../app.js');
const { connectDatabase, disconnectDatabase } = await import('../config/db.js');
const { signToken } = await import('../middleware/auth.js');
const { Department } = await import('../models/Department.js');
const { DepartmentRecord } = await import('../models/DepartmentRecord.js');
const { KnowledgeDocument } = await import('../models/KnowledgeDocument.js');
const { User } = await import('../models/User.js');
const { ensureDefaultDepartments } = await import('../services/auditService.js');
const {
  discoverAvailableDatasets,
  getDepartmentRecordCounts,
  getDepartmentSummary,
  getSalesEmployeeSummary,
  getSalesSummary,
  getTopCustomersBySales,
  queryDepartmentAnalytics,
  searchDepartmentData,
} = await import('../services/aiDataService.js');
const { createAiChatResponse, normalizeHistory } = await import('../services/aiService.js');
const {
  buildEffectiveQuestionContext,
  chooseMetricFields,
  formatDynamicQueryResultText,
} = await import('../services/nlQueryFallback.js');
const { sanitizeCustomerDisplayName } = await import('../services/dashboardService.js');
const { parseFlexibleDate } = await import('../services/csvService.js');

let mongod;
let app;
let adminUser;
let salesStaff;
let adminToken;
const tempStoredPaths = [];

async function uploadCsvViaApi(token, departmentId, filename, csvText) {
  const buf = Buffer.from(csvText, 'utf8');
  const preview = await request(app)
    .post('/api/uploads/preview')
    .set('Authorization', `Bearer ${token}`)
    .field('departmentId', departmentId)
    .attach('file', buf, filename);
  assert.equal(preview.status, 200);

  const confirm = await request(app)
    .post('/api/uploads/confirm')
    .set('Authorization', `Bearer ${token}`)
    .field('departmentId', departmentId)
    .field('mapping', JSON.stringify(preview.body.mapping))
    .field('saveMapping', 'true')
    .attach('file', buf, filename);
  assert.equal(confirm.status, 201);
  if (confirm.body.upload?.storedPath) {
    tempStoredPaths.push(confirm.body.upload.storedPath);
  }
  return confirm.body.upload;
}

describe('General-Purpose Company Data Intelligence Engine', () => {
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDatabase(mongod.getUri('ig_dashboard_test'));
    await ensureDefaultDepartments();

    const passwordHash = await bcrypt.hash('TestPass123!', 10);
    adminUser = await User.create({
      name: 'Intel Admin',
      email: 'intel-admin@test.local',
      passwordHash,
      role: 'super_admin',
      assignedDepartments: ['*'],
      isActive: true,
    });
    salesStaff = await User.create({
      name: 'Sales Staff',
      email: 'intel-sales@test.local',
      passwordHash,
      role: 'department_staff',
      assignedDepartments: ['sales'],
      isActive: true,
    });

    adminToken = signToken(adminUser);
    app = createApp();

    // 1. Upload Logistics CSV with duplicate Trip IDs (multi-stop / multi-line trips) and varied 40FT formats
    const logisticsCsv = [
      'Trip ID,Dispatch Date,Trailer Type,Route,Vehicle No,Cargo Weight KG,Freight Cost,Driver Contact No',
      'TRP-101,2026-10-05,40FT,Mumbai - Pune,MH43AA1001,18000,45000,9999000011',
      'TRP-101,2026-10-05,40FT,Mumbai - Pune,MH43AA1001,4000,0,9999000011', // same trip, 2nd drop line
      'TRP-102,2026-10-12,40 ft,Mumbai - Pune,MH43AA1002,20000,48000,9999000022',
      'TRP-103,2026-11-03,40 Feet,Nhava Sheva - Bangalore,MH43AA1003,22000,82000,9999000033',
      'TRP-104,2026-11-18,40\' Reefer,Chennai - Hyderabad,TN09BB2004,19500,65000,9999000044',
      'TRP-104,2026-11-18,40\' Reefer,Chennai - Hyderabad,TN09BB2004,2500,0,9999000044', // duplicate Trip ID
      'TRP-105,2026-11-20,20FT,Mumbai - Nashik,MH43CC3005,9000,22000,9999000055',
      'TRP-106,2026-11-25,20FT,Delhi - Jaipur,DL01DD4006,8500,19500,9999000066',
    ].join('\n');
    await uploadCsvViaApi(adminToken, 'logistics', 'logistics_trips.csv', logisticsCsv);

    // 2. Upload Finance CSV (multi-currency)
    const financeCsv = [
      'Posting Date,Voucher No,Cost Center,Status,Branch,Currency,Amount',
      '2026-11-01,V-1,Cold Storage Power,Paid,Mumbai,INR,120000',
      '2026-11-15,V-2,Port Handling,Paid,Nhava Sheva,INR,80000',
      '2026-12-01,V-3,Ocean Freight,Pending,Dubai,USD,15000',
    ].join('\n');
    await uploadCsvViaApi(adminToken, 'finance', 'finance_ledger.csv', financeCsv);

    // 3. Upload HR CSV (includes sensitive Salary column that must remain blocked)
    const hrCsv = [
      'Date,Employee ID,Site,Shift,Status,Hours Worked,Salary',
      '2026-12-01,E-10,Mumbai Hub,Morning,Present,9,50000',
      '2026-12-01,E-11,Mumbai Hub,Night,Present,8.5,45000',
      '2026-12-02,E-10,Mumbai Hub,Morning,Present,8,50000',
      '2026-12-02,E-12,Bangalore Hub,Morning,Absent,0,42000',
    ].join('\n');
    await uploadCsvViaApi(adminToken, 'hr-workforce', 'hr_attendance.csv', hrCsv);

    // 4. Upload Sales CSV
    const salesCsv = [
      'Posting_date,Document Number,Customer/Vendor Code,Customer/Vendor Name,Product Category,Zone,GROUPNAME,Quantity,Row Total,Mobile Phone',
      '20261110,INV-1,C1,Alpha Mart,Apple,West,WHOLESALE,100,150000,9111111111',
      '20261202,INV-2,C2,Beta Fresh,Kiwi,South,SUPERMARKET,40,80000,9222222222',
      '20261205,INV-2,C2,Beta Fresh,Orange,South,SUPERMARKET,60,90000,9222222222',
      '20261206,INV-3,C1,Alpha Mart,Apple,West,WHOLESALE,50,75000,9111111111',
    ].join('\n');
    await uploadCsvViaApi(adminToken, 'sales', 'sales_sample.csv', salesCsv);

    // 5. Seed Imports directly with ETD/Canceled/Container Ref
    await Department.updateOne(
      { id: 'import-procurement' },
      {
        $set: {
          csvMapping: {
            dateColumn: 'Posting Date',
            primaryKeyColumn: 'Document Number',
            categoryColumn: 'Product_Cat',
            statusColumn: 'Document Status',
            locationColumn: 'PORT',
            quantityColumn: 'order qty',
            amountColumn: 'Invoice Value',
          },
        },
      },
    );
    await DepartmentRecord.insertMany([
      {
        departmentId: 'import-procurement',
        environment: 'test',
        recordDate: parseFlexibleDate('05-12-2026'),
        canonical: {
          primaryId: 'IMP-1',
          category: 'APPLE',
          status: 'C',
          location: 'Nhava Sheva',
          quantity: 1200,
          amount: 24000,
        },
        data: {
          'Document Number': 'IMP-1',
          Canceled: 'N',
          Product_Cat: 'APPLE',
          'COUNTRY OF ORIGIN': 'NEW ZEALAND',
          PORT: 'Nhava Sheva',
          'Customer/Vendor Ref. No.': 'CGMU5086252',
          'Document Currency': 'USD',
          'Invoice Value': '24000',
          'order qty': '1200',
          'Posting Date': '05-12-2026',
          ETD: '10-11-2026',
        },
        rowHash: 'imp-intel-1',
        sourceType: 'csv',
        createdBy: adminUser._id,
        createdByName: adminUser.name,
      },
      {
        departmentId: 'import-procurement',
        environment: 'test',
        recordDate: parseFlexibleDate('06-12-2026'),
        canonical: {
          primaryId: 'IMP-2',
          category: 'APPLE',
          status: 'C',
          location: 'ENNORE',
          quantity: 1000,
          amount: 20000,
        },
        data: {
          'Document Number': 'IMP-2',
          Canceled: 'Y',
          Product_Cat: 'APPLE',
          'COUNTRY OF ORIGIN': 'USA',
          PORT: 'ENNORE',
          'Customer/Vendor Ref. No.': 'HLBU1234567',
          'Document Currency': 'USD',
          'Invoice Value': '20000',
          'order qty': '1000',
          'Posting Date': '06-12-2026',
          ETD: '12-11-2026',
        },
        rowHash: 'imp-intel-2',
        sourceType: 'csv',
        createdBy: adminUser._id,
        createdByName: adminUser.name,
      },
    ]);
  });

  after(async () => {
    for (const p of tempStoredPaths) {
      await fs.rm(p, { force: true }).catch(() => {});
    }
    await disconnectDatabase();
    if (mongod) await mongod.stop();
  });

  it('discovers all permitted schemas and hides restricted personal fields', async () => {
    const discovery = await discoverAvailableDatasets({ user: adminUser });
    const logisticsDs = discovery.datasets.find((d) => d.departmentId === 'logistics');
    assert.ok(logisticsDs.hasData);
    assert.equal(logisticsDs.recordCount, 8);
    assert.ok(logisticsDs.numericFields.includes('Freight Cost'));
    assert.equal(
      logisticsDs.fields.some((f) => /Driver Contact No/i.test(f.name)),
      false,
    );

    const hrDs = discovery.datasets.find((d) => d.departmentId === 'hr-workforce');
    assert.equal(
      hrDs.fields.some((f) => /Salary/i.test(f.name)),
      false,
    );
  });

  it('answers the 40FT trailer trips and route-wise counts accurately without duplicate trip counting', async () => {
    // Independent check against logisticsCsv:
    // 40FT / 40 ft / 40 Feet / 40' Reefer rows = 6 rows, but ONLY 4 distinct Trip IDs (TRP-101..104)
    // Route breakdown of distinct trips: Mumbai - Pune (2), Nhava Sheva - Bangalore (1), Chennai - Hyderabad (1)
    const queryRes = await queryDepartmentAnalytics({
      user: adminUser,
      departmentId: 'logistics',
      filters: [
        { field: 'Trailer Type', operator: 'smart_contains', value: '40 feet' },
      ],
      groupBy: ['Route'],
      distinctField: 'Trip ID',
      metricFields: ['Freight Cost', 'Cargo Weight KG'],
      sortBy: 'distinctCount',
    });

    assert.equal(queryRes.matchedRecords, 6);
    assert.equal(queryRes.distinctCount, 4);
    assert.equal(queryRes.totalDistinctGroups, 3);
    assert.equal(queryRes.groups[0].group, 'Mumbai - Pune');
    assert.equal(queryRes.groups[0].distinctCount, 2);
    assert.equal(queryRes.groups[0].recordCount, 3);
    assert.equal(queryRes.groups[1].distinctCount, 1);
    assert.equal(queryRes.groups[2].distinctCount, 1);
    assert.equal(queryRes.metrics['Freight Cost'].sum, 240000);
    assert.equal(queryRes.metrics['Cargo Weight KG'].sum, 86000);

    // Also test via HTTP POST /api/ai/data/query
    const httpRes = await request(app)
      .post('/api/ai/data/query')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        departmentId: 'logistics',
        filters: [{ field: 'Trailer Type', operator: 'smart_contains', value: '40 feet' }],
        groupBy: ['Route'],
        distinctField: 'Trip ID',
      });
    assert.equal(httpRes.status, 200);
    assert.equal(httpRes.body.distinctCount, 4);
  });

  it('supports multi-condition filters, sum/avg/min/max, distinct counts, date filters, and trends across all departments', async () => {
    // Sales: multi-condition + date filter + distinct Document Number + sum/avg/min/max
    const salesQuery = await queryDepartmentAnalytics({
      user: salesStaff,
      departmentId: 'sales',
      filters: [
        { field: 'Zone', operator: 'eq', value: 'West' },
        { field: 'GROUPNAME', operator: 'eq', value: 'WHOLESALE' },
      ],
      distinctField: 'Document Number',
      metricFields: ['Row Total', 'Quantity'],
      dateRange: 'custom',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });
    assert.equal(salesQuery.matchedRecords, 1);
    assert.equal(salesQuery.distinctCount, 1);
    assert.equal(salesQuery.metrics['Row Total'].sum, 75000);

    // Sales all dates: min/max/avg across line items
    const salesAll = await queryDepartmentAnalytics({
      user: salesStaff,
      departmentId: 'sales',
      groupBy: ['Product Category'],
      distinctField: 'Document Number',
      metricFields: ['Row Total'],
      sortBy: 'sum',
    });
    assert.equal(salesAll.distinctCount, 3);
    assert.equal(salesAll.metrics['Row Total'].sum, 395000);
    assert.equal(salesAll.metrics['Row Total'].min, 75000);
    assert.equal(salesAll.metrics['Row Total'].max, 150000);
    assert.equal(salesAll.metrics['Row Total'].average, 98750);

    // Finance: automatically keeps INR and USD separate
    const finQuery = await queryDepartmentAnalytics({
      user: adminUser,
      departmentId: 'finance',
      metricFields: ['Amount'],
    });
    assert.equal(finQuery.metrics.Amount.multiCurrency, true);
    const inr = finQuery.metrics.Amount.totalsByCurrency.find((c) => c.currency === 'INR');
    const usd = finQuery.metrics.Amount.totalsByCurrency.find((c) => c.currency === 'USD');
    assert.equal(inr.sum, 200000);
    assert.equal(usd.sum, 15000);

    // HR: distinct Employee ID + sum/avg/min/max Hours Worked
    const hrQuery = await queryDepartmentAnalytics({
      user: adminUser,
      departmentId: 'hr-workforce',
      filters: [{ field: 'Status', operator: 'eq', value: 'Present' }],
      groupBy: ['Site'],
      distinctField: 'Employee ID',
      metricFields: ['Hours Worked'],
    });
    assert.equal(hrQuery.matchedRecords, 3);
    assert.equal(hrQuery.distinctCount, 2);
    assert.equal(hrQuery.metrics['Hours Worked'].sum, 25.5);
    assert.equal(hrQuery.metrics['Hours Worked'].min, 8);
    assert.equal(hrQuery.metrics['Hours Worked'].max, 9);

    // Imports: multi-condition (APPLE + Canceled=N) + ETD date window
    const impQuery = await queryDepartmentAnalytics({
      user: adminUser,
      departmentId: 'import-procurement',
      filters: [
        { field: 'Product_Cat', operator: 'eq', value: 'APPLE' },
        { field: 'Canceled', operator: 'eq', value: 'N' },
      ],
      dateRange: 'custom',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      dateField: 'ETD',
      metricFields: ['order qty', 'Invoice Value'],
    });
    assert.equal(impQuery.matchedRecords, 1);
    assert.equal(impQuery.metrics['order qty'].sum, 1200);
    assert.equal(impQuery.metrics['Invoice Value'].sum, 24000);
  });

  it('enforces RBAC and PII blocks in the dynamic query engine', async () => {
    await assert.rejects(
      () =>
        queryDepartmentAnalytics({
          user: salesStaff,
          departmentId: 'logistics',
        }),
      (err) => err.status === 403,
    );

    await assert.rejects(
      () =>
        queryDepartmentAnalytics({
          user: adminUser,
          departmentId: 'hr-workforce',
          metricFields: ['Salary'],
        }),
      (err) => err.status === 403,
    );

    await assert.rejects(
      () =>
        queryDepartmentAnalytics({
          user: adminUser,
          departmentId: 'logistics',
          filters: [{ field: 'Driver Contact No', operator: 'contains', value: '9999' }],
        }),
      (err) => err.status === 403,
    );
  });

  it('handles Gemini provider failures, partial tool failures, and follow-up questions gracefully without 500 errors', async () => {
    // 1. Gemini provider fails immediately (e.g., 503/network outage) on the 40FT trailer question
    const failingGemini = {
      models: {
        generateContent: async () => {
          const err = new Error('Upstream provider unavailable');
          err.status = 503;
          throw err;
        },
      },
    };

    const trailerRes = await createAiChatResponse({
      message: 'How many trips did 40 feet trailers take and which were the routes?',
      user: adminUser,
      client: failingGemini,
    });
    assert.equal(trailerRes.degradedMode, true);
    assert.match(trailerRes.reply, /\*\*4\*\* distinct Trip ID/);
    assert.match(trailerRes.reply, /Mumbai - Pune \| 2/);
    assert.match(trailerRes.reply, /Nhava Sheva - Bangalore \| 1/);
    assert.match(trailerRes.reply, /Chennai - Hyderabad \| 1/);

    // 2. Conversational follow-up using history when provider is unavailable
    const followUpRes = await createAiChatResponse({
      message: 'Break those down by month',
      history: [
        {
          role: 'user',
          content: 'How many trips did 40 feet trailers take and which were the routes?',
        },
        { role: 'assistant', content: trailerRes.reply },
      ],
      user: adminUser,
      client: failingGemini,
    });
    assert.equal(followUpRes.degradedMode, true);
    assert.match(followUpRes.reply, /2026-10/);
    assert.match(followUpRes.reply, /2026-11/);

    // 3. Gemini fails on round 2 AFTER executing a mix of succeeding and failing tools -> returns partial results
    let callIdx = 0;
    const partialFailingGemini = {
      models: {
        generateContent: async () => {
          callIdx += 1;
          if (callIdx === 1) {
            return {
              functionCalls: [
                { id: 't1', name: 'get_sales_summary', args: {} },
                {
                  id: 't2',
                  name: 'query_department_records',
                  args: { departmentId: 'logistics' },
                },
              ],
              candidates: [{ content: { role: 'model', parts: [] } }],
            };
          }
          const rateErr = new Error('Rate limited');
          rateErr.status = 429;
          throw rateErr;
        },
      },
    };

    const partialRes = await createAiChatResponse({
      message: 'Show me sales and logistics',
      user: salesStaff, // salesStaff lacks logistics permission -> t1 succeeds, t2 fails 403, then Gemini 429s
      client: partialFailingGemini,
    });
    assert.equal(partialRes.degradedMode, true);
    assert.match(partialRes.reply, /395,000/); // Sales result preserved!
    assert.match(partialRes.reply, /Partial limitation/i); // Partial limitation disclosed!

    // 4. HTTP POST /api/ai/chat with invalid/empty body -> 400; valid question with no Gemini key -> 200 graceful answer
    const origKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = '';
    try {
      const httpChat = await request(app)
        .post('/api/ai/chat')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ message: 'How many trips did 40 feet trailers take and which were the routes?' });
      assert.equal(httpChat.status, 200);
      assert.match(httpChat.body.reply, /\*\*4\*\* distinct Trip ID/);
    } finally {
      process.env.GEMINI_API_KEY = origKey;
    }
  });

  it('queries complete Knowledge Base CSV files (including Trailer_Tracker_New_Format) across all rows instead of snippets', async () => {
    const trackerPath =
      'C:/Users/shyam/OneDrive/Desktop/IG-Management-Dashboard/server/storage/test/knowledge-base/1796808174942-a52f2a13-Trailer_Tracker_New_Format_02-12-2026.csv';
    const kbDoc = await KnowledgeDocument.create({
      environment: 'test',
      departmentId: 'general',
      title: 'Trailer_Tracker_New_Format_02-12-2026.csv',
      originalFilename: 'Trailer_Tracker_New_Format_02-12-2026.csv',
      storedFilename: '1796808174942-a52f2a13-Trailer_Tracker_New_Format_02-12-2026.csv',
      storedPath: trackerPath,
      fileHash: 'test-readonly-hash',
      fileType: 'csv',
      sizeBytes: 1000,
      status: 'ready',
      uploadedBy: adminUser._id,
      uploadedByName: adminUser.name,
      uploadedByEmail: adminUser.email,
    });

    const discovery = await discoverAvailableDatasets({ user: adminUser });
    const foundKb = discovery.knowledgeCsvDocuments.find(
      (d) => d.documentId === String(kbDoc._id),
    );
    assert.ok(foundKb);
    assert.equal(foundKb.recordCount, 2468);

    const trailerAnalysis = await queryDepartmentAnalytics({
      user: adminUser,
      documentId: String(kbDoc._id),
      filters: [{ field: 'Vehicle Type', operator: 'smart_contains', value: '40 feet' }],
      groupBy: ['From - To'],
      distinctField: 'DMR',
      metricFields: ['Freight', 'Total Km'],
      sortBy: 'recordCount',
      limit: 100,
    });

    assert.equal(trailerAnalysis.totalDepartmentRecordsEvaluated, 2468);
    assert.equal(trailerAnalysis.matchedRecords, 1534);
    assert.equal(trailerAnalysis.distinctCount, 1533);
    assert.equal(trailerAnalysis.totalDistinctGroups, 71);
    assert.equal(trailerAnalysis.groups[0].group, 'JNPT-BANGLORE');
    assert.equal(trailerAnalysis.groups[0].recordCount, 228);

    // Also verify Knowledge Base CSV auto-fallback when a department has 0 DepartmentRecord rows
    const savedFinRecords = await DepartmentRecord.find({
      environment: 'test',
      departmentId: 'finance',
    }).lean();
    await DepartmentRecord.deleteMany({ environment: 'test', departmentId: 'finance' });
    await KnowledgeDocument.findByIdAndUpdate(kbDoc._id, { departmentId: 'finance' });
    try {
      const countsWithKb = await getDepartmentRecordCounts({ user: adminUser });
      const finCountEntry = countsWithKb.departments.find((d) => d.departmentId === 'finance');
      assert.equal(finCountEntry.recordCount, 2468);
      assert.equal(finCountEntry.sourceType, 'knowledge_csv');

      const finSummary = await getDepartmentSummary({ user: adminUser, departmentId: 'finance' });
      assert.equal(finSummary.recordCount, 2468);
      assert.equal(finSummary.distinctDmrCount, 2467);
      assert.equal(finSummary.sourceType, 'knowledge_csv');

      const finDyn = await queryDepartmentAnalytics({
        user: adminUser,
        departmentId: 'finance',
        filters: [{ field: 'Vehicle Type', operator: 'smart_contains', value: '40ft' }],
        distinctField: 'DMR',
        metricFields: ['Freight', 'Per/km Based ON Fixed Cost'],
      });
      assert.equal(finDyn.matchedRecords, 1534);
      assert.equal(finDyn.distinctCount, 1533);
      assert.equal(finDyn.metrics.Freight.sum, 59743200);
      // Per/km is a ratio -> never naively summed in nonSummable output
      assert.equal(finDyn.metrics['Per/km Based ON Fixed Cost'].nonSummableKind, 'unit_price_or_ratio');
      assert.equal(finDyn.metrics['Per/km Based ON Fixed Cost'].sum, null);

      const searchKb = await searchDepartmentData({
        user: adminUser,
        query: 'JNPT-BANGLORE',
        departmentId: 'finance',
      });
      assert.equal(searchKb.departments[0].matchedRecords, 228);
      assert.equal(searchKb.departments[0].distinctDmrCount, 228);
    } finally {
      if (savedFinRecords.length > 0) {
        await DepartmentRecord.insertMany(savedFinRecords);
      }
    }
  });

  it('prevents balance/ID over-summing, uses Sales_Employee_Name_11, sanitizes phones, handles mixed units, and preserves history cleanly', async () => {
    // Seed Sales rows via real CSV upload pipeline with repeated Account Balance, mixed BOXTYPE, Sales_Employee_Name_11, and embedded phone
    await DepartmentRecord.deleteMany({ environment: 'test', departmentId: 'sales' });
    const phase2SalesCsv = [
      'Posting_date,Document Number,Customer/Vendor Code,Customer/Vendor Name,BP Name,Account Balance,Credit Limit,Sales_Employee_Name,Sales_Employee_Name_11,Product Category,BOXTYPE,Quantity,Row Total',
      '20261205,INV-1001,C001,ACME FRUITS 9876543210,Acme Fruits Pvt Ltd,50000,200000,BANGALORE,KAMAL,APPLES,CARTON,10,12000',
      '20261205,INV-1001,C001,ACME FRUITS 9876543210,Acme Fruits Pvt Ltd,50000,200000,BANGALORE,KAMAL,APPLES,CRATES,5,8000',
      '20261206,INV-1002,C002,BETA MART 9123456789,,25000,,MUMBAI,TARUN,ORANGES,CARTON,4,5000',
    ].join('\n');
    await uploadCsvViaApi(adminToken, 'sales', 'phase2_sales.csv', phase2SalesCsv);

    // 1. Account Balance is deduplicated by Customer/Vendor Code (50,000 + 25,000 = 75,000, NOT 125,000)
    const balQuery = await queryDepartmentAnalytics({
      user: adminUser,
      departmentId: 'sales',
      metricFields: ['Account Balance', 'Row Total', 'Document Number'],
    });
    assert.equal(balQuery.metrics['Row Total'].sum, 25000);
    assert.equal(balQuery.metrics['Account Balance'].nonSummableKind, 'entity_level_balance');
    assert.equal(balQuery.metrics['Account Balance'].distinctEntitySum, 75000);
    assert.equal(balQuery.metrics['Account Balance'].sum, null);
    assert.equal(balQuery.metrics['Document Number'].nonSummableKind, 'identifier_or_code');

    // 2. Sales_Employee_Name_11 used for Sales Employees, NOT branch/city
    const empSummary = await getSalesEmployeeSummary({ user: adminUser });
    assert.equal(empSummary.employeeNameField, 'Sales_Employee_Name_11');
    assert.equal(empSummary.employees[0].salesEmployeeName, 'KAMAL');
    assert.equal(empSummary.employees[0].branchOrLocation, 'BANGALORE');
    assert.equal(empSummary.employees[0].distinctDocumentCount, 1);

    // 3. BP Name preferred and phone numbers stripped from Customer/Vendor Name
    const topCust = await getTopCustomersBySales({ user: adminUser });
    assert.equal(topCust.customers[0].customerName, 'Acme Fruits Pvt Ltd');
    assert.equal(topCust.customers[1].customerName, 'BETA MART');
    assert.equal(sanitizeCustomerDisplayName('FRESH CO 9988776655'), 'FRESH CO');

    // 4. Mixed packaging units flagged explicitly
    const salesSum = await getSalesSummary({ user: adminUser });
    assert.equal(salesSum.distinctDocumentCount, 2);
    assert.equal(salesSum.totalRecords, 3);
    assert.equal(salesSum.unitSummary.hasMixedUnits, true);
    assert.equal(salesSum.unitSummary.primaryUnit, 'mixed packaging units');
    assert.match(salesSum.unitSummary.unitNote, /mixed packaging units.*not solely cartons/i);

    // 5. History normalization: drops leading model, merges same-role, drops failed, retains >1000 chars
    const longText = 'A'.repeat(2500);
    const norm = normalizeHistory([
      { role: 'assistant', content: 'Leading model turn should be dropped' },
      { role: 'user', content: 'First failed', failed: true },
      { role: 'user', content: 'Question 1' },
      { role: 'user', content: 'Clarification 1' },
      { role: 'assistant', content: longText },
    ]);
    assert.equal(norm.length, 2);
    assert.equal(norm[0].role, 'user');
    assert.equal(norm[0].parts[0].text, 'Question 1\n\nClarification 1');
    assert.equal(norm[1].role, 'model');
    assert.equal(norm[1].parts[0].text.length, 2500);

    // 6. NL fallback: affirmative follow-up + metric selection + no duplicate table column
    const effectiveYes = buildEffectiveQuestionContext('Yes', [
      { role: 'user', content: 'Show inventory summary' },
      { role: 'assistant', content: 'Stock is 226,458 units. Would you like a breakdown by warehouse?' },
    ]);
    assert.match(effectiveYes, /breakdown by warehouse/i);

    const chosenMetrics = chooseMetricFields(
      { numericFields: ['Row Total', 'Quantity'], csvMapping: { amountColumn: 'Row Total' } },
      'What are total sales?',
    );
    assert.deepEqual(chosenMetrics, ['Row Total']);

    const tableText = formatDynamicQueryResultText({
      hasData: true,
      departmentName: 'Sales',
      matchedRecords: 3,
      groupByFields: ['Zone'],
      groups: [{ group: 'South', recordCount: 3 }],
      metrics: {},
    });
    assert.ok(!tableText.includes('| Records | Records |'));
    assert.ok(tableText.includes('| Zone | Records |'));
  });
});
