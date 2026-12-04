import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const e164Regex = /^\+[1-9]\d{7,14}$/;
const brDddRegex = /^[1-9][1-9]$/;
const identifierRegex = /^[a-zA-Z0-9_-]{4,128}$/;

export function normalizeWhatsAppPhoneToE164(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  if (hasPlus) {
    if (digits.startsWith('55')) {
      const local = digits.slice(2);
      return (local.length === 10 || local.length === 11) && brDddRegex.test(local.slice(0, 2)) ? `+55${local}` : null;
    }
    const candidate = `+${digits}`;
    return e164Regex.test(candidate) ? candidate : null;
  }
  if ((digits.length === 10 || digits.length === 11) && brDddRegex.test(digits.slice(0, 2))) return `+55${digits}`;
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55') && brDddRegex.test(digits.slice(2, 4))) return `+${digits}`;
  return null;
}

export const whatsappOutboxTemplateKeys = [
  'booking.confirmation',
  'booking.customer_reminder',
  'booking.barber_reminder',
] as const;
export type WhatsAppOutboxTemplateKey = typeof whatsappOutboxTemplateKeys[number];

export const whatsappTemplateKeys = [
  ...whatsappOutboxTemplateKeys,
  'booking.otp',
] as const;
export type WhatsAppTemplateKey = typeof whatsappTemplateKeys[number];

const templateNameSchema = z.string().regex(/^[a-z0-9_]{1,512}$/);
const accountSchema = z.object({
  apiKey: z.string().min(16),
  accountId: z.string().regex(identifierRegex),
  template: templateNameSchema.default('booking_confirmation'),
  customerReminderTemplate: templateNameSchema.default('booking_customer_reminder'),
  barberReminderTemplate: templateNameSchema.default('booking_barber_reminder'),
  otpTemplate: templateNameSchema.default('booking_otp'),
  language: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/).default('pt_BR'),
}).strict();

export type WhatsAppAccount = z.infer<typeof accountSchema>;
export interface WhatsAppRuntime {
  apiKey?: string | null;
  baseUrl?: string;
  defaultTemplates?: {
    template: string;
    customerReminderTemplate: string;
    barberReminderTemplate: string;
    otpTemplate?: string;
    language: string;
  };
  defaultAccount?: WhatsAppAccount | null;
  accounts: Record<string, WhatsAppAccount>;
}

const DEFAULT_ZERNIO_BASE_URL = 'https://zernio.com/api/v1';

export function resolveZernioBaseUrl(env: Record<string, string | undefined> = process.env): string {
  const raw = env.ZERNIO_API_BASE_URL?.trim();
  if (!raw) return DEFAULT_ZERNIO_BASE_URL;
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:') throw new Error('ZERNIO_API_BASE_URL must use HTTPS');
  return parsed.toString().replace(/\/+$/, '');
}

export function resolveZernioWebhookSecret(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.ZERNIO_WEBHOOK_SECRET?.trim();
  if (!raw) return null;
  if (raw.length < 16) throw new Error('ZERNIO_WEBHOOK_SECRET must be at least 16 characters');
  return raw;
}

export function sanitizeWhatsAppParam(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 200);
}

