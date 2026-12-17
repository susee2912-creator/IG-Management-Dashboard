import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.APP_ENV = 'test';
process.env.JWT_SECRET = 'test-suite-jwt-secret';

const { createApp } = await import('../app.js');
const { connectDatabase, disconnectDatabase } = await import('../config/db.js');
const { signToken } = await import('../middleware/auth.js');
const { AuditLog } = await import('../models/AuditLog.js');
const { CsvUpload } = await import('../models/CsvUpload.js');
const { Department } = await import('../models/Department.js');
const { DepartmentRecord } = await import('../models/DepartmentRecord.js');
const { User } = await import('../models/User.js');
const { ensureDefaultDepartments } = await import('../services/auditService.js');
const {
  analyzeDepartmentData,
  compareDepartmentPeriods,
  getCompanyWideSummary,
  getDepartmentRecordCounts,
  getDepartmentSchema,
  getDepartmentSummary,
  getDepartmentTrends,
  getFinanceSummary,
  getHrWorkforceSummary,
  getImportContainerCount,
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
  searchDepartmentData,
} = await import('../services/aiDataService.js');
const { createAiChatResponse } = await import('../services/aiService.js');
const {
  computeRowHash,
  isSuspiciousOperationalDate,
  parseFlexibleDate,
  suggestMapping,
} = await import('../services/csvService.js');

let mongod;
let app;
let adminUser;
let importOnlyUser;
let salesUser;
let inventoryUser;
let adminToken;
let importOnlyToken;
let salesToken;
const tempUploadedPaths = [];

async function insertDeptRecord({ departmentId, data, canonical = {}, recordDate = null }) {
  const rowHash = computeRowHash(data);
  return DepartmentRecord.create({
    departmentId,
    environment: 'test',
    recordDate,
    canonical,
    data,
    rowHash,
    sourceType: 'csv',
    createdBy: adminUser._id,
    createdByName: adminUser.name,
  });
}

