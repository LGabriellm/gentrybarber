import { Queue, UnrecoverableError } from 'bullmq';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { Redis } from 'ioredis';

const safeActionUrlSchema = z.url().refine(value => {
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:') return true;
    return parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}, 'Action URL must use HTTPS');

export const emailJobSchema = z.object({
  to: z.email(),
  subject: z.string().min(1).max(200),
  text: z.string().min(1).max(20000),
  replyTo: z.email().optional(),
  actionUrl: safeActionUrlSchema.optional(),
  actionLabel: z.string().min(1).max(80).optional(),
}).strict();
export type EmailMessage = z.infer<typeof emailJobSchema>;
export interface NotificationProvider { send(message: EmailMessage): Promise<void> }
export const emailQueueName = 'transactional-email';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderSafeEmailHtml(message: EmailMessage): string {
  const paragraphs = message.text
    .split(/\n{2,}/)
    .map(block => `<p style="margin:0 0 14px;line-height:1.6;color:#1f2937;">${escapeHtml(block).replace(/\n/g, '<br/>')}</p>`)
    .join('');
  const cta = message.actionUrl
    ? `<p style="margin:24px 0;"><a href="${escapeHtml(message.actionUrl)}" style="display:inline-block;padding:12px 20px;background:#111827;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">${escapeHtml(message.actionLabel || 'Continuar')}</a></p>`
    : '';
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;"><div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:28px;"><h1 style="margin:0 0 18px;font-size:18px;color:#111827;">${escapeHtml(message.subject)}</h1>${paragraphs}${cta}</div></body></html>`;
}

export function isPermanentSmtpError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const responseCode = (error as { responseCode?: unknown }).responseCode;
  return typeof responseCode === 'number' && responseCode >= 500 && responseCode < 600;
}

export function redisConnection(url: string) {
  const parsed = new URL(url);
  if (!['redis:', 'rediss:'].includes(parsed.protocol)) throw new Error('Invalid Redis URL');
  const dbPath = parsed.pathname.slice(1);
  const db = dbPath ? Number(dbPath) : 0;
  if (!Number.isInteger(db) || db < 0 || db > 15) throw new Error('Invalid Redis database index');
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 6379),
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db,
    ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}

export function createRedisClient(url: string, maxRetriesPerRequest: number | null = 1) {
  return new Redis({ ...redisConnection(url), maxRetriesPerRequest, connectTimeout: 5000, retryStrategy: attempts => Math.min(attempts * 500, 10000) });
}

export class QueuedEmailProvider implements NotificationProvider {
  private readonly queue: Queue;
  private readonly connection: Redis;
  constructor(redisUrl: string) {
    this.connection = createRedisClient(redisUrl);
    this.connection.options.commandTimeout = 5000;
    this.queue = new Queue(emailQueueName, { connection: this.connection });
    let lastError = 0;
    this.queue.on('error', () => { if (Date.now() - lastError > 30000) { lastError = Date.now(); console.error(JSON.stringify({ event: 'notification.queue_unavailable' })); } });
  }
  async send(message: EmailMessage): Promise<void> {
    await this.queue.add('send', emailJobSchema.parse(message), { attempts: 5, backoff: { type: 'exponential', delay: 10_000 }, removeOnComplete: true, removeOnFail: { age: 86400, count: 100 } });
  }
  async close(): Promise<void> { await this.queue.close(); await this.connection.quit().catch(() => this.connection.disconnect()); }
}

export interface SmtpEmailConfig {
  host: string;
  port: number;
  from: string;
  replyTo?: string;
  user?: string;
  password?: string;
}

export class SmtpEmailProvider implements NotificationProvider {
  private readonly transport;
  constructor(private readonly config: SmtpEmailConfig) {
    const hasAuth = Boolean(config.user?.trim());
    this.transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      requireTLS: config.port === 587,
      tls: { minVersion: 'TLSv1.2' },
      pool: true,
      maxConnections: 3,
      maxMessages: 50,
      rateDelta: 1000,
      rateLimit: 2,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      ...(hasAuth ? { auth: { user: config.user!.trim(), pass: config.password ?? '' } } : {}),
    });
  }
  async verify(): Promise<void> {
    await this.transport.verify();
  }
  async send(input: EmailMessage): Promise<void> {
    const message = emailJobSchema.parse(input);
    try {
      await this.transport.sendMail({
        from: this.config.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: renderSafeEmailHtml(message),
        ...(message.replyTo || this.config.replyTo ? { replyTo: message.replyTo ?? this.config.replyTo } : {}),
      });
    } catch (error) {
      if (isPermanentSmtpError(error)) {
        const code = (error as { responseCode?: number }).responseCode;
        throw new UnrecoverableError(`SMTP_PERMANENT_${code ?? '5XX'}`);
      }
      throw error;
    }
  }
  close(): void { this.transport.close(); }
}

export class ConsoleEmailProvider implements NotificationProvider {
  async verify(): Promise<void> {}
  async send(input: EmailMessage): Promise<void> {
    emailJobSchema.parse(input);
    console.info(JSON.stringify({ event: 'notification.email_simulated', delivered: false }));
  }
  close(): void {}
}

export * from './whatsapp';
export * from './whatsapp-outbox';
