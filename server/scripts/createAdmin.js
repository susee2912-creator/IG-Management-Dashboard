import bcrypt from 'bcryptjs';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { APP_ENV } from '../config/env.js';
import { User } from '../models/User.js';
import { ensureDefaultDepartments, recordAudit } from '../services/auditService.js';

async function run() {
  const [, , nameArg, emailArg, passwordArg] = process.argv;
  if (!nameArg || !emailArg || !passwordArg) {
    console.error(
      'Usage: node server/scripts/createAdmin.js "<Name>" "<email>" "<password>"',
    );
    process.exit(1);
  }

  if (passwordArg.length < 8) {
    console.error('Password must be at least 8 characters long.');
    process.exit(1);
  }

  await connectDatabase();
  await ensureDefaultDepartments();

  const normalizedEmail = emailArg.trim().toLowerCase();
  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) {
    console.error(`User with email ${normalizedEmail} already exists.`);
    await disconnectDatabase();
    process.exit(1);
  }

  const passwordHash = await bcrypt.hash(passwordArg, 12);
  const admin = await User.create({
    name: nameArg.trim(),
    email: normalizedEmail,
    passwordHash,
    role: 'super_admin',
    assignedDepartments: ['*'],
    isActive: true,
  });

  await recordAudit({
    action: 'SETUP_ADMIN',
    targetType: 'User',
    targetId: admin._id,
    summary: `Super Admin created via CLI (${admin.email})`,
    user: admin,
  });

  console.log(
    `Created Super Admin "${admin.name}" (${admin.email}) in ${APP_ENV} database.`,
  );
  await disconnectDatabase();
}

run().catch(async (err) => {
  console.error(err);
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});
