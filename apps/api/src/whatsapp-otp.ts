import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Prisma, PrismaClient } from '@platform/database';
import type { FeatureEngine } from '@platform/billing';
import { AccessError, normalizePhoneToE164 } from '@platform/types';
import {
  ConsoleWhatsAppProvider,
  ZernioWhatsAppProvider,
  WhatsAppSendError,
  inspectZernioWhatsAppTemplates,
  resolveWhatsAppAccount,
  whatsappRuntime,
  type WhatsAppAccount,
  type WhatsAppProvider,
  type WhatsAppRuntime,
} from '@platform/notifications';
import { z } from 'zod';

export const OTP_CODE_TTL_MS = 5 * 60_000;
export const OTP_RESEND_COOLDOWN_MS = 60_000;
export const OTP_TOKEN_TTL_MS = 15 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_THROTTLE_WINDOW_MS = 15 * 60_000;
export const OTP_TENANT_PHONE_LIMIT = 5;
export const OTP_GLOBAL_PHONE_LIMIT = 8;

const idSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const normalizedPhoneSchema = z
  .string()
  .regex(/^\+[1-9]\d{7,14}$/)
  .refine(value => normalizePhoneToE164(value) === value, 'Invalid canonical E.164 phone number');

const sendOtpInputSchema = z.object({
  phone: normalizedPhoneSchema,
}).strict();

const verifyOtpInputSchema = z.object({
  challengeId: idSchema,
  phone: normalizedPhoneSchema,
  code: z.string().trim().regex(/^\d{6}$/, 'Informe o código de 6 dígitos.'),
}).strict();

export function maskPhoneForDisplay(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (phone.startsWith('+55') && (digits.length === 12 || digits.length === 13)) {
    const ddd = digits.slice(2, 4);
    const tail = digits.slice(-4);
    return `(${ddd}) •••••-${tail}`;
  }
  const tail = digits.slice(-4);
  return `••••${tail}`;
}

export interface WhatsAppOtpOptions {
  now?: () => Date;
  env?: () => Record<string, string | undefined>;
  providerFactory?: (runtime: WhatsAppRuntime) => WhatsAppProvider;
  checkOtpTemplateApproved?: (account: WhatsAppAccount, baseUrl?: string) => Promise<boolean>;
  isProduction?: boolean;
}

const OTP_TEMPLATE_CHECK_TTL_MS = 60_000;

interface ResolvedChannel {
  mode: 'live' | 'console';
  accountId: string | null;
  account?: WhatsAppAccount;
  runtime: WhatsAppRuntime;
}

export class WhatsAppOtpService {
  private readonly now: () => Date;
  private readonly getEnv: () => Record<string, string | undefined>;
  private readonly providerFactory?: (runtime: WhatsAppRuntime) => WhatsAppProvider;
  private readonly checkOtpTemplateApproved?: (account: WhatsAppAccount, baseUrl?: string) => Promise<boolean>;
  private readonly isProduction: boolean;
  private readonly templateApprovalCache = new Map<string, { approved: boolean; expiresAtMs: number }>();

  constructor(
    private readonly db: PrismaClient,
    private readonly features: FeatureEngine,
    private readonly secret: string,
    options: WhatsAppOtpOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.getEnv = options.env ?? (() => process.env);
    this.providerFactory = options.providerFactory;
    this.checkOtpTemplateApproved = options.checkOtpTemplateApproved;
    this.isProduction = options.isProduction ?? (process.env.NODE_ENV === 'production');
  }

  invalidateTemplateApprovalCache(accountId?: string | null) {
    if (!accountId) {
      this.templateApprovalCache.clear();
      return;
    }
    const prefix = `${accountId}:`;
    for (const key of this.templateApprovalCache.keys()) {
      if (key.startsWith(prefix)) this.templateApprovalCache.delete(key);
    }
  }

