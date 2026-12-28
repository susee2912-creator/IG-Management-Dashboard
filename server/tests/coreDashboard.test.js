import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import * as XLSX from 'xlsx';

process.env.APP_ENV = 'test';
process.env.JWT_SECRET = 'core-dashboard-test-secret';

const { createApp } = await import('../app.js');
const { connectDatabase, disconnectDatabase } = await import('../config/db.js');
const { Department } = await import('../models/Department.js');
const { DepartmentRecord } = await import('../models/DepartmentRecord.js');
const { CsvUpload } = await import('../models/CsvUpload.js');

let mongod;
let app;
const createdStoredPaths = [];

let superAdminToken;
let staffToken;
let seniorMgmtToken;
let seniorUserId;
let salesUploadId;
let logisticsUploadId;

function trackUploadPath(upload) {
  if (upload?.storedPath) {
    createdStoredPaths.push(upload.storedPath);
  }
}

function createWorkbookBuffer(sheets, bookType = 'xlsx') {
  const wb = XLSX.utils.book_new();
  for (const { name, rows } of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  return XLSX.write(wb, { type: 'buffer', bookType });
}

describe('Core Dashboard Auth, RBAC, Overview, Departments, CSV Uploads & Audit Logs', () => {
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDatabase(mongod.getUri('ig_dashboard_test'));
    app = createApp();
  });

  after(async () => {
    for (const filePath of createdStoredPaths) {
      await fs.rm(filePath, { force: true }).catch(() => {});
    }
    await disconnectDatabase();
    if (mongod) {
      await mongod.stop();
    }
  });

  it('1. Authentication: Super Admin setup, single-setup lock, login, protected routes, and inactive user blocking', async () => {
    const healthRes = await request(app).get('/api/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.body.status, 'ok');
    assert.equal(healthRes.body.appEnv, 'test');

    const statusBefore = await request(app).get('/api/auth/status');
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.body.initialized, false);

    // Protected routes reject unauthenticated and invalid-token requests
    for (const route of [
      '/api/auth/me',
      '/api/overview',
      '/api/departments',
      '/api/uploads/history',
      '/api/admin/users',
    ]) {
      const unauth = await request(app).get(route);
      assert.equal(unauth.status, 401, `${route} should reject missing token`);

      const badJwt = await request(app)
        .get(route)
        .set('Authorization', 'Bearer invalid.jwt.token');
      assert.equal(badJwt.status, 401, `${route} should reject invalid JWT`);
    }

    // Weak password rejected on setup
    const weakSetup = await request(app).post('/api/auth/setup').send({
      name: 'Admin',
      email: 'admin@ig.test',
      password: 'short',
    });
    assert.equal(weakSetup.status, 400);

    // First Super Admin setup succeeds
    const setupRes = await request(app).post('/api/auth/setup').send({
      name: 'Root Super Admin',
      email: 'admin@ig.test',
      password: 'Password123!',
    });
    assert.equal(setupRes.status, 201);
    assert.ok(setupRes.body.token);
    assert.equal(setupRes.body.user.role, 'super_admin');
    assert.equal(setupRes.body.user.passwordHash, undefined);
    superAdminToken = setupRes.body.token;

    const statusAfter = await request(app).get('/api/auth/status');
    assert.equal(statusAfter.status, 200);
    assert.equal(statusAfter.body.initialized, true);

    // Second setup attempt is blocked
    const secondSetup = await request(app).post('/api/auth/setup').send({
      name: 'Rogue Admin',
      email: 'rogue@ig.test',
      password: 'Password123!',
    });
    assert.equal(secondSetup.status, 403);

    // Login fails with wrong password and succeeds with right password
    const badLogin = await request(app).post('/api/auth/login').send({
      email: 'admin@ig.test',
      password: 'WrongPassword!',
    });
    assert.equal(badLogin.status, 401);

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'admin@ig.test',
      password: 'Password123!',
    });
    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.body.token);
    superAdminToken = loginRes.body.token;

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.email, 'admin@ig.test');
    assert.equal(meRes.body.departmentsCount, 6);
  });

  it('2. RBAC: Super Admin creates Department Staff and Senior Management and enforces read/write boundaries', async () => {
    const createStaff = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Sales & Logistics Staff',
        email: 'staff@ig.test',
        password: 'Password123!',
        role: 'department_staff',
        assignedDepartments: ['sales', 'logistics'],
      });
    assert.equal(createStaff.status, 201);

    const createSenior = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Executive Viewer',
        email: 'senior@ig.test',
        password: 'Password123!',
        role: 'senior_management',
        assignedDepartments: ['sales', 'inventory', 'import-procurement'],
      });
    assert.equal(createSenior.status, 201);
    seniorUserId = createSenior.body.user._id;

    // Department staff without assignedDepartments rejected
    const invalidStaff = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Unassigned Staff',
        email: 'badstaff@ig.test',
        password: 'Password123!',
        role: 'department_staff',
        assignedDepartments: [],
      });
    assert.equal(invalidStaff.status, 400);

    // Cannot deactivate last active Super Admin
    const usersList = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${superAdminToken}`);
    const adminRec = usersList.body.users.find((u) => u.role === 'super_admin');
    const demoteLastAdmin = await request(app)
      .patch(`/api/admin/users/${adminRec._id}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ isActive: false });
    assert.equal(demoteLastAdmin.status, 400);

    const staffLogin = await request(app).post('/api/auth/login').send({
      email: 'staff@ig.test',
      password: 'Password123!',
    });
    staffToken = staffLogin.body.token;

    const seniorLogin = await request(app).post('/api/auth/login').send({
      email: 'senior@ig.test',
      password: 'Password123!',
    });
    seniorMgmtToken = seniorLogin.body.token;

    // Staff & Senior Management cannot access admin endpoints
    for (const token of [staffToken, seniorMgmtToken]) {
      const adminSys = await request(app)
        .get('/api/admin/system')
        .set('Authorization', `Bearer ${token}`);
      assert.equal(adminSys.status, 403);

      const adminUsers = await request(app)
        .get('/api/admin/users')
        .set('Authorization', `Bearer ${token}`);
      assert.equal(adminUsers.status, 403);
    }

    // Staff department access: permitted on sales, blocked on inventory
    const staffDepts = await request(app)
      .get('/api/departments')
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(staffDepts.status, 200);
    assert.deepEqual(
      staffDepts.body.departments.map((d) => d.id).sort(),
      ['logistics', 'sales'],
    );

    const staffInvRead = await request(app)
      .get('/api/departments/inventory/dashboard')
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(staffInvRead.status, 403);

    // Senior management: read allowed on inventory, write blocked everywhere
    const seniorInvRead = await request(app)
      .get('/api/departments/inventory/dashboard')
      .set('Authorization', `Bearer ${seniorMgmtToken}`);
    assert.equal(seniorInvRead.status, 200);

    const seniorFinanceRead = await request(app)
      .get('/api/departments/finance/dashboard')
      .set('Authorization', `Bearer ${seniorMgmtToken}`);
    assert.equal(seniorFinanceRead.status, 403);

    const seniorWrite = await request(app)
      .post('/api/departments/sales/records')
      .set('Authorization', `Bearer ${seniorMgmtToken}`)
      .send({ data: { 'Document Number': '100', 'Row Total': '500' } });
    assert.equal(seniorWrite.status, 403);

    const seniorUpload = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${seniorMgmtToken}`)
      .field('departmentId', 'sales')
      .attach('file', Buffer.from('A,B\n1,2\n'), 'test.csv');
    assert.equal(seniorUpload.status, 403);

    // Deactivating and reactivating user prevents login while inactive
    const deactivate = await request(app)
      .patch(`/api/admin/users/${seniorUserId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ isActive: false });
    assert.equal(deactivate.status, 200);

    const inactiveLogin = await request(app).post('/api/auth/login').send({
      email: 'senior@ig.test',
      password: 'Password123!',
    });
    assert.equal(inactiveLogin.status, 401);

    const reactivate = await request(app)
      .patch(`/api/admin/users/${seniorUserId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ isActive: true });
    assert.equal(reactivate.status, 200);
  });

  it('3. CSV Upload validation, column mapping, duplicate modes, and Inventory/Imports replacement only on confirm', async () => {
    // Reject non-CSV and empty/header-only CSV
    const nonCsv = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'sales')
      .attach('file', Buffer.from('not csv'), 'notes.txt');
    assert.equal(nonCsv.status, 400);

    const headerOnly = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'sales')
      .attach('file', Buffer.from('Document Number,Posting Date,Row Total\n'), 'empty.csv');
    assert.equal(headerOnly.status, 400);

    // Reject unknown custom column mapping
    const badMapping = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'sales')
      .field('mapping', JSON.stringify({ amountColumn: 'NonExistentCol' }))
      .attach('file', Buffer.from('Posting Date,Row Total\n2026-12-01,1000\n'), 'sales.csv');
    assert.equal(badMapping.status, 400);

    const salesMapping = {
      dateColumn: 'Posting Date',
      primaryKeyColumn: 'Document Number',
      categoryColumn: 'Category',
      statusColumn: 'Status',
      locationColumn: 'Zone',
      quantityColumn: 'Quantity',
      amountColumn: 'Row Total',
      duplicateKeyColumns: ['Document Number', 'Item'],
    };

    const salesCsvWithDup = [
      'Document Number,Posting Date,Category,Status,Zone,Item,Quantity,Row Total',
      'INV-101,2026-12-18,Apples,Delivered,West,Red Delicious,10,50000',
      'INV-101,2026-12-18,Apples,Delivered,West,Red Delicious,10,50000',
      'INV-102,2026-12-19,Citrus,Pending,North,Valencia,5,25000',
    ].join('\n');

    // Preview detects in-file duplicate and replaceExistingOnConfirm=false for Sales
    const salesPreview = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${staffToken}`)
      .field('departmentId', 'sales')
      .field('mapping', JSON.stringify(salesMapping))
      .attach('file', Buffer.from(salesCsvWithDup), 'sales_dec.csv');
    assert.equal(salesPreview.status, 200);
    assert.equal(salesPreview.body.replaceExistingOnConfirm, false);
    assert.equal(salesPreview.body.summary.totalRows, 3);
    assert.equal(salesPreview.body.summary.newRowsCount, 2);
    assert.equal(salesPreview.body.summary.inFileDuplicatesCount, 1);

    // Abort mode blocks import on duplicate
    const salesAbort = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${staffToken}`)
      .field('departmentId', 'sales')
      .field('duplicateMode', 'abort')
      .field('mapping', JSON.stringify(salesMapping))
      .attach('file', Buffer.from(salesCsvWithDup), 'sales_dec.csv');
    assert.equal(salesAbort.status, 409);
    assert.equal(await DepartmentRecord.countDocuments({ departmentId: 'sales' }), 0);

    // Skip mode inserts 2 unique rows and saves mapping
    const salesConfirm = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${staffToken}`)
      .field('departmentId', 'sales')
      .field('duplicateMode', 'skip')
      .field('saveMapping', 'true')
      .field('mapping', JSON.stringify(salesMapping))
      .attach('file', Buffer.from(salesCsvWithDup), 'sales_dec.csv');
    assert.equal(salesConfirm.status, 201);
    assert.equal(salesConfirm.body.upload.insertedRows, 2);
    assert.equal(salesConfirm.body.upload.skippedDuplicates, 1);
    salesUploadId = salesConfirm.body.upload._id;
    trackUploadPath(salesConfirm.body.upload);

    // Second Sales upload appends new rows and skips DB duplicate (retains existing records)
    const salesCsvAppend = [
      'Document Number,Posting Date,Category,Status,Zone,Item,Quantity,Row Total',
      'INV-101,2026-12-18,Apples,Delivered,West,Red Delicious,10,50000',
      'INV-103,2026-12-20,Grapes,Delivered,South,Crimson,8,40000',
    ].join('\n');
    const salesAppendRes = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${staffToken}`)
      .field('departmentId', 'sales')
      .field('duplicateMode', 'skip')
      .field('mapping', JSON.stringify(salesMapping))
      .attach('file', Buffer.from(salesCsvAppend), 'sales_dec_2.csv');
    assert.equal(salesAppendRes.status, 201);
    assert.equal(salesAppendRes.body.upload.insertedRows, 1);
    assert.equal(salesAppendRes.body.upload.skippedDuplicates, 1);
    trackUploadPath(salesAppendRes.body.upload);
    assert.equal(await DepartmentRecord.countDocuments({ departmentId: 'sales' }), 3);

    // Inventory: upload 1 -> preview 2 must NOT replace -> confirm 2 replaces cleanly
    const invMapping = {
      dateColumn: 'Posting Date',
      primaryKeyColumn: 'IntrSerial',
      categoryColumn: 'ItemGroup',
      locationColumn: 'Warehouse Name',
      quantityColumn: 'Quantity',
      amountColumn: 'List Price',
      secondaryMetricColumn: 'Rate',
    };
    const invCsv1 = [
      'Posting Date,IntrSerial,ItemGroup,Warehouse Name,Quantity,List Price,Rate',
      '2026-12-15,CONT1111111,Apples,Mumbai Cold Hub,10,100,1000',
      '2026-12-15,CONT2222222,Pears,Delhi Hub,20,50,1000',
    ].join('\n');
    const invConfirm1 = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'inventory')
      .field('saveMapping', 'true')
      .field('mapping', JSON.stringify(invMapping))
      .attach('file', Buffer.from(invCsv1), 'inv1.csv');
    assert.equal(invConfirm1.status, 201);
    trackUploadPath(invConfirm1.body.upload);

    const invCsv2 = [
      'Posting Date,IntrSerial,ItemGroup,Warehouse Name,Quantity,List Price,Rate',
      '2026-12-20,CONT3333333,Kiwi,Mumbai Cold Hub,5,200,1000',
    ].join('\n');
    const invPreview2 = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'inventory')
      .field('mapping', JSON.stringify(invMapping))
      .attach('file', Buffer.from(invCsv2), 'inv2.csv');
    assert.equal(invPreview2.status, 200);
    assert.equal(invPreview2.body.replaceExistingOnConfirm, true);
    assert.equal(invPreview2.body.existingRecordCount, 2);
    // Preview alone MUST NOT replace existing records
    assert.equal(await DepartmentRecord.countDocuments({ departmentId: 'inventory' }), 2);

    const invConfirm2 = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'inventory')
      .field('mapping', JSON.stringify(invMapping))
      .attach('file', Buffer.from(invCsv2), 'inv2.csv');
    assert.equal(invConfirm2.status, 201);
    assert.equal(invConfirm2.body.replaceMode, true);
    assert.equal(invConfirm2.body.replacedPreviousRecordsCount, 2);
    trackUploadPath(invConfirm2.body.upload);
    assert.equal(await DepartmentRecord.countDocuments({ departmentId: 'inventory' }), 1);

    // Import & Procurement: upload 1 -> preview 2 must NOT replace -> confirm 2 replaces
    const impMapping = {
      dateColumn: 'Posting Date',
      primaryKeyColumn: 'Customer/Vendor Ref. No.',
      categoryColumn: 'Origin',
      statusColumn: 'Canceled',
      locationColumn: 'Port',
      quantityColumn: 'Quantity',
      amountColumn: 'Invoice Value',
    };
    const impCsv1 = [
      'Posting Date,Customer/Vendor Ref. No.,Origin,Canceled,Port,Quantity,Invoice Value,Document Currency',
      '2026-12-10,MSCU1234567,Chile,N,Nhava Sheva,100,12000,USD',
    ].join('\n');
    const impConfirm1 = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'import-procurement')
      .field('mapping', JSON.stringify(impMapping))
      .attach('file', Buffer.from(impCsv1), 'imp1.csv');
    assert.equal(impConfirm1.status, 201);
    trackUploadPath(impConfirm1.body.upload);

    const impCsv2 = [
      'Posting Date,Customer/Vendor Ref. No.,Origin,Canceled,Port,Quantity,Invoice Value,Document Currency',
      '2026-12-21,MSCU7654321,USA,N,Nhava Sheva,50,8000,USD',
      '2026-12-21,MSCU9999999,Italy,Y,Mundra,25,3000,USD',
    ].join('\n');
    const impPreview2 = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'import-procurement')
      .field('mapping', JSON.stringify(impMapping))
      .attach('file', Buffer.from(impCsv2), 'imp2.csv');
    assert.equal(impPreview2.status, 200);
    assert.equal(impPreview2.body.replaceExistingOnConfirm, true);
    assert.equal(impPreview2.body.existingRecordCount, 1);
    assert.equal(
      await DepartmentRecord.countDocuments({ departmentId: 'import-procurement' }),
      1,
    );

    const impConfirm2 = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'import-procurement')
      .field('mapping', JSON.stringify(impMapping))
      .attach('file', Buffer.from(impCsv2), 'imp2.csv');
    assert.equal(impConfirm2.status, 201);
    assert.equal(impConfirm2.body.replaceMode, true);
    assert.equal(impConfirm2.body.replacedPreviousRecordsCount, 1);
    trackUploadPath(impConfirm2.body.upload);
    assert.equal(
      await DepartmentRecord.countDocuments({ departmentId: 'import-procurement' }),
      2,
    );

    // Logistics, Finance, HR uploads retain append behavior
    for (const [deptId, csvText, mapping] of [
      [
        'logistics',
        'Trip ID,Date,Route,Status,Location,Weight,Cost\nTRP-1,2026-12-18,Mumbai-Pune,Delivered,Mumbai,12,15000\n',
        {
          dateColumn: 'Date',
          primaryKeyColumn: 'Trip ID',
          categoryColumn: 'Route',
          statusColumn: 'Status',
          locationColumn: 'Location',
          quantityColumn: 'Weight',
          amountColumn: 'Cost',
        },
      ],
      [
        'finance',
        'Voucher No,Date,Category,Status,Branch,Amount\nV-01,2026-12-18,Duty,Settled,Mumbai,45000\n',
        {
          dateColumn: 'Date',
          primaryKeyColumn: 'Voucher No',
          categoryColumn: 'Category',
          statusColumn: 'Status',
          locationColumn: 'Branch',
          amountColumn: 'Amount',
        },
      ],
      [
        'hr-workforce',
        'Employee ID,Date,Department,Status,Site,Hours\nEMP-1,2026-12-18,Cold Storage,Present,Taloja,8\n',
        {
          dateColumn: 'Date',
          primaryKeyColumn: 'Employee ID',
          categoryColumn: 'Department',
          statusColumn: 'Status',
          locationColumn: 'Site',
          quantityColumn: 'Hours',
        },
      ],
    ]) {
      const prev = await request(app)
        .post('/api/uploads/preview')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .field('departmentId', deptId)
        .field('mapping', JSON.stringify(mapping))
        .attach('file', Buffer.from(csvText), `${deptId}.csv`);
      assert.equal(prev.status, 200);
      assert.equal(prev.body.replaceExistingOnConfirm, false);

      const conf = await request(app)
        .post('/api/uploads/confirm')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .field('departmentId', deptId)
        .field('mapping', JSON.stringify(mapping))
        .attach('file', Buffer.from(csvText), `${deptId}.csv`);
      assert.equal(conf.status, 201);
      if (deptId === 'logistics') logisticsUploadId = conf.body.upload._id;
      trackUploadPath(conf.body.upload);
    }
  });

  it('4. Overview KPIs, Date Filters, All 6 Department Dashboards, Filters & Manual Record CRUD', async () => {
    const overviewAll = await request(app)
      .get('/api/overview?dateRange=all')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(overviewAll.status, 200);
    assert.equal(overviewAll.body.summary.permittedDepartments, 6);
    assert.equal(overviewAll.body.summary.departmentsWithData, 6);
    // Sales (3) + Inventory (1) + Imports (2) + Logistics (1) + Finance (1) + HR (1) = 9
    assert.equal(overviewAll.body.summary.totalRecords, 9);
    // Active container refs: Inventory CONT3333333 + Imports MSCU7654321 (MSCU9999999 is Canceled=Y) = 2
    assert.equal(overviewAll.body.summary.numberOfContainers, 2);
    assert.ok(overviewAll.body.timelineChart.length > 0);
    assert.ok(overviewAll.body.recentActivity.length > 0);

    // Date range filter scopes overview records accurately
    const overviewCustom = await request(app)
      .get('/api/overview?dateRange=custom&startDate=2026-12-20&endDate=2026-12-21')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(overviewCustom.status, 200);
    // Sales INV-103 (Dec 20) + Inventory CONT3333333 (Dec 20) + Imports 2 rows (Dec 21) = 4
    assert.equal(overviewCustom.body.summary.totalRecords, 4);

    // Staff overview is scoped to sales + logistics only
    const staffOverview = await request(app)
      .get('/api/overview?dateRange=all')
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(staffOverview.status, 200);
    assert.equal(staffOverview.body.summary.permittedDepartments, 2);
    assert.equal(staffOverview.body.summary.totalRecords, 4);

    // All 6 department dashboards load and filter properly
    for (const deptId of [
      'sales',
      'inventory',
      'import-procurement',
      'logistics',
      'finance',
      'hr-workforce',
    ]) {
      const dash = await request(app)
        .get(`/api/departments/${deptId}/dashboard`)
        .set('Authorization', `Bearer ${superAdminToken}`);
      assert.equal(dash.status, 200);
      assert.ok(Array.isArray(dash.body.analytics.kpis));
      assert.ok(dash.body.analytics.kpis.length >= 1);
      assert.ok(dash.body.records.length >= 1);
    }

    // Sales attribute filters (category, location, search)
    const filteredSales = await request(app)
      .get('/api/departments/sales/dashboard?category=Apples&location=West&search=INV-101')
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(filteredSales.status, 200);
    assert.equal(filteredSales.body.records.length, 1);

    // Manual record CRUD (create -> duplicate 409 -> update -> delete)
    const createRec = await request(app)
      .post('/api/departments/sales/records')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        recordDate: '2026-12-22',
        data: {
          'Document Number': 'INV-999',
          Category: 'Berries',
          Status: 'Delivered',
          Zone: 'East',
          Item: 'Blueberry',
          Quantity: '4',
          'Row Total': '12000',
        },
      });
    assert.equal(createRec.status, 201);
    const createdId = createRec.body.record._id;

    const dupRec = await request(app)
      .post('/api/departments/sales/records')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        data: {
          'Document Number': 'INV-999',
          Item: 'Blueberry',
        },
      });
    assert.equal(dupRec.status, 409);

    const updateRec = await request(app)
      .put(`/api/departments/sales/records/${createdId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        data: {
          'Document Number': 'INV-999',
          Category: 'Berries',
          Status: 'Completed',
          Zone: 'East',
          Item: 'Blueberry',
          Quantity: '5',
          'Row Total': '15000',
        },
      });
    assert.equal(updateRec.status, 200);
    assert.equal(updateRec.body.record.canonical.status, 'Completed');

    const delRec = await request(app)
      .delete(`/api/departments/sales/records/${createdId}`)
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(delRec.status, 200);

    // PUT mapping endpoint updates department mapping
    const mapRes = await request(app)
      .put('/api/departments/logistics/mapping')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        dateColumn: 'Date',
        primaryKeyColumn: 'Trip ID',
        duplicateKeyColumns: ['Trip ID'],
      });
    assert.equal(mapRes.status, 200);
    const updatedDept = await Department.findOne({ id: 'logistics' });
    assert.deepEqual(updatedDept.csvMapping.duplicateKeyColumns, ['Trip ID']);
  });

  it('5. Upload History, Original CSV Download, Audit Logs Filtering & Safety Lock', async () => {
    const adminHistory = await request(app)
      .get('/api/uploads/history')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(adminHistory.status, 200);
    assert.ok(adminHistory.body.uploads.length >= 7);

    // Staff upload history is scoped to sales & logistics
    const staffHistory = await request(app)
      .get('/api/uploads/history')
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(staffHistory.status, 200);
    assert.ok(
      staffHistory.body.uploads.every((u) => ['sales', 'logistics'].includes(u.departmentId)),
    );

    // Download preserved original CSV
    const dlAllowed = await request(app)
      .get(`/api/uploads/${salesUploadId}/download`)
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(dlAllowed.status, 200);
    assert.match(dlAllowed.text, /INV-101/);

    // Staff cannot download Finance CSV
    const financeUpload = await CsvUpload.findOne({ departmentId: 'finance' });
    const dlDenied = await request(app)
      .get(`/api/uploads/${financeUpload._id}/download`)
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(dlDenied.status, 403);

    // Audit logs track key actions & support filtering
    const auditUploadLogs = await request(app)
      .get('/api/admin/audit-logs?action=UPLOAD_CSV&departmentId=sales')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(auditUploadLogs.status, 200);
    assert.ok(auditUploadLogs.body.logs.length >= 2);

    const auditSearch = await request(app)
      .get('/api/admin/audit-logs?search=INV-999')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(auditSearch.status, 200);
    assert.ok(auditSearch.body.logs.some((l) => l.action === 'CREATE_RECORD'));

    // Non-admin cannot delete upload batch
    const staffDelUpload = await request(app)
      .delete(`/api/uploads/${logisticsUploadId}`)
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(staffDelUpload.status, 403);
  });

  it('6. AI Assistant: missing-data response & resilient error handling without external Gemini dependency', async () => {
    // Missing-data / unknown query via /api/ai/chat with invalid key/no external reliance
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = '';
    try {
      const missingRes = await request(app)
        .post('/api/ai/chat')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ message: 'What is our total sales amount?' });
      assert.equal(missingRes.status, 200);
      assert.ok(typeof missingRes.body.reply === 'string' && missingRes.body.reply.length > 0);
      assert.equal(missingRes.body.degradedMode, true);
    } finally {
      process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('7. Excel (.xlsx and .xls) uploads: validation, mapping, duplicates, history/download, Inventory/Imports replacement, and other depts append', async () => {
    // Reject corrupted Excel file, empty worksheet, and header-only worksheet
    const corruptXlsx = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'sales')
      .attach('file', Buffer.from('not-a-valid-zip-or-biff-binary'), 'corrupt.xlsx');
    assert.equal(corruptXlsx.status, 400);

    const emptySheetBuf = createWorkbookBuffer([{ name: 'Empty', rows: [[]] }], 'xlsx');
    const emptyXlsx = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'sales')
      .attach('file', emptySheetBuf, 'empty.xlsx');
    assert.equal(emptyXlsx.status, 400);

    const headerOnlyBuf = createWorkbookBuffer(
      [{ name: 'HeadersOnly', rows: [['Document Number', 'Posting Date', 'Row Total']] }],
      'xlsx',
    );
    const headerOnlyXlsx = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'sales')
      .attach('file', headerOnlyBuf, 'headers_only.xlsx');
    assert.equal(headerOnlyXlsx.status, 400);

    // Reject unsupported extension with clear message
    const unsupportedRes = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'sales')
      .attach('file', Buffer.from('%PDF-1.4'), 'report.pdf');
    assert.equal(unsupportedRes.status, 400);
    assert.match(unsupportedRes.body.error, /\.csv, \.xlsx, and \.xls/i);

    // 1) Sales .xlsx upload: detects in-DB & in-file duplicates, supports abort/skip, preserves existing Sales records (append), and downloads original .xlsx
    const salesMapping = {
      dateColumn: 'Posting Date',
      primaryKeyColumn: 'Document Number',
      categoryColumn: 'Category',
      statusColumn: 'Status',
      locationColumn: 'Zone',
      quantityColumn: 'Quantity',
      amountColumn: 'Row Total',
      duplicateKeyColumns: ['Document Number', 'Item'],
    };
    const salesXlsxBuf = createWorkbookBuffer(
      [
        {
          name: 'SalesDec',
          rows: [
            ['Document Number', 'Posting Date', 'Category', 'Status', 'Zone', 'Item', 'Quantity', 'Row Total'],
            ['INV-101', new Date(Date.UTC(2026, 11, 18)), 'Apples', 'Delivered', 'West', 'Red Delicious', 10, 50000],
            ['INV-201', new Date(Date.UTC(2026, 11, 22)), 'Cherries', 'Delivered', 'North', 'Bing', 15, 75000],
            ['INV-201', new Date(Date.UTC(2026, 11, 22)), 'Cherries', 'Delivered', 'North', 'Bing', 15, 75000],
          ],
        },
      ],
      'xlsx',
    );

    const salesPrev = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${staffToken}`)
      .field('departmentId', 'sales')
      .field('mapping', JSON.stringify(salesMapping))
      .attach('file', salesXlsxBuf, 'sales_batch.xlsx');
    assert.equal(salesPrev.status, 200);
    assert.equal(salesPrev.body.replaceExistingOnConfirm, false);
    assert.equal(salesPrev.body.summary.totalRows, 3);
    assert.equal(salesPrev.body.summary.newRowsCount, 1);
    assert.equal(salesPrev.body.summary.inDbDuplicatesCount, 1);
    assert.equal(salesPrev.body.summary.inFileDuplicatesCount, 1);
    assert.equal(salesPrev.body.previewRows[1].recordDate.slice(0, 10), '2026-12-22');

    const salesAbort = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${staffToken}`)
      .field('departmentId', 'sales')
      .field('duplicateMode', 'abort')
      .field('mapping', JSON.stringify(salesMapping))
      .attach('file', salesXlsxBuf, 'sales_batch.xlsx');
    assert.equal(salesAbort.status, 409);

    const salesCountBefore = await DepartmentRecord.countDocuments({ departmentId: 'sales' });
    const salesConf = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${staffToken}`)
      .field('departmentId', 'sales')
      .field('duplicateMode', 'skip')
      .field('mapping', JSON.stringify(salesMapping))
      .attach('file', salesXlsxBuf, 'sales_batch.xlsx');
    assert.equal(salesConf.status, 201);
    assert.equal(salesConf.body.upload.insertedRows, 1);
    assert.equal(salesConf.body.upload.skippedDuplicates, 2);
    assert.equal(salesConf.body.upload.originalFilename, 'sales_batch.xlsx');
    trackUploadPath(salesConf.body.upload);
    assert.equal(
      await DepartmentRecord.countDocuments({ departmentId: 'sales' }),
      salesCountBefore + 1,
    );

    // Download preserved .xlsx file and verify exact bytes match
    const dlXlsx = await request(app)
      .get(`/api/uploads/${salesConf.body.upload._id}/download`)
      .set('Authorization', `Bearer ${staffToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(dlXlsx.status, 200);
    assert.match(dlXlsx.headers['content-disposition'] || '', /sales_batch\.xlsx/);
    assert.equal(Buffer.compare(dlXlsx.body, salesXlsxBuf), 0);

    // 2) Inventory .xlsx upload: preview does NOT replace; confirm replaces existing Inventory records
    const invMapping = {
      dateColumn: 'Posting Date',
      primaryKeyColumn: 'IntrSerial',
      categoryColumn: 'ItemGroup',
      locationColumn: 'Warehouse Name',
      quantityColumn: 'Quantity',
      amountColumn: 'List Price',
      secondaryMetricColumn: 'Rate',
    };
    const invXlsxBuf = createWorkbookBuffer(
      [
        {
          name: 'Stock',
          rows: [
            ['Posting Date', 'IntrSerial', 'ItemGroup', 'Warehouse Name', 'Quantity', 'List Price', 'Rate'],
            [new Date(Date.UTC(2026, 11, 23)), 'CONT4444444', 'Pears', 'Mumbai Cold Hub', 8, 150, 1200],
            [new Date(Date.UTC(2026, 11, 23)), 'CONT5555555', 'Grapes', 'Pune Hub', 10, 200, 2000],
          ],
        },
      ],
      'xlsx',
    );
    const invPrev = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'inventory')
      .field('mapping', JSON.stringify(invMapping))
      .attach('file', invXlsxBuf, 'inventory_update.xlsx');
    assert.equal(invPrev.status, 200);
    assert.equal(invPrev.body.replaceExistingOnConfirm, true);
    assert.equal(invPrev.body.existingRecordCount, 1);
    assert.equal(await DepartmentRecord.countDocuments({ departmentId: 'inventory' }), 1);

    const invConf = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'inventory')
      .field('mapping', JSON.stringify(invMapping))
      .attach('file', invXlsxBuf, 'inventory_update.xlsx');
    assert.equal(invConf.status, 201);
    assert.equal(invConf.body.replaceMode, true);
    assert.equal(invConf.body.replacedPreviousRecordsCount, 1);
    trackUploadPath(invConf.body.upload);
    assert.equal(await DepartmentRecord.countDocuments({ departmentId: 'inventory' }), 2);

    // 3) Imports & Procurement .xls (BIFF8) upload: preview does NOT replace; confirm replaces existing records
    const impMapping = {
      dateColumn: 'Posting Date',
      primaryKeyColumn: 'Customer/Vendor Ref. No.',
      categoryColumn: 'Origin',
      statusColumn: 'Canceled',
      locationColumn: 'Port',
      quantityColumn: 'Quantity',
      amountColumn: 'Invoice Value',
    };
    const impXlsBuf = createWorkbookBuffer(
      [
        {
          name: 'Imports',
          rows: [
            ['Posting Date', 'Customer/Vendor Ref. No.', 'Origin', 'Canceled', 'Port', 'Quantity', 'Invoice Value', 'Document Currency'],
            [new Date(Date.UTC(2026, 11, 23)), 'MSCU8888888', 'Turkey', 'N', 'Nhava Sheva', 40, 9500, 'USD'],
          ],
        },
      ],
      'biff8',
    );
    const impPrev = await request(app)
      .post('/api/uploads/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'import-procurement')
      .field('mapping', JSON.stringify(impMapping))
      .attach('file', impXlsBuf, 'imports_update.xls');
    assert.equal(impPrev.status, 200);
    assert.equal(impPrev.body.replaceExistingOnConfirm, true);
    assert.equal(impPrev.body.existingRecordCount, 2);
    assert.equal(await DepartmentRecord.countDocuments({ departmentId: 'import-procurement' }), 2);

    const impConf = await request(app)
      .post('/api/uploads/confirm')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('departmentId', 'import-procurement')
      .field('mapping', JSON.stringify(impMapping))
      .attach('file', impXlsBuf, 'imports_update.xls');
    assert.equal(impConf.status, 201);
    assert.equal(impConf.body.replaceMode, true);
    assert.equal(impConf.body.replacedPreviousRecordsCount, 2);
    trackUploadPath(impConf.body.upload);
    assert.equal(await DepartmentRecord.countDocuments({ departmentId: 'import-procurement' }), 1);

    // Download preserved .xls file
    const dlXls = await request(app)
      .get(`/api/uploads/${impConf.body.upload._id}/download`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(dlXls.status, 200);
    assert.match(dlXls.headers['content-disposition'] || '', /imports_update\.xls/);
    assert.equal(Buffer.compare(dlXls.body, impXlsBuf), 0);

    // 4) Logistics (.xls), Finance (.xlsx), HR (.xls) retain append behavior
    for (const [deptId, filename, bookType, rows, mapping] of [
      [
        'logistics',
        'logistics_batch.xls',
        'biff8',
        [
          ['Trip ID', 'Date', 'Route', 'Status', 'Location', 'Weight', 'Cost'],
          ['TRP-2', new Date(Date.UTC(2026, 11, 23)), 'Mumbai-Nashik', 'In Transit', 'Mumbai', 14, 18000],
        ],
        {
          dateColumn: 'Date',
          primaryKeyColumn: 'Trip ID',
          categoryColumn: 'Route',
          statusColumn: 'Status',
          locationColumn: 'Location',
          quantityColumn: 'Weight',
          amountColumn: 'Cost',
        },
      ],
      [
        'finance',
        'finance_batch.xlsx',
        'xlsx',
        [
          ['Voucher No', 'Date', 'Category', 'Status', 'Branch', 'Amount'],
          ['V-02', new Date(Date.UTC(2026, 11, 23)), 'Freight', 'Approved', 'Delhi', 32000],
        ],
        {
          dateColumn: 'Date',
          primaryKeyColumn: 'Voucher No',
          categoryColumn: 'Category',
          statusColumn: 'Status',
          locationColumn: 'Branch',
          amountColumn: 'Amount',
        },
      ],
      [
        'hr-workforce',
        'hr_batch.xls',
        'biff8',
        [
          ['Employee ID', 'Date', 'Department', 'Status', 'Site', 'Hours'],
          ['EMP-2', new Date(Date.UTC(2026, 11, 23)), 'Logistics', 'Present', 'Pune', 9],
        ],
        {
          dateColumn: 'Date',
          primaryKeyColumn: 'Employee ID',
          categoryColumn: 'Department',
          statusColumn: 'Status',
          locationColumn: 'Site',
          quantityColumn: 'Hours',
        },
      ],
    ]) {
      const countBefore = await DepartmentRecord.countDocuments({ departmentId: deptId });
      const buf = createWorkbookBuffer([{ name: 'Sheet1', rows }], bookType);

      const prev = await request(app)
        .post('/api/uploads/preview')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .field('departmentId', deptId)
        .field('mapping', JSON.stringify(mapping))
        .attach('file', buf, filename);
      assert.equal(prev.status, 200);
      assert.equal(prev.body.replaceExistingOnConfirm, false);

      const conf = await request(app)
        .post('/api/uploads/confirm')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .field('departmentId', deptId)
        .field('mapping', JSON.stringify(mapping))
        .attach('file', buf, filename);
      assert.equal(conf.status, 201);
      trackUploadPath(conf.body.upload);
      assert.equal(
        await DepartmentRecord.countDocuments({ departmentId: deptId }),
        countBefore + 1,
      );
    }

    // Verify Excel uploads appear in upload history
    const historyRes = await request(app)
      .get('/api/uploads/history?limit=25')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(historyRes.status, 200);
    const names = historyRes.body.uploads.map((u) => u.originalFilename);
    assert.ok(names.includes('sales_batch.xlsx'));
    assert.ok(names.includes('inventory_update.xlsx'));
    assert.ok(names.includes('imports_update.xls'));
    assert.ok(names.includes('logistics_batch.xls'));
    assert.ok(names.includes('finance_batch.xlsx'));
    assert.ok(names.includes('hr_batch.xls'));
  });

  it('8. Regression: Logistics dashboard handles large unindexed datasets (dateRange=all&limit=200) without MongoDB 32MB sort error and logs 500 errors', async () => {
    // Verify compound sort index is registered on DepartmentRecord schema
    const indexes = DepartmentRecord.schema.indexes();
    assert.ok(
      indexes.some(
        ([spec]) =>
          spec.departmentId === 1 &&
          spec.environment === 1 &&
          spec.recordDate === -1 &&
          spec.createdAt === -1,
      ),
      'DepartmentRecord should define the compound sort index',
    );

    // Insert 250 Logistics records including rows with null recordDate
    const adminUserDoc = await DepartmentRecord.findOne({ departmentId: 'logistics' }).select('createdBy createdByName');
    const docs = [];
    for (let i = 0; i < 250; i += 1) {
      const hasDate = i % 5 !== 0;
      const day = String((i % 20) + 1).padStart(2, '0');
      docs.push({
        departmentId: 'logistics',
        environment: 'test',
        recordDate: hasDate ? new Date(`2026-11-${day}T00:00:00.000Z`) : null,
        canonical: {
          primaryId: `TRP-REG-${i}`,
          category: 'Mumbai-Delhi',
          status: hasDate ? 'Delivered' : 'Pending',
          location: 'Mumbai',
          quantity: 10,
          amount: 12000,
        },
        data: {
          'Trip ID': `TRP-REG-${i}`,
          Route: 'Mumbai-Delhi',
          'PO Status': hasDate ? 'Delivered' : 'Pending',
          'DISPATCH LOCATION': 'Mumbai',
        },
        rowHash: `logistics-reg-hash-${i}`,
        sourceType: 'csv',
        createdBy: adminUserDoc.createdBy,
        createdByName: adminUserDoc.createdByName,
      });
    }
    await DepartmentRecord.insertMany(docs);

    const res = await request(app)
      .get('/api/departments/logistics/dashboard?dateRange=all&limit=200')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.pagination.limit, 200);
    assert.ok(res.body.pagination.total >= 252);
    assert.equal(res.body.records.length, 200);

    // Dated records must appear before null recordDate records in descending order
    const firstDate = res.body.records[0].recordDate;
    assert.ok(firstDate, 'First record should have a valid recordDate');
    for (let i = 1; i < res.body.records.length; i += 1) {
      const prev = res.body.records[i - 1].recordDate
        ? new Date(res.body.records[i - 1].recordDate).getTime()
        : -Infinity;
      const curr = res.body.records[i].recordDate
        ? new Date(res.body.records[i].recordDate).getTime()
        : -Infinity;
      assert.ok(prev >= curr, 'Records should be sorted by recordDate descending');
    }

    // Verify 500 error middleware logs underlying exception details
    const loggedErrors = [];
    const origConsoleError = console.error;
    console.error = (...args) => loggedErrors.push(args.map(String).join(' '));
    try {
      const errRes = await request(app)
        .get('/api/departments/logistics/records/not-a-valid-object-id')
        .set('Authorization', `Bearer ${superAdminToken}`);
      assert.equal(errRes.status, 500);
      assert.equal(errRes.body.error, 'Internal server error.');
      assert.ok(
        loggedErrors.some((msg) => msg.includes('/api/departments/logistics/records/not-a-valid-object-id')),
        'Global error handler should log 500 exceptions',
      );
    } finally {
      console.error = origConsoleError;
    }
  });

  it('9. Regression: Streaming dashboard & overview handle large Logistics datasets with accurate totals, charts, sorting, date filters & search', async () => {
    const { buildDepartmentAnalytics } = await import('../services/dashboardService.js');
    const logisticsDept = await Department.findOne({ id: 'logistics' }).lean();
    const adminUserDoc = await DepartmentRecord.findOne({ departmentId: 'logistics' }).select(
      'createdBy createdByName',
    );

    const beforeLogisticsCount = await DepartmentRecord.countDocuments({
      departmentId: 'logistics',
      environment: 'test',
    });

    // Insert 4,000 wide synthetic Logistics records (spread across dates, statuses, categories, and null dates)
    const batchSize = 1000;
    const totalSynthetic = 4000;
    const syntheticPadding = 'X'.repeat(400);
    for (let offset = 0; offset < totalSynthetic; offset += batchSize) {
      const docs = [];
      for (let j = 0; j < batchSize; j += 1) {
        const idx = offset + j;
        const hasDate = idx % 10 !== 0;
        const day = String((idx % 28) + 1).padStart(2, '0');
        const route = idx % 2 === 0 ? 'Mumbai-Delhi' : 'Pune-Chennai';
        const status = idx % 3 === 0 ? 'In Transit' : 'Delivered';
        const loc = idx % 4 === 0 ? 'Taloja' : 'Nhava Sheva';
        docs.push({
          departmentId: 'logistics',
          environment: 'test',
          recordDate: hasDate ? new Date(`2026-10-${day}T00:00:00.000Z`) : null,
          canonical: {
            primaryId: `TRP-SCALE-${idx}`,
            category: route,
            status,
            location: loc,
            quantity: 5,
            amount: 2500,
            secondaryMetric: 42,
          },
          data: {
            'Trip ID': `TRP-SCALE-${idx}`,
            Route: route,
            'PO Status': status,
            'DISPATCH LOCATION': loc,
            Notes: syntheticPadding,
            'Driver Ref': `DRV-${idx}`,
            'Extra Col': `VAL-${idx % 7}`,
          },
          rowHash: `logistics-scale-hash-${idx}`,
          sourceType: 'csv',
          createdBy: adminUserDoc.createdBy,
          createdByName: adminUserDoc.createdByName,
        });
      }
      await DepartmentRecord.insertMany(docs);
    }

    const expectedTotal = beforeLogisticsCount + totalSynthetic;

    // 1. Verify streamed dashboard matches buildDepartmentAnalytics() on full records
    const dashRes = await request(app)
      .get('/api/departments/logistics/dashboard?dateRange=all&limit=200')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(dashRes.status, 200);
    assert.equal(dashRes.body.pagination.total, expectedTotal);
    assert.equal(dashRes.body.records.length, 200);
    assert.ok(dashRes.body.analytics.columns.includes('Notes'));
    assert.ok(dashRes.body.analytics.columns.includes('Extra Col'));

    // Exact parity check against in-memory buildDepartmentAnalytics
    const allLogisticsDocs = await DepartmentRecord.find({
      departmentId: 'logistics',
      environment: 'test',
    }).lean();
    const expectedAnalytics = buildDepartmentAnalytics(allLogisticsDocs, logisticsDept);
    assert.deepEqual(dashRes.body.analytics.kpis, expectedAnalytics.kpis);
    assert.deepEqual(dashRes.body.analytics.charts.byCategory, expectedAnalytics.charts.byCategory);
    assert.deepEqual(dashRes.body.analytics.charts.timeline, expectedAnalytics.charts.timeline);
    assert.equal(
      dashRes.body.analytics.charts.byStatus.length,
      expectedAnalytics.charts.byStatus.length,
    );

    // 2. Verify date filter + sorting descending
    const dateRes = await request(app)
      .get('/api/departments/logistics/dashboard?dateRange=custom&startDate=2026-10-15&endDate=2026-10-20&limit=50')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(dateRes.status, 200);
    assert.ok(dateRes.body.pagination.total > 0 && dateRes.body.pagination.total < totalSynthetic);
    assert.equal(dateRes.body.records.length, 50);
    for (let i = 1; i < dateRes.body.records.length; i += 1) {
      const prev = new Date(dateRes.body.records[i - 1].recordDate).getTime();
      const curr = new Date(dateRes.body.records[i].recordDate).getTime();
      assert.ok(prev >= curr);
    }

    // 3. Verify search streaming path works accurately
    const searchRes = await request(app)
      .get('/api/departments/logistics/dashboard?dateRange=all&search=TRP-SCALE-3999&limit=50')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.pagination.total, 1);
    assert.equal(searchRes.body.records[0].canonical.primaryId, 'TRP-SCALE-3999');

    // 4. Verify /api/overview streaming totals remain exact
    const overviewRes = await request(app)
      .get('/api/overview?dateRange=all')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(overviewRes.status, 200);
    const logisticsSummary = overviewRes.body.departmentSummaries.find(
      (d) => d.departmentId === 'logistics',
    );
    assert.equal(logisticsSummary.recordCount, expectedTotal);
  });
});
