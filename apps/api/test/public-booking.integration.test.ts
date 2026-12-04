import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createAuth } from '@platform/auth';
import { loadConfig } from '@platform/config';
import { createDatabase } from '@platform/database';
import { createApplication } from '../src/app';
import { FoundationServices } from '../src/services';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { emailJobSchema, type EmailMessage, type NotificationProvider, type WhatsAppConfirmation } from '@platform/notifications';

class CapturedEmail implements NotificationProvider {
  readonly messages: EmailMessage[] = [];
  async send(message: EmailMessage) { this.messages.push(emailJobSchema.parse(message)); }
}

const databaseUrl = process.env.DATABASE_TEST_URL;
if (!databaseUrl) throw new Error('DATABASE_TEST_URL is required for the API integration suite.');
const target = new URL(databaseUrl);
if (!['postgresql:', 'postgres:'].includes(target.protocol) || !decodeURIComponent(target.pathname.slice(1)).endsWith('_test')) {
  throw new Error('Integration tests require a dedicated PostgreSQL database whose name ends in _test.');
}

const prefix = `public-booking-it-${randomBytes(8).toString('hex')}`;
const db = createDatabase(databaseUrl);
const origin = 'http://localhost';
const config = loadConfig({
  NODE_ENV: 'test', PLATFORM_NAME: 'Integration test', PLATFORM_DOMAIN: 'localhost',
  DATABASE_URL: databaseUrl, BETTER_AUTH_SECRET: randomBytes(48).toString('hex'),
  BETTER_AUTH_URL: 'http://localhost:4000', TRUSTED_ORIGINS: origin,
  REDIS_URL: 'redis://localhost:6379', SMTP_HOST: 'localhost', SMTP_PORT: '1025',
  SMTP_FROM: 'Integration <noreply@example.test>', TRUST_PROXY_CIDRS: '127.0.0.1/32',
});

