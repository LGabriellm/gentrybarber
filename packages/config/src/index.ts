import { z } from 'zod';

const emailAddressRegex = /^[^\s@<>]+@(?:localhost|[^\s@<>]+\.[^\s@<>]+)$/;

export function extractEmailAddress(fromHeader: string): string | null {
  const trimmed = fromHeader.trim();
  const angleMatch = /<([^<>]+)>/.exec(trimmed);
  const candidate = (angleMatch ? angleMatch[1]! : trimmed).trim().toLowerCase();
  return emailAddressRegex.test(candidate) ? candidate : null;
}

const redisUrlSchema = z.url().refine(value => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'redis:' || parsed.protocol === 'rediss:';
  } catch {
    return false;
  }
}, 'REDIS_URL must use redis:// or rediss://');

const optionalTrimmed = z.string().optional().transform(v => {
  const trimmed = v?.trim();
  return trimmed ? trimmed : undefined;
});

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  COMPANY_NAME: z.string().trim().min(1).default('GentryHub'),
  PLATFORM_NAME: z.string().trim().min(1).default('GentryBarber'),
  PLATFORM_DOMAIN: z.string().trim().min(1).transform(v => v.toLowerCase()).default('localhost'),
  DATABASE_URL: z.url().startsWith('postgresql://'),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url().transform(v => v.replace(/\/+$/, '')),
  TRUSTED_ORIGINS: z.string().min(1).transform(value =>
    value.split(',').map(item => z.url().parse(item.trim().replace(/\/+$/, ''))),
  ),
  REDIS_URL: redisUrlSchema,
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
  RATE_LIMIT_NAMESPACE: z.string().regex(/^[a-zA-Z0-9:_-]{1,100}$/).default('platform:http:'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  BIND_HOST: z.string().default('127.0.0.1'),
  TRUST_PROXY_CIDRS: z.string().default('').transform(value =>
    value.split(',').map(item => item.trim()).filter(Boolean).map(item =>
      z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]).parse(item),
    ),
  ),
  INTERNAL_PROXY_SECRET: optionalTrimmed,
  SMTP_HOST: optionalTrimmed,
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_FROM: optionalTrimmed,
  SMTP_REPLY_TO: optionalTrimmed,
  SMTP_USER: optionalTrimmed,
  SMTP_PASSWORD: optionalTrimmed,
  SUPPORT_EMAIL: optionalTrimmed,
  SUPPORT_WHATSAPP: optionalTrimmed,
  WEB_PUBLIC_URL: optionalTrimmed,
  VERCEL_API_TOKEN: optionalTrimmed,
  VERCEL_TEAM_ID: optionalTrimmed,
  VERCEL_PROJECT_WEB_PUBLIC: optionalTrimmed,
  VERCEL_PROJECT_DASHBOARD: optionalTrimmed,
  VERCEL_PROJECT_ADMIN: optionalTrimmed,
  VPS_AGENT_URL: optionalTrimmed,
  VPS_AGENT_SECRET: optionalTrimmed,
  HOSTINGER_API_TOKEN: optionalTrimmed,
  HOSTINGER_VM_ID: optionalTrimmed,
  TURNSTILE_SECRET_KEY: optionalTrimmed,
});

export function loadConfig(source: Record<string, string | undefined> = process.env) {
  const config = envSchema.parse(source);
  if (Boolean(config.SMTP_USER) !== Boolean(config.SMTP_PASSWORD)) {
    throw new Error('SMTP_USER and SMTP_PASSWORD must be provided together');
  }
  if (config.SMTP_FROM && !extractEmailAddress(config.SMTP_FROM)) {
    throw new Error('SMTP_FROM must contain a valid email address');
  }
  if (config.SMTP_REPLY_TO && !extractEmailAddress(config.SMTP_REPLY_TO)) {
    throw new Error('SMTP_REPLY_TO must contain a valid email address');
  }
  if (config.INTERNAL_PROXY_SECRET && config.INTERNAL_PROXY_SECRET.length < 32) {
    throw new Error('INTERNAL_PROXY_SECRET must be at least 32 characters');
  }
  if (config.NODE_ENV === 'production') {
    const domain = config.PLATFORM_DOMAIN;
    if (domain === 'localhost' || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(domain)) {
      throw new Error('Production requires a valid platform domain');
    }
    const expectedAuthUrl = `https://api.${domain}`;
    const expectedOrigins = [`https://dashboard.${domain}`, `https://admin.${domain}`];
    if (
      config.BETTER_AUTH_URL !== expectedAuthUrl
      || config.TRUSTED_ORIGINS.length !== expectedOrigins.length
      || expectedOrigins.some(origin => !config.TRUSTED_ORIGINS.includes(origin))
    ) {
      throw new Error('Production authentication URLs must use the platform service hostnames over HTTPS');
    }
    if (/localhost|example|change[-_]?me/i.test(config.BETTER_AUTH_SECRET)) {
      throw new Error('Replace the placeholder authentication secret');
    }
    if (source.DEMO_MODE === 'true') {
      throw new Error('Demo fixtures cannot run in production');
    }
    if (!config.SMTP_HOST || !config.SMTP_FROM) {
      throw new Error('SMTP_HOST and SMTP_FROM are required in production');
    }
    if (/^(?:localhost|127\.0\.0\.1|mailpit)$/i.test(config.SMTP_HOST)) {
      throw new Error('Production requires a real SMTP_HOST');
    }
    if (config.SMTP_PORT === 1025) {
      throw new Error('Production SMTP_PORT cannot use local Mailpit port 1025');
    }
    const fromEmail = extractEmailAddress(config.SMTP_FROM);
    if (!fromEmail || /@(?:localhost|example\.com|example\.org|example\.net)$/i.test(fromEmail)) {
      throw new Error('Replace the placeholder SMTP_FROM address in production');
    }
  }
  return config;
}

export type PlatformConfig = ReturnType<typeof loadConfig>;
export const companyName = () => process.env.COMPANY_NAME?.trim() || 'GentryHub';
export const platformName = () => process.env.PLATFORM_NAME?.trim() || 'GentryBarber';

export interface HubServiceDefinition {
  readonly key: string;
  readonly name: string;
  readonly shortName: string;
  readonly tagline: string;
  readonly description: string;
  readonly status: 'ACTIVE' | 'PLANNED';
  readonly entityLabelPlural: string;
  readonly entityLabelSingular: string;
}

export const hubServices = [
  {
    key: 'gentrybarber',
    name: 'GentryBarber',
    shortName: 'Barbearias',
    tagline: 'Agenda, catálogo, WhatsApp e presença digital para barbearias',
    description: 'Operação completa de barbearias: agendamento online, equipe, horários, clientes, financeiro, automação de WhatsApp e site próprio.',
    status: 'ACTIVE',
    entityLabelPlural: 'Barbearias',
    entityLabelSingular: 'Barbearia',
  },
] as const satisfies readonly HubServiceDefinition[];

export const defaultHubServiceKey = 'gentrybarber' as const;

export function supportContact() {
  const email = process.env.SUPPORT_EMAIL?.trim() || process.env.SMTP_REPLY_TO?.trim() || undefined;
  const whatsapp = process.env.SUPPORT_WHATSAPP?.trim() || undefined;
  const digits = whatsapp?.replace(/\D/g, '') || '';
  const whatsappDigits = digits.length >= 10 && digits.length <= 15
    ? (!whatsapp?.startsWith('+') && (digits.length === 10 || digits.length === 11) ? `55${digits}` : digits)
    : undefined;
  return { email, whatsapp, whatsappDigits };
}
export * from './logger';