export function whatsappRuntime(env: Record<string, string | undefined> = process.env): WhatsAppRuntime {
  try {
    const rawApiKey = env.ZERNIO_API_KEY?.trim() || null;
    const rawAccountId = env.ZERNIO_ACCOUNT_ID?.trim() || null;
    const apiKey = rawApiKey ? z.string().min(16).parse(rawApiKey) : null;
    const baseUrl = resolveZernioBaseUrl(env);

    const defaultTemplates = {
      template: templateNameSchema.parse(env.ZERNIO_CONFIRMATION_TEMPLATE?.trim() || 'booking_confirmation'),
      customerReminderTemplate: templateNameSchema.parse(env.ZERNIO_CUSTOMER_REMINDER_TEMPLATE?.trim() || 'booking_customer_reminder'),
      barberReminderTemplate: templateNameSchema.parse(env.ZERNIO_BARBER_REMINDER_TEMPLATE?.trim() || 'booking_barber_reminder'),
      otpTemplate: templateNameSchema.parse(env.ZERNIO_OTP_TEMPLATE?.trim() || 'booking_otp'),
      language: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/).parse(env.ZERNIO_TEMPLATE_LANGUAGE?.trim() || 'pt_BR'),
    };

    if (rawAccountId && !apiKey) {
      throw new Error('ZERNIO_API_KEY is required when ZERNIO_ACCOUNT_ID is set.');
    }

    const defaultAccount = apiKey && rawAccountId
      ? accountSchema.parse({
          apiKey,
          accountId: rawAccountId,
          ...defaultTemplates,
        })
      : null;

    const accounts = env.WHATSAPP_ACCOUNTS_JSON?.trim()
      ? z.record(z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/), accountSchema).parse(JSON.parse(env.WHATSAPP_ACCOUNTS_JSON))
      : {};

    return { apiKey, baseUrl, defaultTemplates, defaultAccount, accounts };
  } catch (error) {
    const detail = error instanceof z.ZodError ? error.issues[0]?.path.join('.') : undefined;
    throw new Error(`Invalid WhatsApp environment configuration${detail ? ` (${detail})` : ''}; check ZERNIO_API_KEY and ZERNIO_ACCOUNT_ID.`);
  }
}

export function resolveWhatsAppAccount(
  runtime: WhatsAppRuntime,
  options: { tenantId: string; accountId?: string | null },
): { account: WhatsAppAccount; source: 'override' | 'tenant' | 'platform' } | null {
  if (Object.hasOwn(runtime.accounts, options.tenantId)) {
    return { account: runtime.accounts[options.tenantId]!, source: 'override' };
  }
  if (options.accountId) {
    const apiKey = runtime.apiKey ?? runtime.defaultAccount?.apiKey;
    if (apiKey && identifierRegex.test(options.accountId)) {
      const templates = {
        template: runtime.defaultTemplates?.template ?? runtime.defaultAccount?.template ?? 'booking_confirmation',
        customerReminderTemplate: runtime.defaultTemplates?.customerReminderTemplate ?? runtime.defaultAccount?.customerReminderTemplate ?? 'booking_customer_reminder',
        barberReminderTemplate: runtime.defaultTemplates?.barberReminderTemplate ?? runtime.defaultAccount?.barberReminderTemplate ?? 'booking_barber_reminder',
        otpTemplate: runtime.defaultTemplates?.otpTemplate ?? runtime.defaultAccount?.otpTemplate ?? 'booking_otp',
        language: runtime.defaultTemplates?.language ?? runtime.defaultAccount?.language ?? 'pt_BR',
      };
      return {
        account: {
          apiKey,
          accountId: options.accountId,
          ...templates,
        },
        source: 'tenant',
      };
    }
  }
  if (runtime.defaultAccount) {
    return { account: runtime.defaultAccount, source: 'platform' };
  }
  return null;
}

export function resolveWhatsAppTemplateName(account: WhatsAppAccount, templateKey: WhatsAppTemplateKey = 'booking.confirmation'): string {
  if (templateKey === 'booking.customer_reminder') return account.customerReminderTemplate || 'booking_customer_reminder';
  if (templateKey === 'booking.barber_reminder') return account.barberReminderTemplate || 'booking_barber_reminder';
  if (templateKey === 'booking.otp') return account.otpTemplate || 'booking_otp';
  return account.template;
}

export interface WhatsAppConfirmation {
  tenantId: string;
  accountId?: string | null;
  to: string;
  templateKey?: WhatsAppTemplateKey;
  parameters: string[];
  idempotencyKey?: string;
}

export interface WhatsAppProvider {
  send(message: WhatsAppConfirmation): Promise<{ messageId: string }>;
}

export class WhatsAppSendError extends Error {
  constructor(
    readonly kind: 'rejected' | 'retryable' | 'unknown',
    readonly code: string,
    readonly retryAfterMs?: number,
  ) {
    super(code);
  }
}