describe('Public Booking API', () => {
  let app: NestFastifyApplication;
  let tenantId: string;
  let locationId: string;
  let professionalId: string;
  let serviceId: string;
  let hostname: string;
  let services: FoundationServices;

  beforeAll(async () => {
    const email = new CapturedEmail();
    const auth = createAuth(db, config, email);
    services = new FoundationServices(db, auth, config);
    app = await createApplication(config, services);
    
    tenantId = `${prefix}-tenant`;
    hostname = `test-${prefix}.localhost`;

    const planId = `${prefix}-plan`;
    await db.plan.create({ data: { id: planId, key: `${prefix}-start`, name: 'start', active: true } });
    
    const ownerRole = `${prefix}-owner`;
    await db.role.create({ data: { id: ownerRole, key: `${prefix}-OWNER`, name: 'OWNER' } });
    const permission1 = await db.permission.upsert({ where: { key: 'appointments.manage_all' }, create: { id: `${prefix}-perm1`, key: 'appointments.manage_all', description: 'desc' }, update: {} });
    const permission2 = await db.permission.upsert({ where: { key: 'appointments.read' }, create: { id: `${prefix}-perm2`, key: 'appointments.read', description: 'desc' }, update: {} });
    const permission3 = await db.permission.upsert({ where: { key: 'appointments.create' }, create: { id: `${prefix}-perm3`, key: 'appointments.create', description: 'desc' }, update: {} });
    await db.rolePermission.createMany({ data: [{ roleId: ownerRole, permissionId: permission1.id }, { roleId: ownerRole, permissionId: permission2.id }, { roleId: ownerRole, permissionId: permission3.id }] });
    
    await db.tenant.create({ data: { id: tenantId, slug: `test-${prefix}`, name: 'Test Tenant', status: 'ACTIVE', planId } });
    
    const feat1 = await db.feature.upsert({ where: { key: 'booking' }, create: { id: `${prefix}-feat1`, key: 'booking', name: 'booking' }, update: {} });
    const feat2 = await db.feature.upsert({ where: { key: 'multi_location' }, create: { id: `${prefix}-feat2`, key: 'multi_location', name: 'multi_location' }, update: {} });
    const feat3 = await db.feature.upsert({ where: { key: 'website' }, create: { id: `${prefix}-feat3`, key: 'website', name: 'website' }, update: {} });
    const feat4 = await db.feature.upsert({ where: { key: 'customers' }, create: { id: `${prefix}-feat4`, key: 'customers', name: 'customers' }, update: {} });
    await db.planFeature.createMany({ data: [{ planId, featureId: feat1.id, enabled: true }, { planId, featureId: feat2.id, enabled: true }, { planId, featureId: feat3.id, enabled: true }, { planId, featureId: feat4.id, enabled: true }] });

    
    // Create custom domain for the tenant to match the hostname
    await db.domain.create({ data: { tenantId, hostname, status: 'ACTIVE', isPrimary: true } });

    locationId = `${prefix}-loc`;
    await db.location.create({ data: { tenantId, id: locationId, name: 'Main', active: true, timezone: 'UTC', slug: 'main' } });

    professionalId = `${prefix}-prof`;
    await db.professional.create({ data: { tenantId, locationId, id: professionalId, name: 'John', active: true } });

    serviceId = `${prefix}-svc`;
    await db.service.create({ data: { tenantId, locationId, id: serviceId, name: 'Haircut', durationMinutes: 30, priceCents: 5000, active: true } });

    await db.professionalService.create({ data: { tenantId, locationId, professionalId, serviceId } });

    // Ensure site config exists for website feature to work
    const theme = await db.theme.create({ data: { key: `theme_${prefix}`, name: 'Test Theme', ownerTenantId: tenantId, active: true, kind: 'BESPOKE' } });
    const themeVersion = await db.themeVersion.create({ data: { themeId: theme.id, tenantId, version: 1, status: 'PUBLISHED', config: { tokens: {} } } });
    await db.siteConfiguration.create({ data: { tenantId, title: 'Test Site', description: 'Test', published: true, themeId: theme.id, publishedThemeVersionId: themeVersion.id } });
    
    // Set schedule
    await db.businessHour.create({ data: { tenantId, locationId, weekday: 1, startMinute: 600, endMinute: 1200 } });
    await db.professionalSchedule.create({ data: { tenantId, locationId, professionalId, weekday: 1, startMinute: 600, endMinute: 1200 } });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    await db.auditLog.deleteMany({ where: { tenantId } });
    await db.whatsAppOtpChallenge.deleteMany({ where: { tenantId } });
    await db.notification.deleteMany({ where: { tenantId } });
    await db.appointmentEvent.deleteMany({ where: { tenantId } });
    await db.appointmentService.deleteMany({ where: { tenantId } });
    await db.appointment.deleteMany({ where: { tenantId } });
    await db.customer.deleteMany({ where: { tenantId } });
    await db.businessHour.deleteMany({ where: { tenantId } });
    await db.professionalSchedule.deleteMany({ where: { tenantId } });
    await db.professionalService.deleteMany({ where: { tenantId } });
    await db.professional.deleteMany({ where: { tenantId } });
    await db.service.deleteMany({ where: { tenantId } });
    await db.location.deleteMany({ where: { tenantId } });
    await db.siteConfiguration.deleteMany({ where: { tenantId } });
    await db.themeVersion.deleteMany({ where: { tenantId } });
    await db.theme.deleteMany({ where: { ownerTenantId: tenantId } });
    await db.tenant.deleteMany({ where: { id: tenantId } });
    await db.role.deleteMany({ where: { id: `${prefix}-owner` } });
    await db.plan.deleteMany({ where: { id: `${prefix}-plan` } });
    await db.verification.deleteMany({ where: { identifier: { startsWith: `token:${tenantId}:` } } });
    await db.$disconnect();
  });

  test('returns only active public booking choices and enforces publication and entitlement', async () => {
    const url = `/v1/public/booking/options?hostname=${hostname}`;
    const response = await app.inject({ method: 'GET', url });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ locations: [{ id: locationId, name: 'Main', timezone: 'UTC' }], services: [{ id: serviceId, locationId, name: 'Haircut', priceCents: 5000, durationMinutes: 30 }], professionals: [{ id: professionalId, locationId, name: 'John', serviceIds: [serviceId] }], whatsappOtpRequired: false });
    expect((await app.inject({ method: 'GET', url: `${url}&tenantId=foreign` })).statusCode).toBe(400);
    await db.service.update({ where: { id: serviceId }, data: { active: false } });
    expect((await app.inject({ method: 'GET', url })).json()).toMatchObject({ services: [], professionals: [{ serviceIds: [] }] });
    await db.service.update({ where: { id: serviceId }, data: { active: true } });
    await db.siteConfiguration.updateMany({ where: { tenantId }, data: { published: false } });
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
    await db.siteConfiguration.updateMany({ where: { tenantId }, data: { published: true } });
    await db.planFeature.updateMany({ where: { planId: `${prefix}-plan`, feature: { key: 'booking' } }, data: { enabled: false } });
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(403);
    await db.planFeature.updateMany({ where: { planId: `${prefix}-plan`, feature: { key: 'booking' } }, data: { enabled: true } });
  });

  test('fetch availability anonymously using hostname', async () => {
    const nextMonday = new Date();
    nextMonday.setUTCDate(nextMonday.getUTCDate() + ((1 + 7 - nextMonday.getUTCDay()) % 7 || 7));
    const date = nextMonday.toISOString().split('T')[0];

    const response = await app.inject({
      method: 'GET',
      url: `/v1/public/booking/availability?hostname=${hostname}&locationId=${locationId}&professionalId=${professionalId}&serviceIds=${serviceId}&date=${date}`,
      headers: { Origin: 'http://localhost' },
    });
    
    if (response.statusCode !== 200) {
      console.log('GET /availability failed:', response.json());
    }
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.slots).toBeDefined();
    expect(Array.isArray(body.slots)).toBe(true);
  });

  test('removed phone verification endpoints are unavailable', async () => {
    for (const path of ['verification-send', 'verification-check']) {
      const response = await app.inject({ method: 'POST', url: `/v1/public/booking/${path}`, payload: { hostname, phone: '+5511999999988' } });
      expect(response.statusCode).toBe(404);
    }
  });

  test('create public appointment anonymously', async () => {
    const nextMonday = new Date();
    nextMonday.setUTCDate(nextMonday.getUTCDate() + ((1 + 7 - nextMonday.getUTCDay()) % 7 || 7));
    nextMonday.setUTCHours(10, 0, 0, 0);

    const idempotencyKey = randomUUID();
    const customerPhone = '+5511999999999';

    const response = await app.inject({
      method: 'POST',
      url: '/v1/public/booking/appointments',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
      payload: {
        hostname,
        locationId,
        professionalId,
        serviceIds: [serviceId],
        startsAt: nextMonday.toISOString(),
        idempotencyKey,
        customer: {
          name: 'Public Customer',
          phone: customerPhone,
          email: 'public@example.com',
          notes: 'First time',
        },
      },
    });

    if (response.statusCode !== 201) {
      console.log('POST /appointments failed:', response.json());
    }
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.status).toBe('CONFIRMED');
    expect(Object.keys(body).sort()).toEqual(['endsAt', 'id', 'startsAt', 'status', 'totalCents']);

    // Verify customer was created
    const customer = await db.customer.findFirst({ where: { tenantId, phone: customerPhone } });
    expect(customer).not.toBeNull();
    expect(customer?.name).toBe('Public Customer');
  });

  test('does not expose private appointment snapshots through public availability', async () => {
    const date = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const response = await app.inject({ method: 'GET', url: `/v1/public/booking/availability?hostname=${hostname}&locationId=${locationId}&professionalId=${professionalId}&serviceIds=${serviceId}&date=${date}&appointmentId=private-booking` });
    expect(response.statusCode).toBe(400);
  });

  test('preserves existing customer data and returns only the public receipt', async () => {
    const customer = await db.customer.create({ data: { tenantId, name: 'Private original', phone: '+5511888888888', email: 'private@example.test', notes: 'Private staff note', whatsappOptInAt: new Date() } });
    const nextMonday = new Date();
    nextMonday.setUTCDate(nextMonday.getUTCDate() + ((1 + 7 - nextMonday.getUTCDay()) % 7 || 7)); nextMonday.setUTCHours(11, 0, 0, 0);
    const payload = { hostname, locationId, professionalId, serviceIds: [serviceId], startsAt: nextMonday.toISOString(), idempotencyKey: randomUUID(), customer: { name: 'Unverified replacement', phone: customer.phone, email: null, notes: null } };
    const response = await app.inject({ method: 'POST', url: '/v1/public/booking/appointments', payload });
    expect((await app.inject({ method: 'POST', url: '/v1/public/booking/appointments', payload: { ...payload, verificationToken: 'unused' } })).statusCode).toBe(400);
    expect(response.statusCode, response.body).toBe(201);
    const saved = await db.customer.findFirstOrThrow({ where: { tenantId, id: customer.id } });
    expect(saved).toMatchObject({ name: customer.name, email: customer.email, notes: customer.notes, version: customer.version });
    expect(response.body).not.toContain('Private');
    expect(await db.notification.count({ where: { tenantId, appointmentId: response.json().id } })).toBe(0);
    expect((await app.inject({ method: 'POST', url: '/v1/public/booking/appointments', payload: { ...payload, customer: { ...payload.customer, name: 'Changed' } } })).statusCode).toBe(409);
  });
});

