import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  ConsoleWhatsAppProvider,
  ZernioWhatsAppProvider,
  createZernioProfile,
  defaultZernioTemplateDefinitions,
  disconnectZernioWhatsAppAccount,
  getZernioWhatsAppConnectUrl,
  inspectZernioWhatsAppTemplates,
  listZernioProfileWhatsAppAccounts,
  listZernioWhatsAppTemplates,
  normalizeWhatsAppPhoneToE164,
  parseZernioWebhookEvent,
  provisionZernioWhatsAppTemplates,
  resolveWhatsAppTemplateName,
  resolveZernioWebhookSecret,
  verifyZernioWebhookSignature,
  whatsappRuntime,
} from './whatsapp';

const account = {
  apiKey: 'sk_live_fictitious_zernio_key_12345',
  accountId: '66b2e19d8c3f5a7e9d0b1c2d',
  template: 'booking_confirmation',
  customerReminderTemplate: 'booking_customer_reminder',
  barberReminderTemplate: 'booking_barber_next_client',
  otpTemplate: 'booking_otp',
  language: 'pt_BR',
};
const secondaryAccount = {
  apiKey: 'sk_live_secondary_zernio_key_67890',
  accountId: '66c3d2ae7b4f6c8d0e1f2a3b',
  template: 'default_template',
  customerReminderTemplate: 'booking_customer_reminder',
  barberReminderTemplate: 'booking_barber_reminder',
  otpTemplate: 'booking_otp',
  language: 'pt_BR',
};
const runtime = {
  apiKey: null,
  baseUrl: 'https://zernio.com/api/v1',
  defaultTemplates: {
    template: 'booking_confirmation',
    customerReminderTemplate: 'booking_customer_reminder',
    barberReminderTemplate: 'booking_barber_reminder',
    otpTemplate: 'booking_otp',
    language: 'pt_BR',
  },
  defaultAccount: null,
  accounts: {
    tenantA: account,
    tenantB: secondaryAccount,
  },
};
const message = {
  tenantId: 'tenantA',
  to: '+5511999999999',
  parameters: ['Cliente fictício', 'Barbearia teste', '10/09/2026', '10:00 GMT-3'],
};

