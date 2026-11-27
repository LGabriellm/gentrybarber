import { z } from 'zod';
import { SmtpEmailProvider, ConsoleEmailProvider, ZernioWhatsAppProvider, ConsoleWhatsAppProvider, whatsappRuntime } from '@platform/notifications';

const emailAddressRegex = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
function extractEmailAddress(fromHeader: string): string | null {
  const trimmed = fromHeader.trim();
  const angleMatch = /<([^<>]+)>/.exec(trimmed);
  const candidate = (angleMatch ? angleMatch[1]! : trimmed).trim().toLowerCase();
  return emailAddressRegex.test(candidate) ? candidate : null;
}

const optionalTrimmed = z.string().optional().transform(v => {
  const trimmed = v?.trim();
  return trimmed ? trimmed : undefined;
});

export function notificationProviders(input: Record<string, string | undefined> = process.env) {
  const env = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
    NOTIFICATIONS_MODE: z.enum(['live', 'console']).default('live'),
    SMTP_HOST: optionalTrimmed,
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
    SMTP_FROM: optionalTrimmed,
    SMTP_REPLY_TO: optionalTrimmed,
    SMTP_USER: optionalTrimmed,
    SMTP_PASSWORD: optionalTrimmed,
  }).parse(input);
  if (env.NOTIFICATIONS_MODE === 'console') {
    if (env.NODE_ENV === 'production') throw new Error('Console notifications are forbidden in production.');
    return { email: new ConsoleEmailProvider(), whatsapp: new ConsoleWhatsAppProvider() };
  }
  if (!env.SMTP_HOST || !env.SMTP_FROM) throw new Error('Configure SMTP_HOST and SMTP_FROM before starting the notification worker.');
  if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) {
    throw new Error('Configure SMTP_USER and SMTP_PASSWORD together.');
  }
  const fromEmail = extractEmailAddress(env.SMTP_FROM);
  if (!fromEmail) throw new Error('SMTP_FROM must contain a valid email address.');
  if (env.SMTP_REPLY_TO && !extractEmailAddress(env.SMTP_REPLY_TO)) {
    throw new Error('SMTP_REPLY_TO must contain a valid email address.');
  }
  if (env.NODE_ENV === 'production') {
    if (/^(?:localhost|127\.0\.0\.1|mailpit)$/i.test(env.SMTP_HOST)) {
      throw new Error('Production requires a real SMTP_HOST.');
    }
    if (env.SMTP_PORT === 1025) {
      throw new Error('Production SMTP_PORT cannot use local Mailpit port 1025.');
    }
    if (/@(?:localhost|example\.com|example\.org|example\.net)$/i.test(fromEmail)) {
      throw new Error('Replace placeholder SMTP_FROM in production.');
    }
  }
  const runtime = whatsappRuntime(input);
  return {
    email: new SmtpEmailProvider({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      from: env.SMTP_FROM,
      replyTo: env.SMTP_REPLY_TO,
      user: env.SMTP_USER,
      password: env.SMTP_PASSWORD,
    }),
    whatsapp: new ZernioWhatsAppProvider(runtime),
  };
}