function validateAndSanitizeWhatsAppMessage(message: WhatsAppConfirmation): { to: string; parameters: string[]; idempotencyKey?: string } {
  const normalizedTo = normalizeWhatsAppPhoneToE164(message.to);
  const expectedParamCount = message.templateKey === 'booking.otp' ? 1 : 4;
  if (!normalizedTo || !message.to.startsWith('+') || message.parameters.length !== expectedParamCount) {
    throw new WhatsAppSendError('rejected', 'INVALID_MESSAGE');
  }
  const parameters = message.parameters.map(sanitizeWhatsAppParam);
  if (parameters.some(p => !p || p.length > 200)) {
    throw new WhatsAppSendError('rejected', 'INVALID_MESSAGE');
  }
  if (message.templateKey === 'booking.otp' && !/^[0-9A-Za-z-]{4,16}$/.test(parameters[0]!)) {
    throw new WhatsAppSendError('rejected', 'INVALID_MESSAGE');
  }
  const rawKey = message.idempotencyKey?.trim();
  const idempotencyKey = rawKey && /^[a-zA-Z0-9:_.-]{1,255}$/.test(rawKey) ? rawKey : undefined;
  return { to: normalizedTo, parameters, idempotencyKey };
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 15 * 60_000);
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs) && dateMs > Date.now()) return Math.min(dateMs - Date.now(), 15 * 60_000);
  return undefined;
}

async function classifyZernioRejection(response: Response): Promise<WhatsAppSendError> {
  if (response.status === 401) return new WhatsAppSendError('rejected', 'PROVIDER_UNAUTHORIZED');
  if (response.status === 403) return new WhatsAppSendError('rejected', 'PROVIDER_FORBIDDEN');
  if (response.status === 404) return new WhatsAppSendError('rejected', 'ACCOUNT_OR_TEMPLATE_NOT_FOUND');

  // Safely inspect provider error body ONLY to map to fixed internal diagnostic codes (never expose raw text).
  const rawText = await response.text().catch(() => '');
  let hint = rawText;
  try {
    const parsed = JSON.parse(rawText) as { error?: unknown; message?: unknown; code?: unknown; details?: unknown };
    hint = [parsed.code, parsed.error, parsed.message, parsed.details]
      .filter(part => typeof part === 'string')
      .join(' ');
  } catch {
    // Plain text error body; match only against fixed internal patterns.
  }

  if (/template.*(?:not\s+approved|pending|rejected|not\s+found|does\s+not\s+exist|missing|invalid)|132001/i.test(hint)) {
    return new WhatsAppSendError('rejected', 'TEMPLATE_NOT_APPROVED');
  }
  if (/(?:invalid|not\s+registered|not\s+on\s+whatsapp|undeliverable).*(?:phone|recipient|participant|number)|131026|131030/i.test(hint)) {
    return new WhatsAppSendError('rejected', 'INVALID_RECIPIENT');
  }
  if (/(?:account.*(?:disconnected|inactive|not\s+found|expired|revoked))/i.test(hint)) {
    return new WhatsAppSendError('rejected', 'ACCOUNT_OR_TEMPLATE_NOT_FOUND');
  }
  return new WhatsAppSendError('rejected', `PROVIDER_REJECTED_${response.status}`);
}

const zernioResponseSchema = z.union([
  z.object({
    data: z.object({
      messageId: z.string().min(1).max(512),
    }),
  }).transform(val => val.data.messageId),
  z.object({
    data: z.object({
      id: z.string().min(1).max(512),
    }),
  }).transform(val => val.data.id),
  z.object({
    messageId: z.string().min(1).max(512),
  }).transform(val => val.messageId),
  z.object({
    id: z.string().min(1).max(512),
  }).transform(val => val.id),
]);

export class ZernioWhatsAppProvider implements WhatsAppProvider {
  constructor(private readonly runtime: WhatsAppRuntime, private readonly request: typeof fetch = fetch) {}

  private resolveAccount(message: WhatsAppConfirmation): WhatsAppAccount | undefined {
    return resolveWhatsAppAccount(this.runtime, {
      tenantId: message.tenantId,
      accountId: message.accountId,
    })?.account;
  }

