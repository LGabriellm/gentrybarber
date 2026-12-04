import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@platform/database';
import type { FeatureEngine } from '@platform/billing';
import { WhatsAppSendError, type WhatsAppConfirmation, type WhatsAppProvider } from '@platform/notifications';
import {
  maskPhoneForDisplay,
  OTP_CODE_TTL_MS,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TOKEN_TTL_MS,
  WhatsAppOtpService,
} from './whatsapp-otp';

interface StoredChallenge {
  id: string;
  tenantId: string;
  phone: string;
  codeHash: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  verifiedAt: Date | null;
  verificationTokenHash: string | null;
  tokenExpiresAt: Date | null;
  consumedAt: Date | null;
  createdAt: Date;
}

function createFakeEnv(options: {
  featureEnabled?: boolean;
  tenantStatus?: 'ACTIVE' | 'SUSPENDED';
  paused?: boolean;
  zernioAccountId?: string | null;
  env?: Record<string, string | undefined>;
  isProduction?: boolean;
  provider?: WhatsAppProvider;
  checkOtpTemplateApproved?: () => Promise<boolean>;
} = {}) {
  let currentNow = new Date('2026-12-03T18:00:00.000Z');
  const challenges: StoredChallenge[] = [];
  const audits: { tenantId: string; action: string; resourceId: string }[] = [];
  const sentMessages: WhatsAppConfirmation[] = [];

  const provider: WhatsAppProvider = options.provider ?? {
    send: vi.fn(async (msg: WhatsAppConfirmation) => {
      sentMessages.push(msg);
      return { messageId: `wamid.${sentMessages.length}` };
    }),
  };

  const matchWhere = (row: StoredChallenge, where: Record<string, unknown>): boolean => {
    for (const [key, cond] of Object.entries(where)) {
      if (cond === undefined) continue;
      const val = row[key as keyof StoredChallenge];
      if (cond === null) {
        if (val !== null) return false;
      } else if (typeof cond === 'object' && !(cond instanceof Date)) {
        const obj = cond as Record<string, unknown>;
        if ('not' in obj && obj.not === null && val === null) return false;
        if ('lt' in obj && !(typeof val === 'number' && val < (obj.lt as number))) return false;
        if ('gte' in obj && !(val instanceof Date && val.getTime() >= (obj.gte as Date).getTime())) return false;
        if ('gt' in obj && !(val instanceof Date && val.getTime() > (obj.gt as Date).getTime())) return false;
      } else if (val !== cond) {
        return false;
      }
    }
    return true;
  };

  const challengeDelegate = {
    findFirst: vi.fn(async ({ where, orderBy }: { where: Record<string, unknown>; orderBy?: unknown }) => {
      const matched = challenges.filter(row => matchWhere(row, where));
      if (orderBy) {
        matched.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      }
      return matched[0] ?? null;
    }),
    count: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      return challenges.filter(row => matchWhere(row, where)).length;
    }),
    create: vi.fn(async ({ data }: { data: Partial<StoredChallenge> & { id: string; tenantId: string; phone: string; codeHash: string; expiresAt: Date } }) => {
      const created: StoredChallenge = {
        id: data.id,
        tenantId: data.tenantId,
        phone: data.phone,
        codeHash: data.codeHash,
        attempts: data.attempts ?? 0,
        maxAttempts: data.maxAttempts ?? OTP_MAX_ATTEMPTS,
        expiresAt: data.expiresAt,
        verifiedAt: null,
        verificationTokenHash: null,
        tokenExpiresAt: null,
        consumedAt: null,
        createdAt: data.createdAt ?? currentNow,
      };
      challenges.push(created);
      return created;
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      let count = 0;
      for (const row of challenges) {
        if (!matchWhere(row, where)) continue;
        for (const [k, v] of Object.entries(data)) {
          if (k === 'attempts' && typeof v === 'object' && v !== null && 'increment' in v) {
            row.attempts += (v as { increment: number }).increment;
          } else {
            (row as unknown as Record<string, unknown>)[k] = v;
          }
        }
        count++;
      }
      return { count };
    }),
    deleteMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const before = challenges.length;
      for (let i = challenges.length - 1; i >= 0; i--) {
        if (matchWhere(challenges[i]!, where)) challenges.splice(i, 1);
      }
      return { count: before - challenges.length };
    }),
  };

  const db = {
    tenant: {
      findUnique: vi.fn(async () => ({
        status: options.tenantStatus ?? 'ACTIVE',
        whatsappAutomationPaused: options.paused ?? false,
        zernioAccountId: options.zernioAccountId ?? null,
      })),
    },
    whatsAppOtpChallenge: challengeDelegate,
    auditLog: {
      create: vi.fn(async ({ data }: { data: { tenantId: string; action: string; resourceId: string } }) => {
        audits.push(data);
        return data;
      }),
    },
    $executeRaw: vi.fn(async () => 0),
    $transaction: vi.fn(async <T>(fn: (tx: unknown) => Promise<T>) => fn(db)),
  } as unknown as PrismaClient;

  const features = {
    hasFeature: vi.fn(async () => options.featureEnabled ?? true),
  } as unknown as FeatureEngine;

  const service = new WhatsAppOtpService(db, features, 'unit-test-secret-at-least-32-chars-long', {
    now: () => currentNow,
    env: () => options.env ?? {},
    providerFactory: options.env ? undefined : () => provider,
    checkOtpTemplateApproved: options.checkOtpTemplateApproved,
    isProduction: options.isProduction ?? false,
  });

  return {
    service,
    db,
    challenges,
    audits,
    sentMessages,
    advanceMs: (ms: number) => { currentNow = new Date(currentNow.getTime() + ms); },
  };
}

