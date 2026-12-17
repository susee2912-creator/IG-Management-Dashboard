import mongoose from 'mongoose';
import {
  ACTIVE_MONGODB_URI,
  APP_ENV,
  MONGODB_CONNECT_TIMEOUT_MS,
  USE_IN_MEMORY_MONGO,
} from './env.js';

let memoryServer = null;
let listenersAttached = false;

function maskMongoUri(uri) {
  return String(uri || '').replace(/\/\/([^:/@]+):([^@]+)@/, '//$1:***@');
}

function getServerDetailMessages(err) {
  const servers = err?.reason?.servers;
  if (!(servers instanceof Map)) return [];
  const details = [];
  for (const [host, desc] of servers.entries()) {
    const msg = desc?.error?.message;
    if (msg) details.push(`${host}: ${msg}`);
  }
  return details;
}

function formatMongoConnectionError(err, uri, timeoutMs) {
  const maskedUri = maskMongoUri(uri);
  const serverDetails = getServerDetailMessages(err);
  const combined = [err?.message || '', ...serverDetails].join(' ');

  if (/ssl alert number 80|tlsv1 alert internal error/i.test(combined)) {
    return (
      `MongoDB Atlas rejected the TLS connection to "${maskedUri}" (timeout: ${timeoutMs}ms). ` +
      'This usually means your current IP address is not whitelisted in MongoDB Atlas Network Access. ' +
      'Add your IP in Atlas, point MONGODB_URI_TEST to a running local MongoDB, or set USE_IN_MEMORY_MONGO=auto in test mode.'
    );
  }

  if (/ECONNREFUSED/i.test(combined)) {
    return (
      `MongoDB connection refused for "${maskedUri}" (timeout: ${timeoutMs}ms). ` +
      'Verify that the MongoDB service is running and listening on the configured host and port.'
    );
  }

  if (/authentication failed|bad auth/i.test(combined)) {
    return `MongoDB authentication failed for "${maskedUri}". Verify the username and password in your .env file.`;
  }

  const detailSuffix = serverDetails.length > 0 ? ` (${serverDetails[0]})` : '';
  return `MongoDB connection failed for "${maskedUri}" after ${timeoutMs}ms: ${err?.message || 'Unknown error'}${detailSuffix}`;
}

function attachConnectionListeners() {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('error', (err) => {
    console.error('[DB] Mongoose runtime error:', err.message);
  });
}

async function connectInMemoryMongo() {
  if (APP_ENV === 'production') {
    throw new Error('In-memory MongoDB cannot be used in production mode.');
  }
  const { MongoMemoryServer } = await import('mongodb-memory-server');
  memoryServer = await MongoMemoryServer.create({
    instance: {
      dbName: 'ig_dashboard_test',
    },
  });
  try {
    const memoryUri = memoryServer.getUri('ig_dashboard_test');
    await mongoose.connect(memoryUri, getConnectOptions());
    return mongoose.connection;
  } catch (err) {
    await memoryServer.stop().catch(() => {});
    memoryServer = null;
    throw err;
  }
}

function getConnectOptions() {
  return {
    serverSelectionTimeoutMS: MONGODB_CONNECT_TIMEOUT_MS,
    connectTimeoutMS: MONGODB_CONNECT_TIMEOUT_MS,
    socketTimeoutMS: 45000,
  };
}

export async function connectDatabase(overrideUri = null) {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  attachConnectionListeners();

  const mode = overrideUri
    ? 'false'
    : (process.env.USE_IN_MEMORY_MONGO || USE_IN_MEMORY_MONGO || 'false').trim().toLowerCase();

  const uri = overrideUri || ACTIVE_MONGODB_URI;

  if (mode === 'true') {
    console.log('[DB] Starting in-memory MongoDB (USE_IN_MEMORY_MONGO=true)...');
    return connectInMemoryMongo();
  }

  console.log(
    `[DB] Connecting to ${maskMongoUri(uri)} (timeout: ${MONGODB_CONNECT_TIMEOUT_MS}ms)...`,
  );

  try {
    await mongoose.connect(uri, getConnectOptions());
    return mongoose.connection;
  } catch (err) {
    await mongoose.disconnect().catch(() => {});
    const friendlyMessage = formatMongoConnectionError(
      err,
      uri,
      MONGODB_CONNECT_TIMEOUT_MS,
    );

    if (mode === 'auto' && APP_ENV !== 'production') {
      console.warn(`[DB] ${friendlyMessage}`);
      console.warn(
        '[DB] Falling back to local in-memory MongoDB for test mode (ig_dashboard_test).',
      );
      return connectInMemoryMongo();
    }

    throw new Error(friendlyMessage, { cause: err });
  }
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}

export function getDbInfo() {
  return {
    appEnv: APP_ENV,
    readyState: mongoose.connection.readyState,
    dbName: mongoose.connection.name || null,
    usingMemoryServer: Boolean(memoryServer),
  };
}
