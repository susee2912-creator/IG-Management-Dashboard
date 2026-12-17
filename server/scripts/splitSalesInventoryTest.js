import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { APP_ENV } from '../config/env.js';
import { AuditLog } from '../models/AuditLog.js';
import { CsvUpload } from '../models/CsvUpload.js';
import { Department } from '../models/Department.js';
import { DepartmentRecord } from '../models/DepartmentRecord.js';
import { User } from '../models/User.js';
import { recordAudit } from '../services/auditService.js';

async function verifyBatchSeparation(oldDeptId, expectedFilenamePattern) {
  const records = await DepartmentRecord.find({
    environment: 'test',
    departmentId: oldDeptId,
  })
    .select('uploadId sourceType')
    .lean();

  if (records.length === 0) {
    return { recordCount: 0, uploadIds: [] };
  }

  const missingUpload = records.filter((r) => !r.uploadId);
  if (missingUpload.length > 0) {
    throw new Error(
      `Cannot safely migrate "${oldDeptId}": ${missingUpload.length} record(s) have no uploadId.`,
    );
  }

  const uploadIds = Array.from(new Set(records.map((r) => String(r.uploadId))));
  const uploads = await CsvUpload.find({
    environment: 'test',
    _id: { $in: uploadIds },
  }).lean();

  if (uploads.length !== uploadIds.length) {
    throw new Error(
      `Cannot safely migrate "${oldDeptId}": upload batch metadata missing for one or more uploadIds.`,
    );
  }

  for (const upload of uploads) {
    if (!expectedFilenamePattern.test(upload.originalFilename || '')) {
      throw new Error(
        `Unexpected CSV filename "${upload.originalFilename}" in "${oldDeptId}". Aborting migration without guessing.`,
      );
    }
  }

  return { recordCount: records.length, uploadIds };
}

async function migrateDepartmentDoc(oldId, newFields) {
  const existingNew = await Department.findOne({ id: newFields.id });
  const existingOld = await Department.findOne({ id: oldId });

  if (existingNew && existingOld) {
    throw new Error(
      `Both "${oldId}" and "${newFields.id}" already exist in departments collection.`,
    );
  }

  if (existingOld) {
    Object.assign(existingOld, newFields);
    await existingOld.save();
    return 'renamed';
  }

  if (existingNew) {
    Object.assign(existingNew, newFields);
    await existingNew.save();
    return 'updated';
  }

  await Department.create(newFields);
  return 'created';
}