  async send(message: WhatsAppConfirmation): Promise<{ messageId: string }> {
    const account = this.resolveAccount(message);
    if (!account) throw new WhatsAppSendError('rejected', 'NOT_CONFIGURED');
    const sanitized = validateAndSanitizeWhatsAppMessage(message);

    const templateName = resolveWhatsAppTemplateName(account, message.templateKey ?? 'booking.confirmation');
    const baseUrl = this.runtime.baseUrl || DEFAULT_ZERNIO_BASE_URL;
    let response: Response;
    const sendPayload = (
      params: string[],
      buttonParams?: { index: number; subType: 'url' | 'copy_code' | 'flow'; value: string }[],
    ) => this.request(`${baseUrl}/inbox/conversations`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: {
        authorization: `Bearer ${account.apiKey}`,
        'content-type': 'application/json',
        ...(sanitized.idempotencyKey ? { 'idempotency-key': sanitized.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        accountId: account.accountId,
        participantId: sanitized.to.slice(1),
        templateName,
        templateLanguage: account.language,
        templateParams: params,
        ...(buttonParams?.length ? { templateButtonParams: buttonParams } : {}),
      }),
    });

    try {
      response = await sendPayload(sanitized.parameters);
    } catch {
      throw new WhatsAppSendError('unknown', 'RESPONSE_UNKNOWN');
    }

    // Meta AUTHENTICATION templates with a COPY_CODE button expose a dynamic URL/OTP button slot at index 0.
    // Zernio validates slot count before calling Meta (HTTP 400 INVALID_TEMPLATE_PARAMS), so a single retry
    // with the code mapped to the button slot never risks a duplicate send.
    if (message.templateKey === 'booking.otp' && response.status === 400) {
      const errorPreview = await response.clone().text().catch(() => '');
      const code = sanitized.parameters[0]!;
      if (/INVALID_TEMPLATE_PARAMS|button|slot/i.test(errorPreview)) {
        try {
          response = await sendPayload([code, code]);
        } catch {
          throw new WhatsAppSendError('unknown', 'RESPONSE_UNKNOWN');
        }
        if (response.status === 400) {
          const retryPreview = await response.clone().text().catch(() => '');
          if (/copy_code|templateButtonParams/i.test(retryPreview)) {
            try {
              response = await sendPayload([code], [{ index: 0, subType: 'copy_code', value: code }]);
            } catch {
              throw new WhatsAppSendError('unknown', 'RESPONSE_UNKNOWN');
            }
          }
        }
      }
    }
    if (response.status === 429) {
      throw new WhatsAppSendError('retryable', 'RATE_LIMITED', parseRetryAfterMs(response.headers.get('retry-after')));
    }
    // HTTP 409 on Zernio inbox/conversations means the Idempotency-Key is still in flight; treat as ambiguous, never replay.
    if (response.status === 409 || response.status === 408 || response.status >= 500) {
      throw new WhatsAppSendError('unknown', 'RESPONSE_UNKNOWN');
    }
    if (!response.ok) {
      throw await classifyZernioRejection(response);
    }
    try {
      const messageId = zernioResponseSchema.parse(await response.json());
      return { messageId };
    } catch {
      throw new WhatsAppSendError('unknown', 'RESPONSE_UNKNOWN');
    }
  }
}

export interface ZernioTemplateDefinition {
  key: WhatsAppTemplateKey;
  name: string;
  category: 'UTILITY' | 'AUTHENTICATION';
  text: string;
  example: string[];
}

export interface ZernioTemplateStatus {
  key?: WhatsAppTemplateKey;
  name: string;
  language: string;
  status: string;
  category?: string;
}