  private async isOtpTemplateReady(account: WhatsAppAccount, baseUrl?: string): Promise<boolean> {
    const cacheKey = `${account.accountId}:${account.otpTemplate}:${account.language}`;
    const nowMs = this.now().getTime();
    const cached = this.templateApprovalCache.get(cacheKey);
    if (cached && cached.expiresAtMs > nowMs) {
      return cached.approved;
    }

    let approved = false;
    try {
      if (this.checkOtpTemplateApproved) {
        approved = await this.checkOtpTemplateApproved(account, baseUrl);
      } else {
        const templates = await inspectZernioWhatsAppTemplates(account, fetch, baseUrl);
        const otpTpl = templates.find(item => item.key === 'booking.otp');
        approved = otpTpl?.status.toUpperCase() === 'APPROVED';
      }
    } catch {
      approved = false;
    }

    if (this.templateApprovalCache.size >= 500) {
      const oldest = this.templateApprovalCache.keys().next().value;
      if (oldest) this.templateApprovalCache.delete(oldest);
    }
    this.templateApprovalCache.set(cacheKey, {
      approved,
      expiresAtMs: nowMs + OTP_TEMPLATE_CHECK_TTL_MS,
    });
    return approved;
  }

  private hashOtpCode(tenantId: string, challengeId: string, phone: string, code: string): string {
    return createHmac('sha256', this.secret)
      .update(`wa-otp-code:v1:${tenantId}:${challengeId}:${phone}:${code}`)
      .digest('hex');
  }

  hashVerificationToken(token: string): string {
    return createHmac('sha256', this.secret)
      .update(`wa-otp-token:v1:${token}`)
      .digest('hex');
  }