async function run() {
  if (APP_ENV !== 'test') {
    throw new Error('Refusing to run migration outside APP_ENV=test.');
  }

  const conn = await connectDatabase();
  console.log(`Connected to TEST database: ${conn.name}`);

  const salesCheck = await verifyBatchSeparation('sales-inventory', /sales/i);
  const invCheck = await verifyBatchSeparation('cold-storage', /inventory/i);
  console.log('Batch verification passed:', {
    salesFromOldDept: salesCheck.recordCount,
    inventoryFromOldDept: invCheck.recordCount,
  });

  // Preserve existing csvMapping while updating department identity and locationColumn for Sales
  const oldSalesDept = await Department.findOne({ id: 'sales-inventory' }).lean();
  const oldInvDept = await Department.findOne({ id: 'cold-storage' }).lean();

  const salesMapping = {
    ...(oldSalesDept?.csvMapping || {}),
    locationColumn: oldSalesDept?.csvMapping?.locationColumn || 'Zone',
  };
  const invMapping = {
    ...(oldInvDept?.csvMapping || {}),
  };

  await migrateDepartmentDoc('sales-inventory', {
    id: 'sales',
    name: 'Sales',
    shortName: 'Sales',
    code: 'DEPT-01',
    route: '/sales',
    icon: 'TrendingUp',
    csvFormatName: 'Sales Data CSV',
    description:
      'Manages wholesale accounts, retail chain fulfillment, regional demand, and order realization.',
    enabled: oldSalesDept?.enabled ?? true,
    csvMapping: salesMapping,
  });

  await migrateDepartmentDoc('cold-storage', {
    id: 'inventory',
    name: 'Inventory',
    shortName: 'Inventory',
    code: 'DEPT-02',
    route: '/inventory',
    icon: 'ThermometerSnowflake',
    csvFormatName: 'Inventory CSV',
    description:
      'Monitors cold storage inventory, warehouse capacity, stock aging, and lot readiness.',
    enabled: oldInvDept?.enabled ?? true,
    csvMapping: invMapping,
  });

  await Department.updateOne(
    { id: 'import-procurement' },
    { $set: { code: 'DEPT-03', shortName: 'Imports' } },
  );
  await Department.updateOne(
    { id: 'logistics' },
    { $set: { code: 'DEPT-04', shortName: 'Logistics' } },
  );
  await Department.updateOne(
    { id: 'finance' },
    { $set: { code: 'DEPT-05', shortName: 'Finance' } },
  );
  await Department.updateOne(
    { id: 'hr-workforce' },
    { $set: { code: 'DEPT-06', shortName: 'HR' } },
  );

  // Migrate TEST records, uploads, and audit logs cleanly
  const [salesRecRes, invRecRes, salesUpRes, invUpRes, salesLogRes, invLogRes] =
    await Promise.all([
      DepartmentRecord.updateMany(
        { environment: 'test', departmentId: 'sales-inventory' },
        { $set: { departmentId: 'sales' } },
      ),
      DepartmentRecord.updateMany(
        { environment: 'test', departmentId: 'cold-storage' },
        { $set: { departmentId: 'inventory' } },
      ),
      CsvUpload.updateMany(
        { environment: 'test', departmentId: 'sales-inventory' },
        { $set: { departmentId: 'sales' } },
      ),
      CsvUpload.updateMany(
        { environment: 'test', departmentId: 'cold-storage' },
        { $set: { departmentId: 'inventory' } },
      ),
      AuditLog.updateMany(
        { environment: 'test', departmentId: 'sales-inventory' },
        { $set: { departmentId: 'sales' } },
      ),
      AuditLog.updateMany(
        { environment: 'test', departmentId: 'cold-storage' },
        { $set: { departmentId: 'inventory' } },
      ),
    ]);

  // Migrate any user department assignments referencing legacy IDs
  const users = await User.find({
    assignedDepartments: { $in: ['sales-inventory', 'cold-storage'] },
  });
  for (const user of users) {
    const mapped = user.assignedDepartments.map((d) => {
      if (d === 'sales-inventory') return 'sales';
      if (d === 'cold-storage') return 'inventory';
      return d;
    });
    user.assignedDepartments = Array.from(new Set(mapped));
    await user.save();
  }

  if (salesRecRes.modifiedCount > 0 || invRecRes.modifiedCount > 0) {
    await recordAudit({
      action: 'MIGRATE_DEPARTMENTS',
      targetType: 'Department',
      summary: `Split Sales & Inventory in TEST DB: ${salesRecRes.modifiedCount} Sales records, ${invRecRes.modifiedCount} Inventory records migrated`,
      details: {
        salesRecordsMigrated: salesRecRes.modifiedCount,
        inventoryRecordsMigrated: invRecRes.modifiedCount,
        salesUploadsMigrated: salesUpRes.modifiedCount,
        inventoryUploadsMigrated: invUpRes.modifiedCount,
        auditLogsMigrated: salesLogRes.modifiedCount + invLogRes.modifiedCount,
      },
    });
  }

  const finalCounts = await DepartmentRecord.aggregate([
    { $match: { environment: 'test' } },
    { $group: { _id: '$departmentId', count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]);

  console.log('Migration complete. Final TEST record counts by department:');
  console.log(JSON.stringify(finalCounts));

  await disconnectDatabase();
}

run().catch(async (err) => {
  console.error('Migration failed:', err);
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});
