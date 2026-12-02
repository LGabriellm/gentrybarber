import { createDatabase } from '@platform/database';
import { loadConfig } from '@platform/config';
import { createAuth } from '@platform/auth';
import { QueuedEmailProvider } from '@platform/notifications';
import { createApplication } from './app';
import { FoundationServices } from './services';

const config = loadConfig();
const db = createDatabase(config.DATABASE_URL);
const email = new QueuedEmailProvider(config.REDIS_URL);
const auth = createAuth(db, config, email);
const services = new FoundationServices(db, auth, config);
const app = await createApplication(config, services);
await app.listen(config.API_PORT, config.BIND_HOST);
let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  let exitCode = 0;
  try { await app.close(); } catch { exitCode = 1; }
  try { await email.close(); } catch { exitCode = 1; }
  try { await db.$disconnect(); } catch { exitCode = 1; }
  console.info(JSON.stringify({ event: 'api.shutdown_complete', signal, exitCode }));
  process.exit(exitCode);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', err => {
  console.error(JSON.stringify({ event: 'api.unhandled_rejection', name: err instanceof Error ? err.name : 'unknown' }));
});
process.on('uncaughtException', err => {
  console.error(JSON.stringify({ event: 'api.uncaught_exception', name: err.name }));
  void shutdown('uncaughtException');
});