export function defaultZernioTemplateDefinitions(account: WhatsAppAccount): ZernioTemplateDefinition[] {
  return [
    {
      key: 'booking.confirmation',
      name: resolveWhatsAppTemplateName(account, 'booking.confirmation'),
      category: 'UTILITY',
      text: 'Olá, {{1}}! Seu agendamento na {{2}} está confirmado para {{3}} às {{4}}. Mensagem automática — para alterações, fale diretamente com a barbearia.',
      example: ['Carlos Silva', 'Barbearia Modelo', '10/11/2026', '14:30 GMT-3'],
    },
    {
      key: 'booking.customer_reminder',
      name: resolveWhatsAppTemplateName(account, 'booking.customer_reminder'),
      category: 'UTILITY',
      text: 'Olá, {{1}}! Lembrete: seu horário na {{2}} começa em 1 hora ({{3}} às {{4}}). Mensagem automática.',
      example: ['Carlos Silva', 'Barbearia Modelo', '10/11/2026', '14:30 GMT-3'],
    },
    {
      key: 'booking.barber_reminder',
      name: resolveWhatsAppTemplateName(account, 'booking.barber_reminder'),
      category: 'UTILITY',
      text: 'Olá, {{1}}! Lembrete da agenda: seu próximo atendimento começa em 15 minutos com o cliente {{2}}, serviço {{3}}, marcado para {{4}}. Mensagem automática.',
      example: ['Rafael', 'Carlos Silva', 'Corte e barba', '14:30 GMT-3'],
    },
    {
      key: 'booking.otp',
      name: resolveWhatsAppTemplateName(account, 'booking.otp'),
      category: 'AUTHENTICATION',
      text: 'Seu código de verificação é {{1}}. Para sua segurança, não compartilhe este código.',
      example: ['123456'],
    },
  ];
}

const rawTemplateItemSchema = z.object({
  name: z.string().min(1).max(512),
  status: z.string().max(64).default('PENDING'),
  language: z.string().max(32).optional(),
  category: z.string().max(64).optional(),
});

const listTemplatesResponseSchema = z.union([
  z.object({ templates: z.array(rawTemplateItemSchema).default([]) }).transform(val => val.templates),
  z.object({ data: z.object({ templates: z.array(rawTemplateItemSchema).default([]) }) }).transform(val => val.data.templates),
  z.object({ data: z.array(rawTemplateItemSchema).default([]) }).transform(val => val.data),
]);

const createTemplateResponseSchema = z.union([
  z.object({ template: rawTemplateItemSchema }).transform(val => val.template),
  z.object({ data: z.object({ template: rawTemplateItemSchema }) }).transform(val => val.data.template),
  z.object({ data: rawTemplateItemSchema }).transform(val => val.data),
  rawTemplateItemSchema,
]);

export async function listZernioWhatsAppTemplates(
  account: WhatsAppAccount,
  request: typeof fetch = fetch,
  baseUrl = DEFAULT_ZERNIO_BASE_URL,
): Promise<ZernioTemplateStatus[]> {
  const query = new URLSearchParams({ accountId: account.accountId });
  const response = await request(`${baseUrl}/whatsapp/templates?${query.toString()}`, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: {
      authorization: `Bearer ${account.apiKey}`,
      accept: 'application/json',
    },
  });
  if (!response.ok) {
    throw new WhatsAppSendError('rejected', `TEMPLATES_FETCH_FAILED_${response.status}`);
  }
  const templates = listTemplatesResponseSchema.parse(await response.json());
  return templates.map(item => ({
    name: item.name,
    language: item.language ?? account.language,
    status: item.status.toUpperCase(),
    ...(item.category ? { category: item.category } : {}),
  }));
}

export async function inspectZernioWhatsAppTemplates(
  account: WhatsAppAccount,
  request: typeof fetch = fetch,
  baseUrl = DEFAULT_ZERNIO_BASE_URL,
): Promise<ZernioTemplateStatus[]> {
  const existing = await listZernioWhatsAppTemplates(account, request, baseUrl);
  return defaultZernioTemplateDefinitions(account).map(def => {
    const matched = existing.find(
      item => item.name === def.name && item.language.toLowerCase() === account.language.toLowerCase(),
    ) ?? existing.find(item => item.name === def.name);
    return {
      key: def.key,
      name: def.name,
      language: matched?.language ?? account.language,
      status: matched?.status ?? 'MISSING',
      ...(matched?.category ? { category: matched.category } : {}),
    };
  });
}

export interface ProvisionZernioTemplateResult {
  name: string;
  status: string;
  detail?: string;
}

