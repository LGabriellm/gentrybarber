import { z } from 'zod';
import {
  ZernioWhatsAppProvider,
  inspectZernioWhatsAppTemplates,
  listZernioProfileWhatsAppAccounts,
  normalizeWhatsAppPhoneToE164,
  provisionZernioWhatsAppTemplates,
  resolveZernioBaseUrl,
  whatsappRuntime,
} from '../packages/notifications/src/whatsapp';

function parsePhone(raw: string): string {
  const normalized = normalizeWhatsAppPhoneToE164(raw);
  if (!normalized) {
    throw new Error('Telefone inválido. Informe em formato E.164 (ex: +5511999999999) ou DDD + número BR.');
  }
  return normalized;
}

async function main() {
  const args = process.argv.slice(2);
  const baseUrl = resolveZernioBaseUrl(process.env);

  if (args.includes('--list-accounts')) {
    const keyArg = args.find(arg => arg !== '--list-accounts') ?? process.env.ZERNIO_API_KEY;
    const apiKey = z.string().min(16, 'Informe ZERNIO_API_KEY no .env ou como argumento').parse(keyArg);
    console.info(`Consultando contas de WhatsApp conectadas na Zernio (${baseUrl}/accounts?platform=whatsapp)...`);
    const accounts = await listZernioProfileWhatsAppAccounts(apiKey, null, fetch, baseUrl);
    if (!accounts.length) {
      console.info('Nenhuma conta de WhatsApp conectada encontrada nesta chave Zernio.');
      return;
    }
    for (const acc of accounts) {
      console.info(`  • ID: ${acc.accountId} | Nome: ${acc.name ?? '-'} | Número: ${acc.phone ?? '-'} | Status: ${acc.status} | Ativa: ${acc.isActive ? 'sim' : 'não'}`);
    }
    return;
  }

  if (args.includes('--check-templates')) {
    const positional = args.filter(arg => arg !== '--check-templates');
    const runtime = positional.length >= 2
      ? whatsappRuntime({ ...process.env, ZERNIO_API_KEY: positional[0], ZERNIO_ACCOUNT_ID: positional[1] })
      : whatsappRuntime(process.env);
    if (!runtime.defaultAccount) {
      throw new Error('Defina ZERNIO_API_KEY e ZERNIO_ACCOUNT_ID no .env ou passe: pnpm whatsapp:verify-zernio <API_KEY> <ACCOUNT_ID> --check-templates');
    }
    console.info(`Consultando status dos templates na Zernio para a conta ${runtime.defaultAccount.accountId}...`);
    const statuses = await inspectZernioWhatsAppTemplates(runtime.defaultAccount, fetch, runtime.baseUrl);
    for (const tpl of statuses) {
      console.info(`  • ${tpl.name} (${tpl.language}): ${tpl.status}`);
    }
    return;
  }

  if (args.includes('--provision-templates')) {
    const positional = args.filter(arg => arg !== '--provision-templates');
    const runtime = positional.length >= 2
      ? whatsappRuntime({ ...process.env, ZERNIO_API_KEY: positional[0], ZERNIO_ACCOUNT_ID: positional[1] })
      : whatsappRuntime(process.env);
    if (!runtime.defaultAccount) {
      throw new Error('Defina ZERNIO_API_KEY e ZERNIO_ACCOUNT_ID no .env ou passe: pnpm whatsapp:verify-zernio <API_KEY> <ACCOUNT_ID> --provision-templates');
    }
    console.info(`Provisionando os templates (utilidade + OTP) na Zernio para a conta ${runtime.defaultAccount.accountId}...`);
    const created = await provisionZernioWhatsAppTemplates(runtime.defaultAccount, fetch, runtime.baseUrl);
    for (const tpl of created) {
      const icon = tpl.status.startsWith('FAILED') ? '✖' : '✔';
      console.info(`  ${icon} Template "${tpl.name}" (status: ${tpl.status}${tpl.detail ? ` — ${tpl.detail}` : ''})`);
    }
    return;
  }

  if (args.length === 1 && process.env.ZERNIO_API_KEY) {
    const [toRaw] = args;
    const runtime = whatsappRuntime(process.env);
    const account = runtime.defaultAccount;
    if (!account) {
      throw new Error('Defina ZERNIO_API_KEY e ZERNIO_ACCOUNT_ID no .env.');
    }
    const to = parsePhone(toRaw!);
    console.info(`[1/3] Verificando conta Zernio (${account.accountId})...`);
    const accounts = await listZernioProfileWhatsAppAccounts(account.apiKey, null, fetch, runtime.baseUrl);
    const matched = accounts.find(acc => acc.accountId === account.accountId);
    console.info(`  ✔ API Key autenticada (${matched ? `conta ${matched.status}` : 'conta não listada no filtro global'})`);

    console.info('[2/3] Verificando status dos templates...');
    const templates = await inspectZernioWhatsAppTemplates(account, fetch, runtime.baseUrl).catch(() => []);
    for (const tpl of templates) {
      console.info(`  • ${tpl.name} (${tpl.language}): ${tpl.status}`);
    }

    console.info(`[3/3] Enviando mensagem de teste via Zernio WhatsApp para ***${to.slice(-2)}...`);
    const provider = new ZernioWhatsAppProvider(runtime);
    const result = await provider.send({
      tenantId: 'platform-verify',
      to,
      templateKey: 'booking.confirmation',
      parameters: ['Cliente Teste', 'Gentry Barber', '10/11/2026', '15:00 GMT-3'],
      idempotencyKey: `wa:cli-verify:${Date.now()}`,
    });
    console.info(`  ✔ Mensagem enviada com sucesso (Zernio messageId: ${result.messageId})`);
    return;
  }

  const [apiKeyArg, accountIdArg, toArg, templateArg, langArg] = args;
  if (!apiKeyArg || !accountIdArg || !toArg) {
    console.error(
      [
        'Comandos disponíveis (Zernio WhatsApp API):',
        '',
        '1. Listar contas de WhatsApp conectadas na Zernio:',
        '   pnpm whatsapp:verify-zernio --list-accounts [ZERNIO_API_KEY]',
        '',
        '2. Consultar status de aprovação dos 3 templates na Meta/Zernio:',
        '   pnpm whatsapp:verify-zernio --check-templates',
        '   (ou: pnpm whatsapp:verify-zernio <ZERNIO_API_KEY> <ZERNIO_ACCOUNT_ID> --check-templates)',
        '',
        '3. Criar/provisionar automaticamente os 3 templates (confirmação, lembrete 1h e barbeiro 15min):',
        '   pnpm whatsapp:verify-zernio --provision-templates',
        '   (ou: pnpm whatsapp:verify-zernio <ZERNIO_API_KEY> <ZERNIO_ACCOUNT_ID> --provision-templates)',
        '',
        '4. Enviar mensagem de teste (usando ZERNIO_API_KEY e ZERNIO_ACCOUNT_ID do .env):',
        '   pnpm whatsapp:verify-zernio <SEU_CELULAR_DESTINO_E164>',
        '',
        '5. Enviar mensagem de teste passando credenciais direto no comando:',
        '   pnpm whatsapp:verify-zernio <ZERNIO_API_KEY> <ZERNIO_ACCOUNT_ID> <TO_NUMBER_E164> [TEMPLATE_NAME] [LANGUAGE]',
      ].join('\n'),
    );
    process.exit(1);
  }

  const runtime = whatsappRuntime({
    ...process.env,
    ZERNIO_API_KEY: apiKeyArg,
    ZERNIO_ACCOUNT_ID: accountIdArg,
    ...(templateArg ? { ZERNIO_CONFIRMATION_TEMPLATE: templateArg } : {}),
    ...(langArg ? { ZERNIO_TEMPLATE_LANGUAGE: langArg } : {}),
  });
  const to = parsePhone(toArg);

  console.info(`[1/2] Verificando chave e conta Zernio (${accountIdArg})...`);
  await listZernioProfileWhatsAppAccounts(apiKeyArg, null, fetch, runtime.baseUrl);
  console.info('  ✔ Conta Zernio verificada');

  console.info(`[2/2] Enviando mensagem de confirmação de teste para ***${to.slice(-2)}...`);
  const provider = new ZernioWhatsAppProvider(runtime);
  const result = await provider.send({
    tenantId: 'test',
    to,
    templateKey: 'booking.confirmation',
    parameters: ['Cliente Teste', 'Gentry Barber', '10/11/2026', '15:00 GMT-3'],
    idempotencyKey: `wa:cli-verify:${Date.now()}`,
  });
  console.info(`  ✔ Mensagem enviada com sucesso (Zernio messageId: ${result.messageId})`);
}

await main();
