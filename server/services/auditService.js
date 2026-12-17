import { DEFAULT_DEPARTMENTS } from '../config/departments.js';
import { APP_ENV } from '../config/env.js';
import { AuditLog } from '../models/AuditLog.js';
import { Department } from '../models/Department.js';

export async function recordAudit({
  action,
  departmentId = null,
  targetType = null,
  targetId = null,
  summary,
  details = {},
  user = null,
}) {
  return AuditLog.create({
    environment: APP_ENV,
    action,
    departmentId,
    targetType,
    targetId: targetId ? String(targetId) : null,
    summary,
    details,
    performedBy: user?._id || null,
    performedByName: user?.name || 'System',
    performedByEmail: user?.email || '',
    performedByRole: user?.role || 'system',
  });
}

export async function ensureDefaultDepartments() {
  for (const dept of DEFAULT_DEPARTMENTS) {
    await Department.updateOne(
      { id: dept.id },
      { $setOnInsert: dept },
      { upsert: true },
    );
  }
}