function buildZernioTemplateCreatePayload(account: WhatsAppAccount, def: ZernioTemplateDefinition): Record<string, unknown> {
  if (def.category === 'AUTHENTICATION') {
    // Meta Cloud API forbids custom body text/examples on AUTHENTICATION templates and requires
    // preset authentication components (security recommendation + expiry footer + OTP copy_code button).
    return {
      accountId: account.accountId,
      name: def.name,
      category: 'AUTHENTICATION',
      language: account.language,
      message_send_ttl_seconds: 300,
      components: [
        {
          type: 'body',
          add_security_recommendation: true,
        },
        {
          type: 'footer',
          code_expiration_minutes: 5,
        },
        {
          type: 'buttons',
          buttons: [
            {
              type: 'otp',
              otp_type: 'copy_code',
            },
          ],
        },
      ],
    };
  }

  return {
    accountId: account.accountId,
    name: def.name,
    category: def.category,
    language: account.language,
    components: [
      {
        type: 'body',
        text: def.text,
        example: {
          body_text: [def.example],
        },
      },
    ],
  };
}

function extractSanitizedErrorDetail(bodyText: string): string | undefined {
  if (!bodyText.trim()) return undefined;
  try {
    const parsed = JSON.parse(bodyText) as {
      code?: unknown;
      error?: unknown;
      message?: unknown;
      platformError?: { message?: unknown; code?: unknown; details?: unknown };
    };
    const parts = [
      parsed.code,
      parsed.error,
      parsed.message,
      parsed.platformError?.code,
      parsed.platformError?.message,
      parsed.platformError?.details,
    ].filter((part): part is string => typeof part === 'string' && part.trim().length > 0);
    if (parts.length > 0) return parts.join(' — ').slice(0, 240);
  } catch {
    // Plain text fallback
  }
  return bodyText.replace(/\s+/g, ' ').trim().slice(0, 240) || undefined;
}

