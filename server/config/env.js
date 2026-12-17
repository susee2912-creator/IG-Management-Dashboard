import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const rawEnv = (process.env.APP_ENV || process.env.NODE_ENV || 'test').toLowerCase();
export const APP_ENV = rawEnv === 'production' ? 'production' : 'test';

const rawPort = process.env.PORT || '5000';
const parsedPort = Number(rawPort);
if (!Number.isInteger(parsedPort) || parsedPort <= 0 || parsedPort > 65535) {
  throw new Error(`Configuration error: Invalid PORT value "${rawPort}".`);
}
export const PORT = parsedPort;

export const MONGODB_URI_TEST =
  process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/ig_dashboard_test';

export const MONGODB_URI_PROD =
  process.env.MONGODB_URI_PROD || 'mongodb://127.0.0.1:27017/ig_dashboard_prod';

const parsedConnectTimeout = Number(process.env.MONGODB_CONNECT_TIMEOUT_MS || 5000);
export const MONGODB_CONNECT_TIMEOUT_MS =
  Number.isFinite(parsedConnectTimeout) && parsedConnectTimeout > 0
    ? parsedConnectTimeout
    : 5000;

const rawInMemoryMode = (process.env.USE_IN_MEMORY_MONGO || 'false').trim().toLowerCase();
export const USE_IN_MEMORY_MONGO = ['true', 'auto', 'false'].includes(rawInMemoryMode)
  ? rawInMemoryMode
  : 'false';

if (APP_ENV === 'production' && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is required in production mode.');
}

if (MONGODB_URI_TEST === MONGODB_URI_PROD) {
  throw new Error(
    'Configuration error: MONGODB_URI_TEST and MONGODB_URI_PROD must point to separate databases.',
  );
}

export const ACTIVE_MONGODB_URI =
  APP_ENV === 'production' ? MONGODB_URI_PROD : MONGODB_URI_TEST;

export const JWT_SECRET =
  process.env.JWT_SECRET || 'ig-dashboard-test-only-jwt-secret-change-in-prod';

export const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '12h';

export const STORAGE_BASE_DIR = path.join(ROOT_DIR, 'server', 'storage', APP_ENV);

export const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