// Each request uses its own client IP so the strict per-IP public booking limiter (6/min) never couples unrelated assertions.
let clientIpCounter = 0;
function nextClientIp() {
  const n = clientIpCounter++;
  return `127.${201 + (Math.floor(n / 250) % 40)}.${Math.floor(n / 62_500) % 250}.${(n % 250) + 1}`;
}

describe('Public Booking WhatsApp OTP (PostgreSQL)', () => {
  const otpPrefix = `public-otp-it-${randomBytes(8).toString('hex')}`;
  const sentOtpMessages: WhatsAppConfirmation[] = [];
  let otpApp: NestFastifyApplication;
  let tenantAId: string;
  let tenantBId: string;
  let hostnameA: string;
  let hostnameB: string;
  let locationAId: string;
  let professionalAId: string;
  let serviceAId: string;
  let planId: string;

  beforeAll(async () => {
    const email = new CapturedEmail();
    const auth = createAuth(db, config, email);
    const otpServices = new FoundationServices(db, auth, config, {
      whatsappOtp: {
        providerFactory: () => ({
          async send(msg) {
            sentOtpMessages.push(msg);
            return { messageId: `wamid.otp.${sentOtpMessages.length}` };
          },
        }),
      },
    });
    otpApp = await createApplication(config, otpServices);

    planId = `${otpPrefix}-plan`;
    await db.plan.create({ data: { id: planId, key: `${otpPrefix}-pro`, name: 'Pro OTP', active: true } });

    const featKeys = ['booking', 'website', 'customers', 'whatsapp_automation'] as const;
    for (const key of featKeys) {
      const feature = await db.feature.upsert({ where: { key }, create: { id: `${otpPrefix}-${key}`, key, name: key }, update: {} });
      await db.planFeature.create({ data: { planId, featureId: feature.id, enabled: true } });
    }

    tenantAId = `${otpPrefix}-a`;
    tenantBId = `${otpPrefix}-b`;
    hostnameA = `otp-a-${otpPrefix}.localhost`;
    hostnameB = `otp-b-${otpPrefix}.localhost`;

    for (const [tid, host] of [[tenantAId, hostnameA], [tenantBId, hostnameB]] as const) {
      await db.tenant.create({ data: { id: tid, slug: host.replace('.localhost', ''), name: `Barbearia ${tid}`, status: 'ACTIVE', planId } });
      await db.domain.create({ data: { tenantId: tid, hostname: host, status: 'ACTIVE', isPrimary: true } });
      const theme = await db.theme.create({ data: { key: `theme_${tid}`, name: 'OTP Theme', ownerTenantId: tid, active: true, kind: 'BESPOKE' } });
      const version = await db.themeVersion.create({ data: { themeId: theme.id, tenantId: tid, version: 1, status: 'PUBLISHED', config: { tokens: {} } } });
      await db.siteConfiguration.create({ data: { tenantId: tid, title: 'OTP Site', description: 'OTP', published: true, themeId: theme.id, publishedThemeVersionId: version.id } });
    }

    locationAId = `${otpPrefix}-loc-a`;
    professionalAId = `${otpPrefix}-pro-a`;
    serviceAId = `${otpPrefix}-svc-a`;
    await db.location.create({ data: { tenantId: tenantAId, id: locationAId, name: 'Unidade OTP', active: true, timezone: 'UTC', slug: 'otp' } });
    await db.professional.create({ data: { tenantId: tenantAId, locationId: locationAId, id: professionalAId, name: 'Barbeiro OTP', active: true } });
    await db.service.create({ data: { tenantId: tenantAId, locationId: locationAId, id: serviceAId, name: 'Corte OTP', durationMinutes: 30, priceCents: 6000, active: true } });
    await db.professionalService.create({ data: { tenantId: tenantAId, locationId: locationAId, professionalId: professionalAId, serviceId: serviceAId } });
    await db.businessHour.create({ data: { tenantId: tenantAId, locationId: locationAId, weekday: 2, startMinute: 600, endMinute: 1200 } });
    await db.professionalSchedule.create({ data: { tenantId: tenantAId, locationId: locationAId, professionalId: professionalAId, weekday: 2, startMinute: 600, endMinute: 1200 } });
  });

  afterAll(async () => {
    if (otpApp) await otpApp.close();
    for (const tid of [tenantAId, tenantBId]) {
      await db.auditLog.deleteMany({ where: { tenantId: tid } });
      await db.whatsAppOtpChallenge.deleteMany({ where: { tenantId: tid } });
      await db.notification.deleteMany({ where: { tenantId: tid } });
      await db.appointmentEvent.deleteMany({ where: { tenantId: tid } });
      await db.appointmentService.deleteMany({ where: { tenantId: tid } });
      await db.appointment.deleteMany({ where: { tenantId: tid } });
      await db.customer.deleteMany({ where: { tenantId: tid } });
      await db.businessHour.deleteMany({ where: { tenantId: tid } });
      await db.professionalSchedule.deleteMany({ where: { tenantId: tid } });
      await db.professionalService.deleteMany({ where: { tenantId: tid } });
      await db.professional.deleteMany({ where: { tenantId: tid } });
      await db.service.deleteMany({ where: { tenantId: tid } });
      await db.location.deleteMany({ where: { tenantId: tid } });
      await db.siteConfiguration.deleteMany({ where: { tenantId: tid } });
      await db.themeVersion.deleteMany({ where: { tenantId: tid } });
      await db.theme.deleteMany({ where: { ownerTenantId: tid } });
      await db.tenant.deleteMany({ where: { id: tid } });
    }
    await db.planFeature.deleteMany({ where: { planId } });
    await db.plan.deleteMany({ where: { id: planId } });
  });

  test('enforces WhatsApp OTP end-to-end, isolates tenants, preserves token on 409 rollback, and auto-opts-in verified customers', async () => {
    const nextTuesday = new Date();
    nextTuesday.setUTCDate(nextTuesday.getUTCDate() + ((2 + 7 - nextTuesday.getUTCDay()) % 7 || 7));
    nextTuesday.setUTCHours(14, 0, 0, 0);
    const conflictingSlot = new Date(nextTuesday.getTime());
    const availableSlot = new Date(nextTuesday.getTime() + 60 * 60_000);

    // 1. Options advertises whatsappOtpRequired: true
    const optionsRes = await otpApp.inject({ remoteAddress: nextClientIp(), method: 'GET', url: `/v1/public/booking/options?hostname=${hostnameA}` });
    expect(optionsRes.statusCode).toBe(200);
    expect(optionsRes.json().whatsappOtpRequired).toBe(true);

    const phone = '+5511977776666';
    const existingCustomer = await db.customer.create({
      data: {
        tenantId: tenantAId,
        name: 'Cliente Cadastrado Original',
        phone,
        email: 'original@example.test',
        notes: 'Nota privada da barbearia',
        whatsappOptInAt: null,
      },
    });

    // Occupy conflictingSlot beforehand so we can verify rollback keeps the OTP token valid
    await db.appointment.create({
      data: {
        tenantId: tenantAId,
        locationId: locationAId,
        professionalId: professionalAId,
        customerId: existingCustomer.id,
        status: 'CONFIRMED',
        startsAt: conflictingSlot,
        endsAt: new Date(conflictingSlot.getTime() + 30 * 60_000),
        totalCents: 6000,
      },
    });

    // 2. Booking without verificationToken is rejected with 401
    const unverifiedRes = await otpApp.inject({ remoteAddress: nextClientIp(),
      method: 'POST',
      url: '/v1/public/booking/appointments',
      headers: { 'content-type': 'application/json' },
      payload: {
        hostname: hostnameA,
        locationId: locationAId,
        professionalId: professionalAId,
        serviceIds: [serviceAId],
        startsAt: availableSlot.toISOString(),
        idempotencyKey: randomUUID(),
        customer: { name: 'Tentativa Sem OTP', phone, email: null, notes: null },
      },
    });
    expect(unverifiedRes.statusCode, unverifiedRes.body).toBe(401);

    // 3. Request OTP via WhatsApp
    const sendRes = await otpApp.inject({ remoteAddress: nextClientIp(),
      method: 'POST',
      url: '/v1/public/booking/otp/send',
      headers: { 'content-type': 'application/json' },
      payload: { hostname: hostnameA, phone },
    });
    expect(sendRes.statusCode, sendRes.body).toBe(200);
    const { challengeId, maskedPhone } = sendRes.json();
    expect(challengeId).toMatch(/^otp_/);
    expect(maskedPhone).toBe('(11) •••••-6666');
    expect(sentOtpMessages).toHaveLength(1);
    const code = sentOtpMessages[0]!.parameters[0]!;
    expect(code).toMatch(/^\d{6}$/);

    // Plaintext code is never stored in DB
    const stored = await db.whatsAppOtpChallenge.findUniqueOrThrow({ where: { id: challengeId } });
    expect(stored.codeHash).not.toContain(code);

    // 4. Cooldown blocks immediate resend
    const resendRes = await otpApp.inject({ remoteAddress: nextClientIp(),
      method: 'POST',
      url: '/v1/public/booking/otp/send',
      headers: { 'content-type': 'application/json' },
      payload: { hostname: hostnameA, phone },
    });
    expect(resendRes.statusCode).toBe(409);

    // 5. Cross-tenant verify fails (Tenant B cannot verify Tenant A's challenge)
    const crossTenantVerify = await otpApp.inject({ remoteAddress: nextClientIp(),
      method: 'POST',
      url: '/v1/public/booking/otp/verify',
      headers: { 'content-type': 'application/json' },
      payload: { hostname: hostnameB, challengeId, phone, code },
    });
    expect(crossTenantVerify.statusCode).toBe(401);

    // 6. Valid verify issues verificationToken
    const verifyRes = await otpApp.inject({ remoteAddress: nextClientIp(),
      method: 'POST',
      url: '/v1/public/booking/otp/verify',
      headers: { 'content-type': 'application/json' },
      payload: { hostname: hostnameA, challengeId, phone, code },
    });
    expect(verifyRes.statusCode, verifyRes.body).toBe(200);
    const { verificationToken } = verifyRes.json();
    expect(typeof verificationToken).toBe('string');

    // 7. Token bound to phone cannot book for another phone
    const wrongPhoneRes = await otpApp.inject({ remoteAddress: nextClientIp(),
      method: 'POST',
      url: '/v1/public/booking/appointments',
      headers: { 'content-type': 'application/json' },
      payload: {
        hostname: hostnameA,
        locationId: locationAId,
        professionalId: professionalAId,
        serviceIds: [serviceAId],
        startsAt: availableSlot.toISOString(),
        idempotencyKey: randomUUID(),
        verificationToken,
        customer: { name: 'Outro Telefone', phone: '+5511966665555', email: null, notes: null },
      },
    });
    expect(wrongPhoneRes.statusCode).toBe(401);

    // 8. Slot conflict (409) rolls back token consumption so the customer can choose another slot
    const conflictRes = await otpApp.inject({ remoteAddress: nextClientIp(),
      method: 'POST',
      url: '/v1/public/booking/appointments',
      headers: { 'content-type': 'application/json' },
      payload: {
        hostname: hostnameA,
        locationId: locationAId,
        professionalId: professionalAId,
        serviceIds: [serviceAId],
        startsAt: conflictingSlot.toISOString(),
        idempotencyKey: randomUUID(),
        verificationToken,
        customer: { name: 'Tentativa Conflito', phone, email: null, notes: null },
      },
    });
    expect(conflictRes.statusCode).toBe(409);
    expect((await db.whatsAppOtpChallenge.findUniqueOrThrow({ where: { id: challengeId } })).consumedAt).toBeNull();

    // 9. Valid slot commits booking, consumes token, records opt-in without overwriting profile, and queues WhatsApp notifications
    const bookingIdempotencyKey = randomUUID();
    const bookingPayload = {
      hostname: hostnameA,
      locationId: locationAId,
      professionalId: professionalAId,
      serviceIds: [serviceAId],
      startsAt: availableSlot.toISOString(),
      idempotencyKey: bookingIdempotencyKey,
      verificationToken,
      customer: { name: 'Nome Novo Digitado', phone, email: null, notes: null },
    };
    const bookRes = await otpApp.inject({ remoteAddress: nextClientIp(),
      method: 'POST',
      url: '/v1/public/booking/appointments',
      headers: { 'content-type': 'application/json' },
      payload: bookingPayload,
    });
    expect(bookRes.statusCode, bookRes.body).toBe(201);
    const appointmentId = bookRes.json().id;

    // Token is now consumed
    expect((await db.whatsAppOtpChallenge.findUniqueOrThrow({ where: { id: challengeId } })).consumedAt).not.toBeNull();

    // Existing customer profile fields stay intact while whatsappOptInAt is recorded
    const updatedCustomer = await db.customer.findUniqueOrThrow({ where: { id: existingCustomer.id } });
    expect(updatedCustomer.name).toBe('Cliente Cadastrado Original');
    expect(updatedCustomer.email).toBe('original@example.test');
    expect(updatedCustomer.notes).toBe('Nota privada da barbearia');
    expect(updatedCustomer.whatsappOptInAt).not.toBeNull();

    // Confirmation + 1h reminder were automatically enqueued
    const queued = await db.notification.findMany({
      where: { tenantId: tenantAId, appointmentId },
      orderBy: { scheduledAt: 'asc' },
    });
    expect(queued.map(item => item.templateKey)).toEqual(['booking.confirmation', 'booking.customer_reminder']);

    // 10. Idempotent retry with the same idempotencyKey succeeds even after token consumption
    const idempotentReplay = await otpApp.inject({ remoteAddress: nextClientIp(),
      method: 'POST',
      url: '/v1/public/booking/appointments',
      headers: { 'content-type': 'application/json' },
      payload: bookingPayload,
    });
    expect(idempotentReplay.statusCode).toBe(201);
    expect(idempotentReplay.json().id).toBe(appointmentId);

    // 11. Reusing consumed token for a new booking fails with 401
    const reuseRes = await otpApp.inject({ remoteAddress: nextClientIp(),
      method: 'POST',
      url: '/v1/public/booking/appointments',
      headers: { 'content-type': 'application/json' },
      payload: {
        ...bookingPayload,
        startsAt: new Date(availableSlot.getTime() + 60 * 60_000).toISOString(),
        idempotencyKey: randomUUID(),
      },
    });
    expect(reuseRes.statusCode).toBe(401);
  });
});