describe('Comprehensive Company-Wide AI Assistant & Upload Pipeline', () => {
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDatabase(mongod.getUri('ig_dashboard_test'));
    await ensureDefaultDepartments();

    const passwordHash = await bcrypt.hash('TestPass123!', 10);
    adminUser = await User.create({
      name: 'Super Admin',
      email: 'admin@test.local',
      passwordHash,
      role: 'super_admin',
      assignedDepartments: ['*'],
      isActive: true,
    });
    importOnlyUser = await User.create({
      name: 'Import Staff',
      email: 'import@test.local',
      passwordHash,
      role: 'department_staff',
      assignedDepartments: ['import-procurement'],
      isActive: true,
    });
    salesUser = await User.create({
      name: 'Sales Staff',
      email: 'sales@test.local',
      passwordHash,
      role: 'department_staff',
      assignedDepartments: ['sales'],
      isActive: true,
    });
    inventoryUser = await User.create({
      name: 'Inventory Staff',
      email: 'inventory@test.local',
      passwordHash,
      role: 'department_staff',
      assignedDepartments: ['inventory'],
      isActive: true,
    });

    adminToken = signToken(adminUser);
    importOnlyToken = signToken(importOnlyUser);
    salesToken = signToken(salesUser);
    app = createApp();

    // Seed Imports (3 records across INR & USD, 1 canceled)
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
            secondaryMetricColumn: '',
            secondaryMetricLabel: 'Secondary Metric',
            duplicateKeyColumns: [],
          },
        },
      },
    );

    await insertDeptRecord({
      departmentId: 'import-procurement',
      recordDate: new Date('2026-12-01T00:00:00Z'),
      canonical: {
        primaryId: 'DOC-1001',
        category: 'Apple',
        status: 'C',
        location: 'Nhava Sheva',
        quantity: 100,
        amount: 250000,
      },
      data: {
        'Document Number': '1001',
        'Document Status': 'C',
        Canceled: 'N',
        Product_Cat: 'Apple',
        'COUNTRY OF ORIGIN': 'USA',
        PORT: 'Nhava Sheva',
        'Shipping Line': 'Maersk',
        'Customer/Vendor Ref. No.': 'CONT-001',
        'Document Currency': 'INR',
        'Invoice Value': '250000',
        DUTY: '25000',
        'order qty': '100',
      },
    });
    await insertDeptRecord({
      departmentId: 'import-procurement',
      recordDate: new Date('2026-12-02T00:00:00Z'),
      canonical: {
        primaryId: 'DOC-1002',
        category: 'Apple',
        status: 'O',
        location: 'Nhava Sheva',
        quantity: 50,
        amount: 10000,
      },
      data: {
        'Document Number': '1002',
        'Document Status': 'O',
        Canceled: 'N',
        Product_Cat: 'Apple',
        'COUNTRY OF ORIGIN': 'USA',
        PORT: 'Nhava Sheva',
        'Shipping Line': 'MSC',
        'Customer/Vendor Ref. No.': 'CONT-001',
        'Document Currency': 'USD',
        'Invoice Value': '10000',
        DUTY: '1200',
        'order qty': '50',
      },
    });
    await insertDeptRecord({
      departmentId: 'import-procurement',
      recordDate: new Date('2026-12-03T00:00:00Z'),
      canonical: {
        primaryId: 'DOC-1003',
        category: 'Kiwi',
        status: 'C',
        location: 'Chennai',
        quantity: 200,
        amount: 50000,
      },
      data: {
        'Document Number': '1003',
        'Document Status': 'C',
        Canceled: 'Y',
        Product_Cat: 'Kiwi',
        'COUNTRY OF ORIGIN': 'New Zealand',
        PORT: 'Chennai',
        'Shipping Line': 'Maersk',
        'Customer/Vendor Ref. No.': 'CONT-002',
        'Document Currency': 'INR',
        'Invoice Value': '50000',
        DUTY: '0',
        'order qty': '200',
      },
    });

    // Seed Inventory (2 records with List Price & Rate)
    await Department.updateOne(
      { id: 'inventory' },
      {
        $set: {
          csvMapping: {
            dateColumn: 'DATE',
            primaryKeyColumn: 'BatchNum',
            categoryColumn: 'Product Category',
            statusColumn: '',
            locationColumn: 'Location',
            quantityColumn: 'Quantity',
            amountColumn: 'List Price',
            secondaryMetricColumn: 'Rate',
            secondaryMetricLabel: 'Rate',
            duplicateKeyColumns: [],
          },
        },
      },
    );

    await insertDeptRecord({
      departmentId: 'inventory',
      recordDate: new Date('2026-12-07T00:00:00Z'),
      canonical: {
        primaryId: 'BATCH-1',
        category: 'Apple',
        location: 'Mumbai WH',
        quantity: 450,
        amount: 100,
        secondaryMetric: 45000,
      },
      data: {
        BatchNum: 'BATCH-1',
        IntrSerial: 'SER-1',
        'Product Category': 'Apple',
        'Warehouse Name': 'Mumbai WH',
        Location: 'Mumbai WH',
        Zone: 'West',
        Aging: '0-15 Days',
        BOXTYPE: 'CARTON',
        Quantity: '450',
        'List Price': '100',
        Rate: '45000',
      },
    });
    await insertDeptRecord({
      departmentId: 'inventory',
      recordDate: new Date('2026-12-07T00:00:00Z'),
      canonical: {
        primaryId: 'BATCH-2',
        category: 'Kiwi',
        location: 'Delhi WH',
        quantity: 150,
        amount: 200,
        secondaryMetric: 30000,
      },
      data: {
        BatchNum: 'BATCH-2',
        IntrSerial: 'SER-2',
        'Product Category': 'Kiwi',
        'Warehouse Name': 'Delhi WH',
        Location: 'Delhi WH',
        Zone: 'North',
        Aging: '16-30 Days',
        BOXTYPE: 'CARTON',
        Quantity: '150',
        'List Price': '200',
        Rate: '30000',
      },
    });

    // Seed Sales (3 records across Nov & Dec 2026 for month-over-month comparisons)
    await Department.updateOne(
      { id: 'sales' },
      {
        $set: {
          csvMapping: {
            dateColumn: 'Posting_date',
            primaryKeyColumn: 'Customer/Vendor Code',
            categoryColumn: 'Product Category',
            statusColumn: '',
            locationColumn: 'Zone',
            quantityColumn: 'Quantity',
            amountColumn: 'Row Total',
            secondaryMetricColumn: '',
            secondaryMetricLabel: 'Secondary Metric',
            duplicateKeyColumns: [],
          },
        },
      },
    );

    await insertDeptRecord({
      departmentId: 'sales',
      recordDate: parseFlexibleDate('20261115'),
      canonical: {
        primaryId: 'C001',
        category: 'Apple',
        location: 'West',
        quantity: 15,
        amount: 30000,
      },
      data: {
        'Document Number': 'S-090',
        Posting_date: '20261115',
        'Customer/Vendor Code': 'C001',
        'Customer/Vendor Name': 'ALPHA FRUITS',
        'Mobile Phone': '9999999999',
        'Account Balance': '123456',
        'Sales Employee': '12',
        Sales_Employee_Name: 'EMP-A',
        'Product Category': 'Apple',
        VARIETY: 'RED DELICIOUS',
        'Item/Service Description': 'Apple Red Delicious 18kg',
        Quantity: '15',
        'Row Total': '30000',
        Zone: 'West',
        GROUPNAME: 'WHOLESALE',
        'Group Name': 'CUSTOMER MUMBAI',
        'BP Type': 'C',
      },
    });
    await insertDeptRecord({
      departmentId: 'sales',
      recordDate: parseFlexibleDate('20261205'),
      canonical: {
        primaryId: 'C001',
        category: 'Apple',
        location: 'West',
        quantity: 25,
        amount: 50000,
      },
      data: {
        'Document Number': 'S-100',
        Posting_date: '20261205',
        'Customer/Vendor Code': 'C001',
        'Customer/Vendor Name': 'ALPHA FRUITS',
        'Mobile Phone': '9999999999',
        'Account Balance': '123456',
        'Sales Employee': '12',
        Sales_Employee_Name: 'EMP-A',
        'Product Category': 'Apple',
        VARIETY: 'WASHINGTON',
        'Item/Service Description': 'Apple Washington 20kg',
        Quantity: '25',
        'Row Total': '50000',
        Zone: 'West',
        GROUPNAME: 'WHOLESALE',
        'Group Name': 'CUSTOMER MUMBAI',
        'BP Type': 'C',
      },
    });
    await insertDeptRecord({
      departmentId: 'sales',
      recordDate: parseFlexibleDate('20261206'),
      canonical: {
        primaryId: 'C002',
        category: 'Kiwi',
        location: 'South',
        quantity: 10,
        amount: 20000,
      },
      data: {
        'Document Number': 'S-101',
        Posting_date: '20261206',
        'Customer/Vendor Code': 'C002',
        'Customer/Vendor Name': 'BETA MART',
        'Mobile Phone': '8888888888',
        'Account Balance': '654321',
        'Sales Employee': '15',
        Sales_Employee_Name: 'EMP-B',
        'Product Category': 'Kiwi',
        VARIETY: 'GREEN',
        'Item/Service Description': 'Kiwi Green 10kg',
        Quantity: '10',
        'Row Total': '20000',
        Zone: 'South',
        GROUPNAME: 'SUPERMARKET',
        'Group Name': 'CUSTOMER BANGALORE',
        'BP Type': 'C',
      },
    });
  });

  after(async () => {
    for (const filePath of tempUploadedPaths) {
      await fs.rm(filePath, { force: true });
    }
    await disconnectDatabase();
    if (mongod) await mongod.stop();
  });

  it('parses compact YYYYMMDD dates, rejects invalid/non-date strings, and flags suspicious historical dates', () => {
    const valid = parseFlexibleDate('20261205');
    assert.ok(valid instanceof Date);
    assert.equal(valid.toISOString().slice(0, 10), '2026-12-05');
    assert.equal(parseFlexibleDate('20260230'), 'invalid');
    assert.equal(parseFlexibleDate('2026-02-31'), 'invalid');
    assert.equal(parseFlexibleDate('1010'), 'invalid');
    assert.equal(parseFlexibleDate('CIF'), 'invalid');
    assert.equal(isSuspiciousOperationalDate(parseFlexibleDate('13-05-1956')), true);
    assert.equal(isSuspiciousOperationalDate(parseFlexibleDate('01-04-2025')), false);

    const suggested = suggestMapping([
      'Document Number',
      'Document Status',
      'Canceled',
      'Customer/Vendor Ref. No.',
      'Product_Cat',
      'ETD',
      'ETA',
      'Posting Date',
      'Invoice Value',
      'DUTY',
      'order qty',
      'DISPATCH LOCATION',
      'Type',
      'No of Container',
    ]);
    assert.equal(suggested.dateColumn, 'Posting Date');
    assert.equal(suggested.primaryKeyColumn, 'Document Number');
    assert.equal(suggested.amountColumn, 'Invoice Value');
    assert.equal(suggested.quantityColumn, 'order qty');
  });

  it('returns accurate department-wise record counts with Sales and Inventory separated and RBAC enforced', async () => {
    const adminCounts = await getDepartmentRecordCounts({ user: adminUser });
    assert.equal(adminCounts.totalRecords, 8);
    assert.deepEqual(
      adminCounts.departments.map((d) => d.departmentId),
      ['sales', 'inventory', 'import-procurement', 'logistics', 'finance', 'hr-workforce'],
    );

    const restrictedCounts = await getDepartmentRecordCounts({ user: importOnlyUser });
    assert.equal(restrictedCounts.departments.length, 1);
    assert.equal(restrictedCounts.departments[0].departmentId, 'import-procurement');
  });

  it('calculates total sales amount, zone rankings, top products, top customers, employee totals, and period comparisons with currency and no personal PII', async () => {
    const summary = await getSalesSummary({ user: salesUser });
    assert.equal(summary.supported, true);
    assert.equal(summary.totalRecords, 3);
    assert.equal(summary.distinctDocumentCount, 3);
    assert.equal(summary.totalProductQuantity, 50);
    assert.equal(summary.rawRowTotalSum, 100000);
    assert.equal(summary.currency, 'INR');

    const byZone = await getSalesByZone({ user: salesUser });
    assert.equal(byZone.zones[0].zone, 'West');
    assert.equal(byZone.zones[0].rawRowTotalSum, 80000);
    assert.equal(byZone.zones[1].zone, 'South');
    assert.equal(byZone.zones[1].rawRowTotalSum, 20000);

    const topProducts = await getSalesTopProducts({ user: salesUser, groupBy: 'category' });
    assert.equal(topProducts.products[0].product, 'Apple');
    assert.equal(topProducts.products[0].rawRowTotalSum, 80000);

    const topCustomers = await getTopCustomersBySales({ user: salesUser });
    assert.equal(topCustomers.supported, true);
    assert.equal(topCustomers.customers[0].customerName, 'ALPHA FRUITS');
    assert.equal(topCustomers.customers[0].rawRowTotalSum, 80000);
    assert.equal(JSON.stringify(topCustomers).includes('9999999999'), false);

    const employees = await getSalesEmployeeSummary({ user: salesUser });
    assert.equal(employees.employees[0].salesEmployeeName, 'EMP-A');
    assert.equal(employees.employees[0].rawRowTotalSum, 80000);

    const byType = await getSalesByCustomerType({ user: salesUser, groupBy: 'segment' });
    assert.equal(byType.customerTypes[0].rawRowTotalSum, 80000);

    // Compare Dec 2026 vs Nov 2026
    const comparison = await compareDepartmentPeriods({
      user: salesUser,
      departmentId: 'sales',
      periodType: 'custom',
      currentStart: '2026-12-01',
      currentEnd: '2026-12-31',
      previousStart: '2026-11-01',
      previousEnd: '2026-11-30',
    });
    assert.equal(comparison.currentPeriod.rawTotalAmount, 70000);
    assert.equal(comparison.previousPeriod.rawTotalAmount, 30000);
    assert.equal(comparison.changes.amountDelta, 40000);

    const trends = await getDepartmentTrends({
      user: salesUser,
      departmentId: 'sales',
      granularity: 'month',
    });
    assert.equal(trends.timeline.length, 2);
  });

  it('verifies Inventory Rate = Quantity * List Price dynamically and refuses unconfirmed Quantity * Rate multiplication', async () => {
    const inv = await getInventorySummary({ user: inventoryUser });
    assert.equal(inv.departmentId, 'inventory');
    assert.equal(inv.totalRecords, 2);
    assert.equal(inv.totalProductQuantity, 600);
    assert.equal(inv.unitSummary.primaryUnit, 'CARTON');
    assert.equal(inv.valuation.valuationConfirmed, true);
    assert.equal(inv.valuation.valuationBasis, 'rate_line_total');
    assert.equal(inv.valuation.totalValue, 75000);
    assert.equal(inv.valuation.estimatedValueUsingRate, undefined);

    const byZone = await getInventoryBreakdown({ user: inventoryUser, groupBy: 'zone' });
    assert.equal(byZone.valuationConfirmed, true);
    assert.equal(byZone.breakdown[0].group, 'West');
    assert.equal(byZone.breakdown[0].totalValue, 45000);

    // Search dynamically across permitted departments without hardcoding products
    const adminAppleSearch = await searchDepartmentData({ user: adminUser, query: 'Apple' });
    assert.equal(adminAppleSearch.departments.some((d) => d.departmentId === 'sales'), true);
    assert.equal(adminAppleSearch.departments.some((d) => d.departmentId === 'inventory'), true);

    const invOnlySearch = await searchDepartmentData({ user: inventoryUser, query: 'Apple' });
    assert.equal(invOnlySearch.departments.length, 1);
    assert.equal(invOnlySearch.departments[0].departmentId, 'inventory');
    assert.equal(invOnlySearch.departments[0].valuation.totalValue, 45000);
  });

  it('marks Inventory valuation unconfirmed when Rate and List Price relationship cannot be verified', async () => {
    const temp = await insertDeptRecord({
      departmentId: 'inventory',
      recordDate: new Date('2026-12-07T00:00:00Z'),
      canonical: {
        primaryId: 'BATCH-UNCONFIRMED',
        category: 'Plum',
        location: 'Pune WH',
        quantity: 100,
        amount: 50,
        secondaryMetric: 45,
      },
      data: {
        BatchNum: 'BATCH-UNCONFIRMED',
        'Product Category': 'Plum',
        Location: 'Pune WH',
        Zone: 'West',
        Quantity: '100',
        'List Price': '50',
        Rate: '45',
      },
    });

    const summary = await getInventorySummary({ user: inventoryUser });
    assert.equal(summary.valuation.valuationConfirmed, false);
    assert.equal(summary.valuation.totalValue, null);
    assert.match(summary.valuation.description, /cannot yet be confirmed/i);

    await DepartmentRecord.deleteOne({ _id: temp._id });
  });

  it('keeps Import Invoice Value and DUTY grouped strictly by Document Currency and separates active vs canceled', async () => {
    const fin = await getImportFinancialSummary({ user: importOnlyUser });
    assert.equal(fin.totalRecords, 3);
    assert.equal(fin.totalsByCurrency.length, 2);

    const inr = fin.totalsByCurrency.find((c) => c.currency === 'INR');
    const usd = fin.totalsByCurrency.find((c) => c.currency === 'USD');
    assert.equal(inr.totalInvoiceValue, 300000);
    assert.equal(inr.activeInvoiceValueExcludingCanceled, 250000);
    assert.equal(inr.totalDuty, 25000);
    assert.equal(usd.totalInvoiceValue, 10000);
    assert.equal(usd.activeInvoiceValueExcludingCanceled, 10000);

    const containers = await getImportContainerCount({ user: importOnlyUser });
    assert.equal(containers.containerCount, 2);
    assert.equal(containers.activeContainerCountExcludingCanceled, 1);

    const statuses = await getImportDocumentStatusSummary({ user: importOnlyUser });
    assert.equal(statuses.statuses[0].code, 'C');

    const byOrigin = await getImportShipmentBreakdown({
      user: importOnlyUser,
      groupBy: 'origin',
    });
    assert.equal(byOrigin.breakdown[0].invoiceValueByCurrency.length, 2);
  });

  it('flags malformed container refs, constant Type/No of Container, suspicious origins, historical dates, and supports dateField filtering', async () => {
    const dirtyDocs = await Promise.all([
      insertDeptRecord({
        departmentId: 'import-procurement',
        recordDate: parseFlexibleDate('10-04-2025'),
        canonical: {
          primaryId: '9001',
          category: 'APPLE',
          status: 'C',
          location: 'MUMBAI WH',
          quantity: 1200,
          amount: 0,
        },
        data: {
          'Document Number': '9001',
          'Document Status': 'C',
          Canceled: 'Y',
          Product_Cat: 'APPLE',
          'COUNTRY OF ORIGIN': 'NAVI MUMBAI',
          PORT: 'Nhava Sheva',
          'Customer/Vendor Ref. No.': 'HLB..',
          'Document Currency': 'INR',
          'Invoice Value': '0',
          DUTY: '',
          'order qty': '1200',
          'Posting Date': '10-04-2025',
          ETD: '01-03-2025',
          ETA: '28-03-2025',
          'Port/CFS dispatch to WH Date': '13-05-1956',
          Type: '2026-12-05',
          'No of Container': '1',
        },
      }),
      insertDeptRecord({
        departmentId: 'import-procurement',
        recordDate: parseFlexibleDate('15-05-2025'),
        canonical: {
          primaryId: '9002',
          category: 'KIWI',
          status: 'C',
          location: 'DELHI WH',
          quantity: 800,
          amount: 5000,
        },
        data: {
          'Document Number': '9002',
          'Document Status': 'C',
          Canceled: 'N',
          Product_Cat: 'KIWI',
          'COUNTRY OF ORIGIN': 'NEW ZEALAND',
          PORT: 'ENNORE',
          'Customer/Vendor Ref. No.': 'CGMU5086252',
          'Document Currency': 'USD',
          'Invoice Value': '5000',
          DUTY: '',
          'order qty': '800',
          'Posting Date': '15-05-2025',
          ETD: '10-04-2025',
          ETA: '05-05-2025',
          'Scan Copy Date': '03-06-1966',
          Type: '2026-12-05',
          'No of Container': '1',
        },
      }),
    ]);

    try {
      const qualityRes = await request(app)
        .get('/api/ai/data/import/quality')
        .set('Authorization', `Bearer ${importOnlyToken}`);
      assert.equal(qualityRes.status, 200);
      assert.equal(qualityRes.body.rowCounts.totalRecords, 5);
      assert.equal(qualityRes.body.rowCounts.activeRecordsCount, 3);
      assert.equal(qualityRes.body.rowCounts.canceledRecordsCount, 2);
      assert.equal(qualityRes.body.containerReferences.all.isoStandardRefCount, 1);
      assert.ok(
        qualityRes.body.containerReferences.all.sampleMalformedRefs.some(
          (r) => r.ref === 'HLB..',
        ),
      );
      assert.equal(qualityRes.body.countryOfOriginAudit.suspiciousNonCountryRowCount, 1);
      assert.equal(qualityRes.body.typeColumnAudit.isConstantDateLikeValue, true);

      const dispatchAudit = qualityRes.body.dateColumnsAudit.find(
        (d) => d.column === 'Port/CFS dispatch to WH Date',
      );
      assert.equal(dispatchAudit.suspiciousHistoricalOrFutureCount, 1);
      assert.deepEqual(dispatchAudit.suspiciousYears, [1956]);

      const etdFiltered = await getImportContainerCount({
        user: importOnlyUser,
        dateRange: 'custom',
        startDate: '2025-04-01',
        endDate: '2025-04-30',
        dateField: 'ETD',
      });
      assert.equal(etdFiltered.totalRecords, 1);
      assert.equal(etdFiltered.dateFieldUsed, 'ETD');
      assert.equal(etdFiltered.strictIsoContainerCountActive, 1);

      const originBreakdown = await getImportShipmentBreakdown({
        user: importOnlyUser,
        groupBy: 'origin',
        includeCanceled: 'both',
      });
      const naviRow = originBreakdown.breakdown.find((g) => g.group === 'NAVI MUMBAI');
      assert.equal(naviRow.dataQualityFlag, 'suspicious_non_country_origin');
      assert.equal(naviRow.canceledRecordCount, 1);
      assert.equal(naviRow.activeRecordCount, 0);
    } finally {
      await DepartmentRecord.deleteMany({ _id: { $in: dirtyDocs.map((d) => d._id) } });
    }
  });

  it('supports company-wide summary for Super Admin and enforces RBAC + personal field blocking', async () => {
    const companySummary = await getCompanyWideSummary({ user: adminUser });
    assert.equal(companySummary.scope, 'company-wide');
    assert.equal(companySummary.permittedDepartmentCount, 6);
    assert.equal(companySummary.departmentsWithDataCount, 3);
    assert.equal(companySummary.totalRecords, 8);

    const salesScoped = await getCompanyWideSummary({ user: salesUser });
    assert.equal(salesScoped.scope, 'permitted-departments-only');
    assert.equal(salesScoped.permittedDepartmentCount, 1);
    assert.equal(salesScoped.departments[0].departmentId, 'sales');

    // Schema & dynamic analysis
    const schema = await getDepartmentSchema({ user: salesUser, departmentId: 'sales' });
    assert.equal(schema.queryableFields.includes('Mobile Phone'), false);

    await assert.rejects(
      () =>
        analyzeDepartmentData({
          user: salesUser,
          departmentId: 'sales',
          groupByField: 'Mobile Phone',
        }),
      (err) => err.status === 403,
    );

    const dynamicZones = await analyzeDepartmentData({
      user: salesUser,
      departmentId: 'sales',
      groupByField: 'Zone',
      sortBy: 'amount',
    });
    assert.equal(dynamicZones.groups[0].group, 'West');
    assert.equal(dynamicZones.groups[0].totalAmount, 80000);

    // Unauthorized HTTP access rejected
    const res = await request(app)
      .get('/api/ai/data/sales/summary')
      .set('Authorization', `Bearer ${importOnlyToken}`);
    assert.equal(res.status, 403);
  });

  it('reports 0 records for Logistics, Finance, and HR until data is uploaded, then exposes new uploads automatically', async () => {
    assert.equal((await getLogisticsSummary({ user: adminUser })).recordCount, 0);
    assert.equal((await getFinanceSummary({ user: adminUser })).recordCount, 0);
    assert.equal((await getHrWorkforceSummary({ user: adminUser })).recordCount, 0);

    const financeCsv = Buffer.from(
      'Posting Date,Voucher No,Expense Category,Status,Branch,Currency,Amount\n' +
        '20261208,FIN-1,Cold Storage Power,Posted,Mumbai,INR,45000\n' +
        '20261208,FIN-2,Freight,Posted,Delhi,INR,30000\n',
      'utf8',
    );
    const previewRes = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'finance')
      .attach('file', financeCsv, 'finance_dec.csv');
    assert.equal(previewRes.status, 200);

    const confirmRes = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'finance')
      .field('mapping', JSON.stringify(previewRes.body.mapping))
      .field('saveMapping', 'true')
      .attach('file', financeCsv, 'finance_dec.csv');
    assert.equal(confirmRes.status, 201);
    if (confirmRes.body.upload?.storedPath) {
      tempUploadedPaths.push(confirmRes.body.upload.storedPath);
    }

    const finSummary = await getFinanceSummary({ user: adminUser });
    assert.equal(finSummary.hasData, true);
    assert.equal(finSummary.recordCount, 2);
    assert.equal(finSummary.amountSummary.totalAmount, 75000);
    assert.equal(finSummary.amountSummary.currency, 'INR');
  });

  it('supports Super Admin-only upload batch deletion without affecting other batches or departments', async () => {
    const salesBatchCsv = Buffer.from(
      'Posting_date,Customer/Vendor Code,Product Category,Zone,Quantity,Row Total,Document Number\n' +
        '20261208,C099,Mango,West,40,12000,S-900\n',
      'utf8',
    );
    const preview = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${salesToken}`)
      .field('departmentId', 'sales')
      .attach('file', salesBatchCsv, 'sales_extra.csv');
    assert.equal(preview.status, 200);

    const confirm = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${salesToken}`)
      .field('departmentId', 'sales')
      .field('mapping', JSON.stringify(preview.body.mapping))
      .attach('file', salesBatchCsv, 'sales_extra.csv');
    assert.equal(confirm.status, 201);
    const uploadId = confirm.body.upload._id;
    if (confirm.body.upload?.storedPath) {
      tempUploadedPaths.push(confirm.body.upload.storedPath);
    }

    assert.equal((await getSalesSummary({ user: adminUser })).rawRowTotalSum, 112000);

    const deleteRes = await request(app)
      .delete(`/api/uploads/${uploadId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(deleteRes.status, 200);
    assert.equal((await getSalesSummary({ user: adminUser })).rawRowTotalSum, 100000);
    assert.equal(await CsvUpload.findById(uploadId), null);
    assert.ok(
      await AuditLog.findOne({ action: 'DELETE_UPLOAD', targetId: String(uploadId) }),
    );
  });

  it('executes approved Gemini function calls and blocks unapproved tool names', async () => {
    let callCount = 0;
    const mockClient = {
      models: {
        generateContent: async () => {
          callCount += 1;
          if (callCount === 1) {
            return {
              functionCalls: [
                { id: 'c1', name: 'get_sales_summary', args: {} },
                { id: 'c2', name: 'run_raw_mongo_query', args: { collection: 'users' } },
              ],
              candidates: [{ content: { role: 'model', parts: [] } }],
            };
          }
          return {
            text: 'Raw Sales total is 100,000 across 3 records.',
            modelVersion: 'gemini-test',
            functionCalls: [],
          };
        },
      },
    };

    const result = await createAiChatResponse({
      message: 'What is the total sales amount?',
      user: salesUser,
      client: mockClient,
    });

    assert.equal(result.provider, 'google-gemini');
    assert.equal(result.toolsUsed.length, 2);
    assert.deepEqual(result.toolsUsed[0], {
      name: 'get_sales_summary',
      authorized: true,
      supported: true,
    });
    assert.deepEqual(result.toolsUsed[1], {
      name: 'run_raw_mongo_query',
      authorized: true,
      supported: false,
    });
  });

  it('replaces existing records exclusively for Inventory and Imports with failure rollback while keeping Sales append behavior', async () => {
    // 1. Inventory replacement: preview flags replaceExistingOnConfirm, confirm replaces old records, preserves history & audits
    const inv1 = Buffer.from(
      'DATE,BatchNum,Product Category,Warehouse Name,Quantity,List Price,Rate,BOXTYPE\n' +
        '2026-12-01,B-OLD-1,Apple,Nhava Sheva,10,50,500,CARTON\n' +
        '2026-12-01,B-KEEP-1,Kiwi,Delhi,20,100,2000,CARTON\n',
      'utf8',
    );
    const invPreview1 = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'inventory')
      .attach('file', inv1, 'inventory_batch1.csv');
    assert.equal(invPreview1.status, 200);
    assert.equal(invPreview1.body.replaceExistingOnConfirm, true);

    const invConfirm1 = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'inventory')
      .field('mapping', JSON.stringify(invPreview1.body.mapping))
      .field('saveMapping', 'true')
      .attach('file', inv1, 'inventory_batch1.csv');
    assert.equal(invConfirm1.status, 201);
    if (invConfirm1.body.upload?.storedPath) tempUploadedPaths.push(invConfirm1.body.upload.storedPath);

    // Upload new Inventory CSV containing overlapping row + new row (stale B-OLD-1 omitted)
    const inv2 = Buffer.from(
      'DATE,BatchNum,Product Category,Warehouse Name,Quantity,List Price,Rate,BOXTYPE\n' +
        '2026-12-01,B-KEEP-1,Kiwi,Delhi,20,100,2000,CARTON\n' +
        '2026-12-09,B-NEW-2,Mango,Pune,30,200,6000,CARTON\n',
      'utf8',
    );
    const invPreview2 = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'inventory')
      .attach('file', inv2, 'inventory_batch2.csv');
    assert.equal(invPreview2.status, 200);
    assert.equal(invPreview2.body.replaceExistingOnConfirm, true);
    assert.equal(invPreview2.body.existingRecordCount, 2);
    assert.equal(invPreview2.body.summary.inDbDuplicatesCount, 0);

    const invConfirm2 = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'inventory')
      .field('mapping', JSON.stringify(invPreview2.body.mapping))
      .field('saveMapping', 'true')
      .attach('file', inv2, 'inventory_batch2.csv');
    assert.equal(invConfirm2.status, 201);
    assert.equal(invConfirm2.body.replaceMode, true);
    assert.equal(invConfirm2.body.replacedPreviousRecordsCount, 2);
    if (invConfirm2.body.upload?.storedPath) tempUploadedPaths.push(invConfirm2.body.upload.storedPath);

    const invDocs = await DepartmentRecord.find({
      environment: 'test',
      departmentId: 'inventory',
    }).lean();
    assert.equal(invDocs.length, 2);
    assert.ok(!invDocs.some((d) => d.data?.BatchNum === 'B-OLD-1'));
    assert.ok(invDocs.some((d) => d.data?.BatchNum === 'B-NEW-2'));

    const invSummary = await getInventorySummary({ user: adminUser });
    assert.equal(invSummary.totalProductQuantity, 50);
    assert.equal(invSummary.valuation.totalValue, 8000);

    // History and audit logs for Inventory preserved across replacement
    const invUploads = await CsvUpload.find({
      environment: 'test',
      departmentId: 'inventory',
    });
    assert.ok(invUploads.some((u) => u.originalFilename === 'inventory_batch1.csv'));
    assert.ok(invUploads.some((u) => u.originalFilename === 'inventory_batch2.csv'));
    const invAudit = await AuditLog.findOne({
      environment: 'test',
      action: 'UPLOAD_CSV',
      departmentId: 'inventory',
      targetId: String(invConfirm2.body.upload._id),
    });
    assert.ok(invAudit);
    assert.equal(invAudit.details.replaceMode, true);

    // 2. Rollback check: if validation or insertMany fails, existing Inventory dataset is retained completely
    const badHeaderInv = Buffer.from('WRONG_COL\n123\n', 'utf8');
    const badConfirm = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'inventory')
      .attach('file', badHeaderInv, 'bad_inventory.csv');
    assert.equal(badConfirm.status, 400);
    assert.equal(
      await DepartmentRecord.countDocuments({ environment: 'test', departmentId: 'inventory' }),
      2,
    );

    const origInsertMany = DepartmentRecord.insertMany.bind(DepartmentRecord);
    let failOnce = true;
    DepartmentRecord.insertMany = async (...args) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('Simulated DB write error during replacement');
      }
      return origInsertMany(...args);
    };
    try {
      const failConfirm = await request(app)
        .post('/api/uploads/confirm')
        .set('Authorization', `Bearer ${adminToken}`)
        .field('departmentId', 'inventory')
        .field('mapping', JSON.stringify(invPreview2.body.mapping))
        .attach('file', inv1, 'inventory_failed_replace.csv');
      assert.equal(failConfirm.status, 500);
    } finally {
      DepartmentRecord.insertMany = origInsertMany;
    }

    const restoredInv = await DepartmentRecord.find({
      environment: 'test',
      departmentId: 'inventory',
    }).lean();
    assert.equal(restoredInv.length, 2);
    assert.ok(restoredInv.some((d) => d.data?.BatchNum === 'B-NEW-2'));
    assert.equal(
      await CsvUpload.countDocuments({
        environment: 'test',
        departmentId: 'inventory',
        originalFilename: 'inventory_failed_replace.csv',
      }),
      0,
    );

    // 3. Imports replacement: replaces existing Imports records and preserves history
    const imp1 = Buffer.from(
      'Posting Date,Document Number,Product_Cat,PORT,order qty,Invoice Value,Document Currency,Canceled\n' +
        '01-12-2026,IMP-OLD,APPLE,JNPT,100,5000,USD,N\n',
      'utf8',
    );
    const impPrev1 = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'import-procurement')
      .attach('file', imp1, 'imports_batch1.csv');
    assert.equal(impPrev1.status, 200);
    assert.equal(impPrev1.body.replaceExistingOnConfirm, true);

    const impConf1 = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'import-procurement')
      .field('mapping', JSON.stringify(impPrev1.body.mapping))
      .field('saveMapping', 'true')
      .attach('file', imp1, 'imports_batch1.csv');
    assert.equal(impConf1.status, 201);
    if (impConf1.body.upload?.storedPath) tempUploadedPaths.push(impConf1.body.upload.storedPath);

    const imp2 = Buffer.from(
      'Posting Date,Document Number,Product_Cat,PORT,order qty,Invoice Value,Document Currency,Canceled\n' +
        '09-12-2026,IMP-NEW,PEAR,Mumbai,250,12500,USD,N\n',
      'utf8',
    );
    const impPrev2 = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'import-procurement')
      .attach('file', imp2, 'imports_batch2.csv');
    assert.equal(impPrev2.status, 200);
    assert.equal(impPrev2.body.replaceExistingOnConfirm, true);

    const impConf2 = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('departmentId', 'import-procurement')
      .field('mapping', JSON.stringify(impPrev2.body.mapping))
      .attach('file', imp2, 'imports_batch2.csv');
    assert.equal(impConf2.status, 201);
    assert.equal(impConf2.body.replaceMode, true);
    if (impConf2.body.upload?.storedPath) tempUploadedPaths.push(impConf2.body.upload.storedPath);

    const impDocs = await DepartmentRecord.find({
      environment: 'test',
      departmentId: 'import-procurement',
    }).lean();
    assert.equal(impDocs.length, 1);
    assert.equal(impDocs[0].data?.['Document Number'], 'IMP-NEW');

    // 4. Sales remains append + skip-duplicates (unchanged)
    const beforeSalesCount = await DepartmentRecord.countDocuments({
      environment: 'test',
      departmentId: 'sales',
    });
    const extraSales = Buffer.from(
      'Posting_date,Customer/Vendor Code,Product Category,Zone,Quantity,Row Total,Document Number\n' +
        '20261209,C777,Grape,North,15,9000,S-777\n',
      'utf8',
    );
    const salesPrev = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${salesToken}`)
      .field('departmentId', 'sales')
      .attach('file', extraSales, 'sales_append_check.csv');
    assert.equal(salesPrev.status, 200);
    assert.equal(salesPrev.body.replaceExistingOnConfirm, false);

    const salesConf = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${salesToken}`)
      .field('departmentId', 'sales')
      .field('mapping', JSON.stringify(salesPrev.body.mapping))
      .attach('file', extraSales, 'sales_append_check.csv');
    assert.equal(salesConf.status, 201);
    assert.equal(salesConf.body.replaceMode, undefined);
    if (salesConf.body.upload?.storedPath) tempUploadedPaths.push(salesConf.body.upload.storedPath);

    assert.equal(
      await DepartmentRecord.countDocuments({ environment: 'test', departmentId: 'sales' }),
      beforeSalesCount + 1,
    );
  });

  it('uses the updated Shahbaz welcome message in AI Assistant UI', async () => {
    const aiPageSrc = await fs.readFile(
      new URL('../../src/pages/AiAssistantPage.jsx', import.meta.url),
      'utf8',
    );
    assert.ok(
      aiPageSrc.includes(
        "Hi, I'm Shahbaz, your AI assistant for IG International. I can help you understand company data, analyse sales, inventory, imports and logistics, compare business performance, and answer your general questions. What would you like to know today?",
      ),
    );
  });
});