describe('Zernio WhatsApp adapter', () => {
  it('automatically uses the single global Zernio account for any tenant and forwards Idempotency-Key', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({
        success: true,
        data: { messageId: 'wamid.zernio_global_123', conversationId: 'conv_1', participantId: '5511999999999' },
      }, { status: 201 }),
    );
    const globalRuntime = whatsappRuntime({
      ZERNIO_API_KEY: account.apiKey,
      ZERNIO_ACCOUNT_ID: account.accountId,
    });
    const provider = new ZernioWhatsAppProvider(globalRuntime, request);

    expect(await provider.send({ ...message, tenantId: 'any-new-tenant-1', idempotencyKey: 'wa:t1:apt1:1:1700000000' })).toEqual({ messageId: 'wamid.zernio_global_123' });
    expect(await provider.send({ ...message, tenantId: 'any-new-tenant-2', templateKey: 'booking.customer_reminder' })).toEqual({ messageId: 'wamid.zernio_global_123' });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]?.[0]).toBe('https://zernio.com/api/v1/inbox/conversations');
    expect(request.mock.calls[0]?.[1]?.headers).toMatchObject({
      'idempotency-key': 'wa:t1:apt1:1:1700000000',
    });
    expect(JSON.parse(String(request.mock.calls[0]![1]!.body))).toEqual({
      accountId: '66b2e19d8c3f5a7e9d0b1c2d',
      participantId: '5511999999999',
      templateName: 'booking_confirmation',
      templateLanguage: 'pt_BR',
      templateParams: message.parameters,
    });
  });

  it('uses tenant-connected Zernio accountId from database with platform ZERNIO_API_KEY', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({ success: true, data: { messageId: 'wamid.tenant_own_wa' } }, { status: 201 }),
    );
    const apiKeyOnlyRuntime = whatsappRuntime({
      ZERNIO_API_KEY: account.apiKey,
    });
    const provider = new ZernioWhatsAppProvider(apiKeyOnlyRuntime, request);

    expect(
      await provider.send({
        ...message,
        tenantId: 'tenant-with-own-whatsapp',
        accountId: '66f9a8b7c6d5e4f3a2b1c0d9',
      }),
    ).toEqual({ messageId: 'wamid.tenant_own_wa' });
    expect(JSON.parse(String(request.mock.calls[0]![1]!.body))).toMatchObject({
      accountId: '66f9a8b7c6d5e4f3a2b1c0d9',
      participantId: '5511999999999',
      templateName: 'booking_confirmation',
    });
  });

  it('selects tenant override when present and sends confirmation, customer reminder, and barber reminder via Zernio API', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({ success: true, data: { messageId: 'wamid.zernio_fake' } }, { status: 201 }),
    );
    const provider = new ZernioWhatsAppProvider(runtime, request);

    expect(await provider.send(message)).toEqual({ messageId: 'wamid.zernio_fake' });
    expect(request.mock.calls[0]?.[0]).toBe('https://zernio.com/api/v1/inbox/conversations');
    const options = request.mock.calls[0]![1]!;
    expect(options.redirect).toBe('error');
    expect(JSON.parse(String(options.body))).toEqual({
      accountId: '66b2e19d8c3f5a7e9d0b1c2d',
      participantId: '5511999999999',
      templateName: 'booking_confirmation',
      templateLanguage: 'pt_BR',
      templateParams: message.parameters,
    });

    await provider.send({ ...message, templateKey: 'booking.customer_reminder' });
    expect(JSON.parse(String(request.mock.calls[1]![1]!.body))).toMatchObject({
      templateName: 'booking_customer_reminder',
    });

    await provider.send({
      tenantId: 'tenantA',
      to: '+5511988888888',
      templateKey: 'booking.barber_reminder',
      parameters: ['Barbeiro Alex', 'Cliente fictício', 'Corte + Barba', '10:00 GMT-3'],
    });
    expect(JSON.parse(String(request.mock.calls[2]![1]!.body))).toEqual({
      accountId: '66b2e19d8c3f5a7e9d0b1c2d',
      participantId: '5511988888888',
      templateName: 'booking_barber_next_client',
      templateLanguage: 'pt_BR',
      templateParams: ['Barbeiro Alex', 'Cliente fictício', 'Corte + Barba', '10:00 GMT-3'],
    });

    await provider.send({ ...message, tenantId: 'tenantB', templateKey: 'booking.customer_reminder' });
    expect(JSON.parse(String(request.mock.calls[3]![1]!.body))).toMatchObject({
      accountId: '66c3d2ae7b4f6c8d0e1f2a3b',
      templateName: 'booking_customer_reminder',
    });
  });

  it('provisions Zernio profile, connect URL, accounts list (including phoneNumber/isActive), and smart templates', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ profile: { _id: 'prof_123456' } }, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ authUrl: 'https://www.facebook.com/v18.0/dialog/oauth?state=123' }))
      .mockResolvedValueOnce(Response.json({
        accounts: [
          { _id: 'acc_inactive', phoneNumber: '+5511966665555', displayName: 'Antiga', isActive: false },
          { _id: 'acc_999888', phoneNumber: '5511977776666', displayName: 'Barbearia Imperial', isActive: true, status: 'connected' },
        ],
      }))
      // First call inside provisionZernioWhatsAppTemplates lists existing templates
      .mockResolvedValueOnce(Response.json({
        success: true,
        templates: [
          { name: 'booking_confirmation', status: 'APPROVED', language: 'pt_BR', category: 'UTILITY' },
        ],
      }))
      // Next calls only POST the 2 missing templates
      .mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { name: string };
        return Response.json({
          success: true,
          template: { id: 'tpl_1', name: body.name, status: 'PENDING', category: 'UTILITY', language: 'pt_BR' },
        });
      });

    const profile = await createZernioProfile(account.apiKey, { id: 'tenant_1', name: 'Barbearia Imperial', slug: 'imperial' }, request);
    expect(profile).toEqual({ profileId: 'prof_123456' });

    const connect = await getZernioWhatsAppConnectUrl(
      account.apiKey,
      { profileId: 'prof_123456', redirectUrl: 'http://localhost:3001/tenants/imperial/whatsapp', mode: 'coexistence' },
      request,
    );
    expect(connect.authUrl).toContain('facebook.com');

    const accounts = await listZernioProfileWhatsAppAccounts(account.apiKey, 'prof_123456', request);
    expect(accounts).toEqual([
      { accountId: 'acc_inactive', phone: '+5511966665555', name: 'Antiga', status: 'disconnected', isActive: false },
      { accountId: 'acc_999888', phone: '+5511977776666', name: 'Barbearia Imperial', status: 'connected', isActive: true },
    ]);

    const created = await provisionZernioWhatsAppTemplates(account, request);
    expect(created).toEqual([
      { name: 'booking_confirmation', status: 'APPROVED' },
      { name: 'booking_customer_reminder', status: 'PENDING' },
      { name: 'booking_barber_next_client', status: 'PENDING' },
      { name: 'booking_otp', status: 'PENDING' },
    ]);
    // 1 profile + 1 connect + 1 accounts + 1 GET templates + 3 POST missing templates = 7 calls
    expect(request).toHaveBeenCalledTimes(7);
    const otpPostBody = JSON.parse(String(request.mock.calls[6]?.[1]?.body)) as {
      name: string;
      category: string;
      message_send_ttl_seconds?: number;
      components: Record<string, unknown>[];
    };
    expect(otpPostBody).toEqual({
      accountId: account.accountId,
      name: 'booking_otp',
      category: 'AUTHENTICATION',
      language: 'pt_BR',
      message_send_ttl_seconds: 300,
      components: [
        { type: 'body', add_security_recommendation: true },
        { type: 'footer', code_expiration_minutes: 5 },
        { type: 'buttons', buttons: [{ type: 'otp', otp_type: 'copy_code' }] },
      ],
    });
  });

  it('lists and inspects required template statuses including MISSING', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({
        success: true,
        templates: [
          { name: 'booking_confirmation', status: 'approved', language: 'pt_BR', category: 'UTILITY' },
          { name: 'booking_customer_reminder', status: 'PENDING', language: 'pt_BR', category: 'UTILITY' },
        ],
      }),
    );

    const raw = await listZernioWhatsAppTemplates(account, request);
    expect(raw).toHaveLength(2);

    const inspected = await inspectZernioWhatsAppTemplates(account, request);
    expect(inspected).toEqual([
      { key: 'booking.confirmation', name: 'booking_confirmation', language: 'pt_BR', status: 'APPROVED', category: 'UTILITY' },
      { key: 'booking.customer_reminder', name: 'booking_customer_reminder', language: 'pt_BR', status: 'PENDING', category: 'UTILITY' },
      { key: 'booking.barber_reminder', name: 'booking_barber_next_client', language: 'pt_BR', status: 'MISSING' },
      { key: 'booking.otp', name: 'booking_otp', language: 'pt_BR', status: 'MISSING' },
    ]);
  });

  it('sends booking.otp with 1 code parameter and rejects invalid OTP payloads', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({ success: true, data: { messageId: 'wamid.otp_123' } }, { status: 201 }),
    );
    const provider = new ZernioWhatsAppProvider(runtime, request);

    expect(
      await provider.send({
        tenantId: 'tenantA',
        to: '+5511999999999',
        templateKey: 'booking.otp',
        parameters: ['482910'],
        idempotencyKey: 'wa:otp:tenantA:otp_1',
      }),
    ).toEqual({ messageId: 'wamid.otp_123' });

    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
      accountId: '66b2e19d8c3f5a7e9d0b1c2d',
      participantId: '5511999999999',
      templateName: 'booking_otp',
      templateLanguage: 'pt_BR',
      templateParams: ['482910'],
    });

    await expect(
      provider.send({
        tenantId: 'tenantA',
        to: '+5511999999999',
        templateKey: 'booking.otp',
        parameters: ['482910', 'extra'],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_MESSAGE' });

    await expect(
      provider.send({
        tenantId: 'tenantA',
        to: '+5511999999999',
        templateKey: 'booking.otp',
        parameters: ['invalid code with spaces!'],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_MESSAGE' });
  });

  it('retries booking.otp with button slot parameter when Zernio reports INVALID_TEMPLATE_PARAMS pre-send', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { code: 'INVALID_TEMPLATE_PARAMS', error: 'Expected 2 slots (1 body + 1 url button)' },
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({ success: true, data: { messageId: 'wamid.otp_retry_ok' } }, { status: 201 }),
      );
    const provider = new ZernioWhatsAppProvider(runtime, request);

    expect(
      await provider.send({
        tenantId: 'tenantA',
        to: '+5511999999999',
        templateKey: 'booking.otp',
        parameters: ['482910'],
      }),
    ).toEqual({ messageId: 'wamid.otp_retry_ok' });

    expect(request).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toMatchObject({
      templateName: 'booking_otp',
      templateParams: ['482910', '482910'],
    });
  });

  it('disconnects Zernio account remotely and treats 404 as already disconnected', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response('not found', { status: 404 }))
      .mockResolvedValueOnce(new Response('err', { status: 500 }));

    expect(await disconnectZernioWhatsAppAccount(account.apiKey, 'acc_999888', request)).toEqual({ disconnected: true });
    expect(request.mock.calls[0]?.[0]).toBe('https://zernio.com/api/v1/accounts/acc_999888');
    expect(request.mock.calls[0]?.[1]?.method).toBe('DELETE');
    expect(await disconnectZernioWhatsAppAccount(account.apiKey, 'acc_gone', request)).toEqual({ disconnected: true });
    await expect(disconnectZernioWhatsAppAccount(account.apiKey, 'acc_err', request)).rejects.toMatchObject({ code: 'ACCOUNT_DISCONNECT_FAILED_500' });
    await expect(disconnectZernioWhatsAppAccount(account.apiKey, '../bad', request)).rejects.toMatchObject({ code: 'INVALID_ACCOUNT_ID' });
  });

  it('verifies HMAC-SHA256 webhook signatures and parses Zernio lifecycle events', () => {
    const secret = 'zernio_webhook_secret_at_least_16_chars';
    const rawBody = JSON.stringify({
      id: 'evt_123',
      event: 'account.disconnected',
      data: { accountId: 'acc_999888', status: 'disconnected' },
    });
    const hexSig = createHmac('sha256', secret).update(rawBody).digest('hex');

    expect(verifyZernioWebhookSignature(rawBody, hexSig, secret)).toBe(true);
    expect(verifyZernioWebhookSignature(rawBody, `sha256=${hexSig}`, secret)).toBe(true);
    expect(verifyZernioWebhookSignature(`${rawBody} `, hexSig, secret)).toBe(false);
    expect(verifyZernioWebhookSignature(rawBody, '0'.repeat(64), secret)).toBe(false);
    expect(verifyZernioWebhookSignature(rawBody, undefined, secret)).toBe(false);
    expect(verifyZernioWebhookSignature(rawBody, hexSig, 'short')).toBe(false);

    expect(parseZernioWebhookEvent(JSON.parse(rawBody))).toEqual({
      eventId: 'evt_123',
      eventType: 'account.disconnected',
      accountId: 'acc_999888',
      profileId: null,
      status: 'disconnected',
      messageId: null,
      templateName: null,
    });
    expect(parseZernioWebhookEvent({})).toBeNull();
    expect(resolveZernioWebhookSecret({})).toBeNull();
    expect(resolveZernioWebhookSecret({ ZERNIO_WEBHOOK_SECRET: secret })).toBe(secret);
    expect(() => resolveZernioWebhookSecret({ ZERNIO_WEBHOOK_SECRET: 'short' })).toThrow('at least 16');
  });

  it('resolves distinct default template names without corrupting barber reminders', () => {
    expect(resolveWhatsAppTemplateName(account, 'booking.confirmation')).toBe('booking_confirmation');
    expect(resolveWhatsAppTemplateName(account, 'booking.customer_reminder')).toBe('booking_customer_reminder');
    expect(resolveWhatsAppTemplateName(account, 'booking.barber_reminder')).toBe('booking_barber_next_client');
    expect(resolveWhatsAppTemplateName(secondaryAccount, 'booking.barber_reminder')).toBe('booking_barber_reminder');
  });

  it('never falls back to another tenant override when no global account is set', async () => {
    const request = vi.fn<typeof fetch>();
    await expect(new ZernioWhatsAppProvider(runtime, request).send({ ...message, tenantId: 'foreign' })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    [429, 'retryable', 'RATE_LIMITED', 'rate limit'],
    [400, 'rejected', 'PROVIDER_REJECTED_400', 'private provider error'],
    [400, 'rejected', 'TEMPLATE_NOT_APPROVED', JSON.stringify({ error: 'Template not approved by Meta' })],
    [400, 'rejected', 'INVALID_RECIPIENT', JSON.stringify({ message: 'Invalid phone number recipient' })],
    [401, 'rejected', 'PROVIDER_UNAUTHORIZED', 'unauthorized'],
    [403, 'rejected', 'PROVIDER_FORBIDDEN', 'forbidden'],
    [404, 'rejected', 'ACCOUNT_OR_TEMPLATE_NOT_FOUND', 'not found'],
    [409, 'unknown', 'RESPONSE_UNKNOWN', 'idempotency conflict in flight'],
    [500, 'unknown', 'RESPONSE_UNKNOWN', 'internal'],
    [408, 'unknown', 'RESPONSE_UNKNOWN', 'timeout'],
  ])('classifies HTTP %i as %s (%s) without returning raw provider details', async (status, kind, code, body) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status: Number(status) }));
    await expect(new ZernioWhatsAppProvider(runtime, request).send(message)).rejects.toMatchObject({ kind, code });
  });

  it('treats lost responses and invalid success payloads as ambiguous', async () => {
    for (const request of [
      vi.fn<typeof fetch>().mockRejectedValue(new Error('network')),
      vi.fn<typeof fetch>().mockResolvedValue(Response.json({})),
    ]) {
      await expect(new ZernioWhatsAppProvider(runtime, request).send(message)).rejects.toMatchObject({ kind: 'unknown' });
    }
  });

  it('does not send invalid numbers or arbitrary parameter counts', async () => {
    const request = vi.fn<typeof fetch>();
    await expect(new ZernioWhatsAppProvider(runtime, request).send({ ...message, to: '11999999999' })).rejects.toMatchObject({ code: 'INVALID_MESSAGE' });
    await expect(new ZernioWhatsAppProvider(runtime, request).send({ ...message, parameters: ['A', 'B'] })).rejects.toMatchObject({ code: 'INVALID_MESSAGE' });
    expect(request).not.toHaveBeenCalled();
    expect(normalizeWhatsAppPhoneToE164('(11) 99999-9999')).toBe('+5511999999999');
    expect(normalizeWhatsAppPhoneToE164('invalid')).toBeNull();
  });

  it('validates global Zernio settings and optional tenant overrides', () => {
    expect(whatsappRuntime({})).toMatchObject({ apiKey: null, defaultAccount: null, accounts: {} });
    expect(() => whatsappRuntime({ ZERNIO_API_KEY: 'short' })).toThrow('Invalid WhatsApp environment');
    expect(() => whatsappRuntime({ WHATSAPP_ACCOUNTS_JSON: '{"tenantA":{"apiKey":"short"}}' })).toThrow('Invalid WhatsApp environment');
    expect(whatsappRuntime({ WHATSAPP_ACCOUNTS_JSON: JSON.stringify(runtime.accounts) })).toEqual(runtime);
  });

  it('defines Meta-compliant templates that never start or end with variables', () => {
    const definitions = defaultZernioTemplateDefinitions(account);
    expect(definitions).toHaveLength(4);
    for (const def of definitions) {
      const trimmed = def.text.trim();
      expect(trimmed).not.toMatch(/^\{\{\d+\}\}/);
      expect(trimmed).not.toMatch(/\{\{\d+\}\}[.!?]?$/);
      expect(trimmed).not.toMatch(/\{\{\d+\}\}[\s(),-]*\{\{\d+\}\}/);
      const placeholders = trimmed.match(/\{\{\d+\}\}/g) ?? [];
      expect(def.example).toHaveLength(placeholders.length);
    }
  });

  it('redacts personal content in ConsoleWhatsAppProvider', async () => {
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const provider = new ConsoleWhatsAppProvider();
    const res = await provider.send({ ...message, templateKey: 'booking.barber_reminder' });
    expect(res).toEqual({ messageId: 'simulated-whatsapp' });
    expect(spy.mock.calls).toEqual([[JSON.stringify({ event: 'notification.whatsapp_simulated', delivered: false, templateKey: 'booking.barber_reminder' })]]);
    spy.mockRestore();
  });
});
