import { Worker } from 'bullmq';
import { z } from 'zod';
import { createDatabase } from '@platform/database';
import { emailJobSchema, emailQueueName, createRedisClient, WhatsAppOutbox } from '@platform/notifications';
import { notificationProviders } from './providers';

const env = z.object({ DATABASE_URL: z.string().min(1), REDIS_URL: z.url() }).parse(process.env);
const providers = notificationProviders();
const provider = providers.email;
const db = createDatabase(env.DATABASE_URL);
const outbox = new WhatsAppOutbox(db, providers.whatsapp);
const connection = createRedisClient(env.REDIS_URL, null);
const worker = new Worker(emailQueueName, async job => provider.send(emailJobSchema.parse(job.data)), { connection, concurrency: 5 });

worker.on('failed', (job, err) => {
  const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code ?? '') : undefined;
  const responseCode = err && typeof err === 'object' && 'responseCode' in err ? Number((err as { responseCode?: unknown }).responseCode) : undefined;
  console.error(JSON.stringify({
    event: 'notification.failed',
    jobId: job?.id,
    attemptsMade: job?.attemptsMade,
    ...(code ? { code } : {}),
    ...(Number.isFinite(responseCode) ? { responseCode } : {}),
    reason: err?.message?.slice(0, 120),
  }));
});

let lastConnectionError = 0;
worker.on('error', () => {
  if (Date.now() - lastConnectionError > 30000) {
    lastConnectionError = Date.now();
    console.error(JSON.stringify({ event: 'notification.connection_error' }));
  }
});

// Non-fatal startup SMTP connectivity check for early operator visibility.
void provider.verify().catch(err => {
  const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code ?? '') : undefined;
  console.warn(JSON.stringify({ event: 'notification.smtp_verify_warning', ...(code ? { code } : {}) }));
});

// Periodic cleanup of expired Better Auth sessions & verification tokens (every 6 hours).
async function cleanupExpiredAuthRecords() {
  const now = new Date();
  await Promise.all([
    db.session.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.verification.deleteMany({ where: { expiresAt: { lt: now } } }),
  ]);
}
const cleanupInterval = setInterval(() => {
  void cleanupExpiredAuthRecords().catch(() => {
    console.error(JSON.stringify({ event: 'auth.cleanup_error' }));
  });
}, 6 * 60 * 60_000);
cleanupInterval.unref();

let closing = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let pending: Promise<void> = Promise.resolve();
async function poll() {
  let processed = false;
  try { processed = await outbox.runOnce(); }
  catch (err) {
    console.error(JSON.stringify({ event: 'notification.whatsapp_queue_error', reason: err instanceof Error ? err.name : 'unknown' }));
  }
  if (!closing) timer = setTimeout(() => { pending = poll(); }, processed ? 50 : 5000);
}
pending = poll();

async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  clearTimeout(timer);
  clearInterval(cleanupInterval);
  let exitCode = 0;
  try { await pending; } catch { exitCode = 1; }
  try { await worker.close(); } catch { exitCode = 1; }
  try { await connection.quit(); } catch { connection.disconnect(); }
  try { provider.close(); } catch { exitCode = 1; }
  try { await db.$disconnect(); } catch { exitCode = 1; }
  console.info(JSON.stringify({ event: 'worker.shutdown_complete', signal, exitCode }));
  process.exit(exitCode);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
console.info('Notification workers started');
