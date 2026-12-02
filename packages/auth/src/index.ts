import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import type { PrismaClient } from '@platform/database';
import type { PlatformConfig } from '@platform/config';
import type { NotificationProvider } from '@platform/notifications';

export function createAuth(db: PrismaClient, config: PlatformConfig, email: NotificationProvider) {
  const requireSecure = config.NODE_ENV === 'production' && config.BETTER_AUTH_URL.startsWith('https://');
  const replyTo = config.SMTP_REPLY_TO || config.SUPPORT_EMAIL;
  return betterAuth({
    appName: config.PLATFORM_NAME,
    baseURL: config.BETTER_AUTH_URL,
    secret: config.BETTER_AUTH_SECRET,
    database: prismaAdapter(db, { provider: 'postgresql' }),
    trustedOrigins: config.TRUSTED_ORIGINS,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        try {
          await email.send({
            to: user.email,
            subject: `Redefinir senha · ${config.PLATFORM_NAME}`,
            text: `Use este link para redefinir sua senha no ${config.PLATFORM_NAME}:\n${url}\n\nSe não foi você, ignore esta mensagem.`,
            actionUrl: url,
            actionLabel: 'Redefinir senha',
            ...(replyTo ? { replyTo } : {}),
          });
        } catch {
          console.error(JSON.stringify({ event: 'auth.reset_email_enqueue_failed' }));
        }
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user, url }) => {
        try {
          await email.send({
            to: user.email,
            subject: `Confirme seu e-mail · ${config.PLATFORM_NAME}`,
            text: `Confirme seu endereço de e-mail para acessar o ${config.PLATFORM_NAME}:\n${url}\n\nSe não foi você, ignore esta mensagem.`,
            actionUrl: url,
            actionLabel: 'Confirmar e-mail',
            ...(replyTo ? { replyTo } : {}),
          });
        } catch {
          console.error(JSON.stringify({ event: 'auth.verification_email_enqueue_failed' }));
        }
      },
    },
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24, cookieCache: { enabled: false } },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 30,
      storage: 'database',
      customRules: {
        '/sign-up/email': { window: 300, max: 5 },
        '/request-password-reset': { window: 300, max: 5 },
        '/reset-password': { window: 300, max: 5 },
        '/send-verification-email': { window: 300, max: 5 },
        '/sign-in/email': { window: 300, max: 10 },
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ['x-platform-client-ip'] },
      useSecureCookies: requireSecure,
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure: requireSecure, path: '/' },
    },
  });
}
export type PlatformAuth = ReturnType<typeof createAuth>;