describe('WhatsAppOtpService', () => {
  it('masks BR and international phone numbers safely for UI display', () => {
    expect(maskPhoneForDisplay('+5511998765432')).toBe('(11) •••••-5432');
    expect(maskPhoneForDisplay('+552134567890')).toBe('(21) •••••-7890');
    expect(maskPhoneForDisplay('+14155551234')).toBe('••••1234');
  });

  it('determines tenant OTP requirement based on feature, pause state, and active channel', async () => {
    const disabled = createFakeEnv({ featureEnabled: false });
    expect(await disabled.service.isRequiredForTenant('t1')).toBe(false);

    const paused = createFakeEnv({ paused: true });
    expect(await paused.service.isRequiredForTenant('t1')).toBe(false);

    const noAccount = createFakeEnv({ env: {} });
    expect(await noAccount.service.isRequiredForTenant('t1')).toBe(false);

    const withGlobalAccount = createFakeEnv({
      env: { ZERNIO_API_KEY: 'sk_live_fictitious_key_12345', ZERNIO_ACCOUNT_ID: 'acc_global_1234' },
    });
    expect(await withGlobalAccount.service.isRequiredForTenant('t1')).toBe(true);

    const consoleDev = createFakeEnv({ env: { NOTIFICATIONS_MODE: 'console' }, isProduction: false });
    expect(await consoleDev.service.isRequiredForTenant('t1')).toBe(true);

    const consoleProd = createFakeEnv({ env: { NOTIFICATIONS_MODE: 'console' }, isProduction: true });
    expect(await consoleProd.service.isRequiredForTenant('t1')).toBe(false);

    let approved = false;
    const checkOtpTemplateApproved = vi.fn(async () => approved);
    const gatedByApproval = createFakeEnv({
      env: { ZERNIO_API_KEY: 'sk_live_fictitious_key_12345', ZERNIO_ACCOUNT_ID: 'acc_global_1234' },
      isProduction: true,
      checkOtpTemplateApproved,
    });
    expect(await gatedByApproval.service.isRequiredForTenant('t1')).toBe(false);
    // Cached within TTL
    approved = true;
    expect(await gatedByApproval.service.isRequiredForTenant('t1')).toBe(false);
    expect(checkOtpTemplateApproved).toHaveBeenCalledTimes(1);
    // Cache invalidation picks up approval immediately
    gatedByApproval.service.invalidateTemplateApprovalCache('acc_global_1234');
    expect(await gatedByApproval.service.isRequiredForTenant('t1')).toBe(true);
    expect(checkOtpTemplateApproved).toHaveBeenCalledTimes(2);
  });

  it('sends a 6-digit OTP, stores only its HMAC hash, verifies once, and consumes token atomically', async () => {
    const env = createFakeEnv();
    const sent = await env.service.sendChallenge('tenant-a', { phone: '+5511999998888' });

    expect(sent).toMatchObject({
      expiresInSeconds: OTP_CODE_TTL_MS / 1000,
      resendAfterSeconds: OTP_RESEND_COOLDOWN_MS / 1000,
      maskedPhone: '(11) •••••-8888',
    });
    expect(env.sentMessages).toHaveLength(1);
    const code = env.sentMessages[0]!.parameters[0]!;
    expect(code).toMatch(/^\d{6}$/);
    expect(env.sentMessages[0]!.templateKey).toBe('booking.otp');

    // Code is never persisted in plaintext
    expect(env.challenges[0]!.codeHash).not.toContain(code);
    expect(env.challenges[0]!.codeHash).toHaveLength(64);

    // Cross-tenant verification is rejected
    await expect(
      env.service.verifyChallenge('tenant-b', { challengeId: sent.challengeId, phone: '+5511999998888', code }),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    // Wrong code increments attempts
    await expect(
      env.service.verifyChallenge('tenant-a', { challengeId: sent.challengeId, phone: '+5511999998888', code: code === '000000' ? '111111' : '000000' }),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(env.challenges[0]!.attempts).toBe(1);

    // Valid code issues a single-use verification token
    const verified = await env.service.verifyChallenge('tenant-a', { challengeId: sent.challengeId, phone: '+5511999998888', code });
    expect(verified.verified).toBe(true);
    expect(verified.verificationToken.length).toBeGreaterThanOrEqual(32);

    // Replaying verify fails
    await expect(
      env.service.verifyChallenge('tenant-a', { challengeId: sent.challengeId, phone: '+5511999998888', code }),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    // Wrong tenant or wrong phone cannot consume token
    await expect(
      env.service.consumeVerificationToken(env.db, 'tenant-b', '+5511999998888', verified.verificationToken),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(
      env.service.consumeVerificationToken(env.db, 'tenant-a', '+5511988887777', verified.verificationToken),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    // Matching tenant + phone consumes token exactly once
    await expect(
      env.service.consumeVerificationToken(env.db, 'tenant-a', '+5511999998888', verified.verificationToken),
    ).resolves.toBeUndefined();
    await expect(
      env.service.consumeVerificationToken(env.db, 'tenant-a', '+5511999998888', verified.verificationToken),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('enforces resend cooldown, lockout after max wrong attempts, and expiry', async () => {
    const env = createFakeEnv();
    const first = await env.service.sendChallenge('tenant-a', { phone: '+5511999997777' });

    // Immediate resend is blocked by cooldown
    await expect(env.service.sendChallenge('tenant-a', { phone: '+5511999997777' })).rejects.toMatchObject({ code: 'CONFLICT' });

    // Lock out after 5 wrong attempts
    const rightCode = env.sentMessages[0]!.parameters[0]!;
    const wrongCode = rightCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) {
      await expect(
        env.service.verifyChallenge('tenant-a', { challengeId: first.challengeId, phone: '+5511999997777', code: wrongCode }),
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    }
    // Even the right code fails once locked out
    await expect(
      env.service.verifyChallenge('tenant-a', { challengeId: first.challengeId, phone: '+5511999997777', code: rightCode }),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    // After cooldown passes, resend succeeds and expires after 5 minutes
    env.advanceMs(OTP_RESEND_COOLDOWN_MS + 1000);
    const second = await env.service.sendChallenge('tenant-a', { phone: '+5511999997777' });
    const secondCode = env.sentMessages[1]!.parameters[0]!;
    env.advanceMs(OTP_CODE_TTL_MS + 1000);
    await expect(
      env.service.verifyChallenge('tenant-a', { challengeId: second.challengeId, phone: '+5511999997777', code: secondCode }),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    // Expired verification token cannot be consumed
    env.advanceMs(OTP_RESEND_COOLDOWN_MS + 1000);
    const third = await env.service.sendChallenge('tenant-a', { phone: '+5511999997777' });
    const thirdCode = env.sentMessages[2]!.parameters[0]!;
    const verified = await env.service.verifyChallenge('tenant-a', { challengeId: third.challengeId, phone: '+5511999997777', code: thirdCode });
    env.advanceMs(OTP_TOKEN_TTL_MS + 1000);
    await expect(
      env.service.consumeVerificationToken(env.db, 'tenant-a', '+5511999997777', verified.verificationToken),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('cleans up undelivered challenge when provider rejects invalid WhatsApp recipient', async () => {
    const failingProvider: WhatsAppProvider = {
      send: vi.fn().mockRejectedValue(new WhatsAppSendError('rejected', 'INVALID_RECIPIENT')),
    };
    const env = createFakeEnv({ provider: failingProvider });

    await expect(
      env.service.sendChallenge('tenant-a', { phone: '+5511912345678' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(env.challenges).toHaveLength(0);
  });
});