  private safeEqualHex(left: string, right: string): boolean {
    if (left.length !== right.length) return false;
    return timingSafeEqual(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'));
  }

  private async resolveChannel(tenantId: string): Promise<ResolvedChannel | null> {
    const enabled = await this.features.hasFeature(tenantId, 'whatsapp_automation');
    if (!enabled) return null;

    const tenant = await this.db.tenant.findUnique({
      where: { id: tenantId },
      select: { status: true, whatsappAutomationPaused: true, zernioAccountId: true },
    });
    if (!tenant || tenant.status !== 'ACTIVE' || tenant.whatsappAutomationPaused) {
      return null;
    }

    const env = this.getEnv();
    const runtime = whatsappRuntime(env);

    if (this.providerFactory) {
      return { mode: 'live', accountId: tenant.zernioAccountId, runtime };
    }

    if (!this.isProduction && env.NOTIFICATIONS_MODE === 'console') {
      return { mode: 'console', accountId: tenant.zernioAccountId, runtime };
    }

    const resolved = resolveWhatsAppAccount(runtime, {
      tenantId,
      accountId: tenant.zernioAccountId,
    });
    if (!resolved) return null;

    // In live production (or when a checker is injected), require the OTP template to be APPROVED
    // on Meta/Zernio before gating public bookings behind OTP — preventing booking lockouts while
    // `booking_otp` is still missing or pending review.
    if (this.checkOtpTemplateApproved || this.isProduction) {
      const approved = await this.isOtpTemplateReady(resolved.account, runtime.baseUrl);
      if (!approved) return null;
    }

    return { mode: 'live', accountId: tenant.zernioAccountId, account: resolved.account, runtime };
  }

  async isRequiredForTenant(tenantId: string): Promise<boolean> {
    try {
      return Boolean(await this.resolveChannel(tenantId));
    } catch {
      return false;
    }
  }

  private createProvider(channel: ResolvedChannel): WhatsAppProvider {
    if (this.providerFactory) return this.providerFactory(channel.runtime);
    if (channel.mode === 'console') return new ConsoleWhatsAppProvider();
    return new ZernioWhatsAppProvider(channel.runtime);
  }

  async sendChallenge(tenantId: string, input: unknown) {
    const { phone } = sendOtpInputSchema.parse(input);
    const channel = await this.resolveChannel(tenantId);
    if (!channel) {
      throw new AccessError('CONFLICT', 'A verificação por WhatsApp não está disponível para esta barbearia no momento.');
    }

    const now = this.now();
    const windowStart = new Date(now.getTime() - OTP_THROTTLE_WINDOW_MS);
    const challengeId = `otp_${randomBytes(12).toString('hex')}`;
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const codeHash = this.hashOtpCode(tenantId, challengeId, phone, code);
    const expiresAt = new Date(now.getTime() + OTP_CODE_TTL_MS);

    // Reserve challenge atomically under a short per-(tenant, phone) advisory lock before external HTTP send.
    await this.db.$transaction(async tx => {
      const lockKey = `wa-otp:${tenantId}:${phone}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;

      const [latest, tenantCount, globalCount] = await Promise.all([
        tx.whatsAppOtpChallenge.findFirst({
          where: { tenantId, phone },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { createdAt: true },
        }),
        tx.whatsAppOtpChallenge.count({
          where: { tenantId, phone, createdAt: { gte: windowStart } },
        }),
        tx.whatsAppOtpChallenge.count({
          where: { phone, createdAt: { gte: windowStart } },
        }),
      ]);

      if (latest) {
        const elapsedMs = now.getTime() - latest.createdAt.getTime();
        if (elapsedMs >= 0 && elapsedMs < OTP_RESEND_COOLDOWN_MS) {
          const retryAfterSeconds = Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsedMs) / 1000));
          throw new AccessError('CONFLICT', `Aguarde ${retryAfterSeconds}s antes de solicitar um novo código.`);
        }
      }

      if (tenantCount >= OTP_TENANT_PHONE_LIMIT || globalCount >= OTP_GLOBAL_PHONE_LIMIT) {
        throw new AccessError('CONFLICT', 'Muitas solicitações de código para este número. Aguarde alguns minutos e tente novamente.');
      }

      // Invalidate any previous open (unverified) challenges for this tenant + phone without deleting them
      // so the 15-minute anti-pumping throttle count remains accurate.
      await tx.whatsAppOtpChallenge.updateMany({
        where: {
          tenantId,
          phone,
          verifiedAt: null,
          consumedAt: null,
          attempts: { lt: OTP_MAX_ATTEMPTS },
        },
        data: { attempts: OTP_MAX_ATTEMPTS },
      });

      await tx.whatsAppOtpChallenge.create({
        data: {
          id: challengeId,
          tenantId,
          phone,
          codeHash,
          attempts: 0,
          maxAttempts: OTP_MAX_ATTEMPTS,
          expiresAt,
          createdAt: now,
        },
      });
    });

    // Send outside any database transaction or advisory lock.
    const provider = this.createProvider(channel);
    try {
      await provider.send({
        tenantId,
        ...(channel.accountId ? { accountId: channel.accountId } : {}),
        to: phone,
        templateKey: 'booking.otp',
        parameters: [code],
        idempotencyKey: `wa:otp:${tenantId}:${challengeId}`,
      });
    } catch (error) {
      // Remove undelivered challenge so transient provider failures don't lock the user in a 60s cooldown.
      await this.db.whatsAppOtpChallenge.deleteMany({ where: { tenantId, id: challengeId } }).catch(() => {});
      if (error instanceof WhatsAppSendError) {
        if (channel.account && (error.code === 'TEMPLATE_NOT_APPROVED' || error.code === 'ACCOUNT_OR_TEMPLATE_NOT_FOUND')) {
          const cacheKey = `${channel.account.accountId}:${channel.account.otpTemplate}:${channel.account.language}`;
          this.templateApprovalCache.set(cacheKey, {
            approved: false,
            expiresAtMs: this.now().getTime() + OTP_TEMPLATE_CHECK_TTL_MS,
          });
        }
        if (error.code === 'INVALID_RECIPIENT' || error.code === 'INVALID_MESSAGE') {
          throw new AccessError('INVALID_INPUT', 'Não foi possível entregar o código neste número. Verifique se ele possui WhatsApp ativo.');
        }
        if (error.code === 'RATE_LIMITED') {
          throw new AccessError('CONFLICT', 'Muitos envios no momento. Aguarde um instante e tente novamente.');
        }
        throw new AccessError('CONFLICT', 'Não foi possível enviar o código no WhatsApp agora. Tente novamente em instantes.');
      }
      throw new AccessError('CONFLICT', 'Não foi possível enviar o código no WhatsApp agora. Tente novamente em instantes.');
    }

    await this.db.auditLog.create({
      data: {
        tenantId,
        actorUserId: null,
        action: 'booking.otp_sent',
        resource: 'WhatsAppOtpChallenge',
        resourceId: challengeId,
      },
    });

    return {
      challengeId,
      expiresInSeconds: Math.floor(OTP_CODE_TTL_MS / 1000),
      resendAfterSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
      maskedPhone: maskPhoneForDisplay(phone),
    };
  }

  async verifyChallenge(tenantId: string, input: unknown) {
    const { challengeId, phone, code } = verifyOtpInputSchema.parse(input);
    const now = this.now();

    const challenge = await this.db.whatsAppOtpChallenge.findFirst({
      where: { tenantId, id: challengeId },
      select: {
        id: true,
        phone: true,
        codeHash: true,
        attempts: true,
        maxAttempts: true,
        expiresAt: true,
        verifiedAt: true,
        consumedAt: true,
      },
    });

    if (!challenge || challenge.phone !== phone) {
      throw new AccessError('UNAUTHENTICATED', 'Código de verificação inválido ou expirado. Solicite um novo código.');
    }
    if (challenge.consumedAt || challenge.verifiedAt) {
      throw new AccessError('UNAUTHENTICATED', 'Este código já foi utilizado. Solicite um novo código se precisar.');
    }
    if (challenge.expiresAt <= now) {
      throw new AccessError('UNAUTHENTICATED', 'Código expirado. Solicite um novo código no WhatsApp.');
    }
    if (challenge.attempts >= challenge.maxAttempts) {
      throw new AccessError('UNAUTHENTICATED', 'Número máximo de tentativas atingido. Solicite um novo código no WhatsApp.');
    }

    const expectedHash = this.hashOtpCode(tenantId, challenge.id, phone, code);
    if (!this.safeEqualHex(expectedHash, challenge.codeHash)) {
      const incremented = await this.db.whatsAppOtpChallenge.updateMany({
        where: {
          tenantId,
          id: challenge.id,
          verifiedAt: null,
          consumedAt: null,
          attempts: { lt: challenge.maxAttempts },
        },
        data: { attempts: { increment: 1 } },
      });
      const remaining = Math.max(0, challenge.maxAttempts - (challenge.attempts + 1));
      if (incremented.count !== 1 || remaining === 0) {
        throw new AccessError('UNAUTHENTICATED', 'Número máximo de tentativas atingido. Solicite um novo código no WhatsApp.');
      }
      throw new AccessError(
        'UNAUTHENTICATED',
        `Código incorreto. Restam ${remaining} ${remaining === 1 ? 'tentativa' : 'tentativas'}.`,
      );
    }

    const verificationToken = randomBytes(32).toString('base64url');
    const verificationTokenHash = this.hashVerificationToken(verificationToken);
    const tokenExpiresAt = new Date(now.getTime() + OTP_TOKEN_TTL_MS);

    const updated = await this.db.$transaction(async tx => {
      const result = await tx.whatsAppOtpChallenge.updateMany({
        where: {
          tenantId,
          id: challenge.id,
          phone,
          verifiedAt: null,
          consumedAt: null,
          expiresAt: { gt: now },
          attempts: { lt: challenge.maxAttempts },
        },
        data: {
          verifiedAt: now,
          verificationTokenHash,
          tokenExpiresAt,
        },
      });
      if (result.count !== 1) return false;
      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: null,
          action: 'booking.otp_verified',
          resource: 'WhatsAppOtpChallenge',
          resourceId: challenge.id,
        },
      });
      return true;
    });

    if (!updated) {
      throw new AccessError('UNAUTHENTICATED', 'Código de verificação inválido ou expirado. Solicite um novo código.');
    }

    return {
      verified: true as const,
      verificationToken,
      expiresInSeconds: Math.floor(OTP_TOKEN_TTL_MS / 1000),
    };
  }

  async consumeVerificationToken(
    tx: Prisma.TransactionClient,
    tenantId: string,
    phone: string,
    token: string,
  ): Promise<void> {
    const now = this.now();
    const verificationTokenHash = this.hashVerificationToken(token);
    const consumed = await tx.whatsAppOtpChallenge.updateMany({
      where: {
        tenantId,
        phone,
        verificationTokenHash,
        verifiedAt: { not: null },
        consumedAt: null,
        tokenExpiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });
    if (consumed.count !== 1) {
      throw new AccessError('UNAUTHENTICATED', 'Validação do WhatsApp expirada ou já utilizada. Solicite um novo código.');
    }
  }
}