export async function provisionZernioWhatsAppTemplates(
  account: WhatsAppAccount,
  request: typeof fetch = fetch,
  baseUrl = DEFAULT_ZERNIO_BASE_URL,
): Promise<ProvisionZernioTemplateResult[]> {
  let existing: ZernioTemplateStatus[] = [];
  try {
    existing = await listZernioWhatsAppTemplates(account, request, baseUrl);
  } catch {
    // Non-fatal: proceed with direct POST creation if listing fails or isn't mocked.
  }

  const results: ProvisionZernioTemplateResult[] = [];
  for (const def of defaultZernioTemplateDefinitions(account)) {
    const matched = existing.find(
      item => item.name === def.name && item.language.toLowerCase() === account.language.toLowerCase(),
    );
    if (matched) {
      results.push({ name: def.name, status: matched.status });
      continue;
    }

    const response = await request(`${baseUrl}/whatsapp/templates`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: {
        authorization: `Bearer ${account.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(buildZernioTemplateCreatePayload(account, def)),
    });
    if (response.status === 409) {
      results.push({ name: def.name, status: 'ALREADY_EXISTS' });
      continue;
    }
    if (!response.ok) {
      const bodyText = await response.text().catch(() => '');
      if (/already\s+exists|duplicate/i.test(bodyText)) {
        results.push({ name: def.name, status: 'ALREADY_EXISTS' });
        continue;
      }
      const detail = extractSanitizedErrorDetail(bodyText);
      results.push({ name: def.name, status: `FAILED_${response.status}`, ...(detail ? { detail } : {}) });
      continue;
    }
    const parsed = createTemplateResponseSchema.parse(await response.json());
    results.push({ name: parsed.name, status: parsed.status.toUpperCase() });
  }
  return results;
}

const profileIdObjSchema = z.object({
  _id: z.string().regex(identifierRegex).optional(),
  id: z.string().regex(identifierRegex).optional(),
});

const createProfileResponseSchema = z.union([
  z.object({ profile: profileIdObjSchema }).transform(val => val.profile._id ?? val.profile.id),
  z.object({ data: z.object({ profile: profileIdObjSchema }) }).transform(val => val.data.profile._id ?? val.data.profile.id),
  z.object({ data: profileIdObjSchema }).transform(val => val.data._id ?? val.data.id),
  profileIdObjSchema.transform(val => val._id ?? val.id),
]);

export async function createZernioProfile(
  apiKey: string,
  tenant: { id: string; name: string; slug: string },
  request: typeof fetch = fetch,
  baseUrl = DEFAULT_ZERNIO_BASE_URL,
): Promise<{ profileId: string }> {
  const response = await request(`${baseUrl}/profiles`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      name: tenant.name.slice(0, 120),
      description: `WhatsApp Business (${tenant.slug})`,
      externalId: tenant.id,
    }),
  });
  if (!response.ok) {
    throw new WhatsAppSendError('rejected', `PROFILE_CREATION_FAILED_${response.status}`);
  }
  const profileId = createProfileResponseSchema.parse(await response.json());
  if (!profileId) throw new WhatsAppSendError('rejected', 'PROFILE_CREATION_FAILED');
  return { profileId };
}

const httpsUrlSchema = z.url().refine(value => new URL(value).protocol === 'https:', 'authUrl must use HTTPS');

const connectUrlResponseSchema = z.union([
  z.object({ authUrl: httpsUrlSchema }).transform(val => val.authUrl),
  z.object({ data: z.object({ authUrl: httpsUrlSchema }) }).transform(val => val.data.authUrl),
  z.object({ url: httpsUrlSchema }).transform(val => val.url),
  z.object({ data: z.object({ url: httpsUrlSchema }) }).transform(val => val.data.url),
]);

export async function getZernioWhatsAppConnectUrl(
  apiKey: string,
  params: { profileId: string; redirectUrl: string; mode?: 'coexistence' | 'api' },
  request: typeof fetch = fetch,
  baseUrl = DEFAULT_ZERNIO_BASE_URL,
): Promise<{ authUrl: string }> {
  const query = new URLSearchParams({
    profileId: params.profileId,
    redirect_url: params.redirectUrl,
    ...(params.mode === 'api' ? { onboarding: 'api' } : {}),
  });
  const response = await request(`${baseUrl}/connect/whatsapp?${query.toString()}`, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: {
      authorization: `Bearer ${apiKey}`,
      accept: 'application/json',
    },
  });
  if (!response.ok) {
    throw new WhatsAppSendError('rejected', `CONNECT_URL_FAILED_${response.status}`);
  }
  const authUrl = connectUrlResponseSchema.parse(await response.json());
  return { authUrl };
}

const rawAccountItemSchema = z.object({
  _id: z.string().regex(identifierRegex).optional(),
  id: z.string().regex(identifierRegex).optional(),
  phoneNumber: z.string().max(64).nullish(),
  username: z.string().max(64).nullish(),
  displayName: z.string().max(160).nullish(),
  name: z.string().max(160).nullish(),
  status: z.string().max(64).nullish(),
  isActive: z.boolean().optional(),
});

const listAccountsResponseSchema = z.union([
  z.object({ accounts: z.array(rawAccountItemSchema).default([]) }).transform(val => val.accounts),
  z.object({ data: z.object({ accounts: z.array(rawAccountItemSchema).default([]) }) }).transform(val => val.data.accounts),
  z.object({ data: z.array(rawAccountItemSchema).default([]) }).transform(val => val.data),
]);

const inactiveStatusRegex = /^(?:disconnected|revoked|suspended|expired|inactive|deleted|error)$/i;

export interface ZernioWhatsAppAccountInfo {
  accountId: string;
  phone: string | null;
  name: string | null;
  status: string;
  isActive: boolean;
}

export async function listZernioProfileWhatsAppAccounts(
  apiKey: string,
  profileId?: string | null,
  request: typeof fetch = fetch,
  baseUrl = DEFAULT_ZERNIO_BASE_URL,
): Promise<ZernioWhatsAppAccountInfo[]> {
  const query = new URLSearchParams({
    ...(profileId ? { profileId } : {}),
    platform: 'whatsapp',
  });
  const response = await request(`${baseUrl}/accounts?${query.toString()}`, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: {
      authorization: `Bearer ${apiKey}`,
      accept: 'application/json',
    },
  });
  if (!response.ok) {
    throw new WhatsAppSendError('rejected', `ACCOUNTS_FETCH_FAILED_${response.status}`);
  }
  const accounts = listAccountsResponseSchema.parse(await response.json());

  return accounts
    .map(item => {
      const rawPhone = item.phoneNumber ?? item.username ?? null;
      const status = item.status ?? (item.isActive === false ? 'disconnected' : 'connected');
      const isActive = item.isActive !== undefined ? item.isActive && !inactiveStatusRegex.test(status) : !inactiveStatusRegex.test(status);
      return {
        accountId: item._id ?? item.id ?? '',
        phone: rawPhone ? (normalizeWhatsAppPhoneToE164(rawPhone) ?? rawPhone) : null,
        name: item.displayName ?? item.name ?? null,
        status,
        isActive,
      };
    })
    .filter(item => Boolean(item.accountId));
}

export async function disconnectZernioWhatsAppAccount(
  apiKey: string,
  accountId: string,
  request: typeof fetch = fetch,
  baseUrl = DEFAULT_ZERNIO_BASE_URL,
): Promise<{ disconnected: boolean }> {
  if (!identifierRegex.test(accountId)) {
    throw new WhatsAppSendError('rejected', 'INVALID_ACCOUNT_ID');
  }
  const response = await request(`${baseUrl}/accounts/${encodeURIComponent(accountId)}`, {
    method: 'DELETE',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: {
      authorization: `Bearer ${apiKey}`,
      accept: 'application/json',
    },
  });
  // Treat 404 as already disconnected on the provider side.
  if (response.ok || response.status === 404) {
    return { disconnected: true };
  }
  throw new WhatsAppSendError('rejected', `ACCOUNT_DISCONNECT_FAILED_${response.status}`);
}

export function verifyZernioWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!secret || secret.length < 16 || !signatureHeader) return false;
  const cleaned = signatureHeader.trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleaned)) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const providedBuf = Buffer.from(cleaned, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  return providedBuf.length === expectedBuf.length && timingSafeEqual(providedBuf, expectedBuf);
}

const zernioWebhookPayloadSchema = z.object({
  id: z.string().max(128).optional(),
  event: z.string().min(1).max(128).optional(),
  type: z.string().min(1).max(128).optional(),
  accountId: z.string().regex(identifierRegex).optional(),
  profileId: z.string().regex(identifierRegex).optional(),
  status: z.string().max(64).optional(),
  messageId: z.string().min(1).max(512).optional(),
  data: z.object({
    accountId: z.string().regex(identifierRegex).optional(),
    account: z.object({
      _id: z.string().regex(identifierRegex).optional(),
      id: z.string().regex(identifierRegex).optional(),
      status: z.string().max(64).optional(),
    }).optional(),
    profileId: z.string().regex(identifierRegex).optional(),
    status: z.string().max(64).optional(),
    messageId: z.string().min(1).max(512).optional(),
    templateName: z.string().max(512).optional(),
  }).optional(),
});

export interface ParsedZernioWebhookEvent {
  eventId: string | null;
  eventType: string;
  accountId: string | null;
  profileId: string | null;
  status: string | null;
  messageId: string | null;
  templateName: string | null;
}

export function parseZernioWebhookEvent(payload: unknown): ParsedZernioWebhookEvent | null {
  const result = zernioWebhookPayloadSchema.safeParse(payload);
  if (!result.success) return null;
  const raw = result.data;
  const eventType = (raw.event ?? raw.type ?? '').trim();
  if (!eventType) return null;
  return {
    eventId: raw.id ?? null,
    eventType,
    accountId: raw.data?.accountId ?? raw.data?.account?._id ?? raw.data?.account?.id ?? raw.accountId ?? null,
    profileId: raw.data?.profileId ?? raw.profileId ?? null,
    status: raw.data?.status ?? raw.data?.account?.status ?? raw.status ?? null,
    messageId: raw.data?.messageId ?? raw.messageId ?? null,
    templateName: raw.data?.templateName ?? null,
  };
}

export class ConsoleWhatsAppProvider implements WhatsAppProvider {
  async send(message: WhatsAppConfirmation): Promise<{ messageId: string }> {
    validateAndSanitizeWhatsAppMessage(message);
    console.info(JSON.stringify({
      event: 'notification.whatsapp_simulated',
      delivered: false,
      templateKey: message.templateKey ?? 'booking.confirmation',
    }));
    return { messageId: 'simulated-whatsapp' };
  }
}
