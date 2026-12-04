# WhatsApp — Confirmações e Lembretes (Zernio WhatsApp Cloud API)

## Escopo implementado

O módulo de notificações de WhatsApp opera sobre a **Zernio API** (`https://zernio.com/api/v1/inbox/conversations` e `https://zernio.com/api/v1/whatsapp/templates`) usando uma fila transacional (`Notification` outbox) processada pelo worker em segundo plano.

A conta da Zernio é **única para toda a plataforma**: qualquer barbearia (tenant) cadastrada com o recurso `whatsapp_automation` ativo envia automaticamente suas confirmações e lembretes usando as credenciais globais do sistema (`ZERNIO_API_KEY` + `ZERNIO_ACCOUNT_ID`), enquanto o nome da barbearia, unidade, profissional, serviços e histórico permanecem estritamente isolados por tenant.

Três tipos de mensagem são enfileirados dentro da mesma transação de criação ou reagendamento de atendimento:

1. **`booking.confirmation` (Confirmação imediata ao cliente)**
   - **Destinatário:** Telefone do cliente (`Customer.phone` em formato E.164, enviado como `participantId` apenas com dígitos e DDI).
   - **Gatilho:** Imediato (`scheduledAt = now`) ao confirmar ou remarcar um agendamento elegível.
   - **Requisitos de elegibilidade:** Feature `whatsapp_automation` habilitada no tenant, agendamento em status `CONFIRMED` com `startsAt > now`, e consentimento explícito registrado em `Customer.whatsappOptInAt`.
   - **Parâmetros (`templateParams`):** `[customerName, tenantName, date, time]`.
   - **Texto padrão do template (`booking_confirmation`):**
     > `Olá, {{1}}! Seu agendamento na {{2}} está confirmado para {{3}} às {{4}}.`

2. **`booking.customer_reminder` (Lembrete de corte para o cliente — 1 hora antes)**
   - **Destinatário:** Telefone do cliente (`Customer.phone` em formato E.164).
   - **Gatilho:** Programado para `startsAt - 60 minutos`. Só é enfileirado quando faltam mais de 60 minutos para o início do atendimento no momento da confirmação/remarcação.
   - **Requisitos de elegibilidade no disparo:** Mesmos requisitos de `booking.confirmation`, além de o horário do atendimento ainda ser futuro (`startsAt > now`) e não ter sido remarcado para outra revisão.
   - **Parâmetros (`templateParams`):** `[customerName, tenantName, date, time]`.
   - **Texto padrão do template (`booking_customer_reminder`):**
     > `Olá, {{1}}! Lembrete: seu horário na {{2}} começa em 1 hora ({{3}} às {{4}}).`

3. **`booking.barber_reminder` (Aviso de próximo cliente para o barbeiro — 15 minutos antes)**
   - **Destinatário:** WhatsApp cadastrado no perfil do profissional (`Professional.phone` em formato E.164).
   - **Gatilho:** Programado para `startsAt - 15 minutos`.
   - **Requisitos de elegibilidade no disparo:** Feature `whatsapp_automation` habilitada no tenant, profissional ativo com `phone` E.164 válido, e agendamento em status `CONFIRMED` com `startsAt > now` e mesma revisão (`appointmentVersion`).
   - **Parâmetros (`templateParams`):** `[professionalName, customerName, servicesSummary, time]`.
   - **Texto padrão do template (`booking_barber_reminder`):**
     > `Olá, {{1}}! Lembrete da agenda: seu próximo atendimento começa em 15 minutos com o cliente {{2}}, serviço {{3}}, marcado para {{4}}. Mensagem automática.`

4. **`booking.otp` (Código de verificação OTP no agendamento público — síncrono)**
   - **Destinatário:** Telefone informado pelo cliente no site público (`phone` em formato E.164).
   - **Categoria na Meta:** `AUTHENTICATION` (criado com componentes oficiais da Meta: `body` com `add_security_recommendation: true`, `footer` com `code_expiration_minutes: 5`, botão `otp`/`copy_code` localizado automaticamente pela Meta e `message_send_ttl_seconds: 300`).
   - **Gatilho:** Envio síncrono via `POST /v1/public/booking/otp/send` (fora da outbox de agendamento) sempre que a barbearia possui `whatsapp_automation` ativo, automação não pausada, canal WhatsApp configurado (próprio ou global) e o template `booking_otp` com status `APPROVED` na Meta/Zernio (verificação com cache de 60s). Enquanto `booking_otp` ainda não estiver aprovado, o site público faz fallback automático para a checkbox explícita de opt-in para nunca bloquear agendamentos nem confirmações.
   - **Parâmetros (`templateParams`):** `[code]` (código numérico de 6 dígitos válido por 5 minutos, máximo de 5 tentativas, cooldown de 60s e limite anti-abuso por telefone/tenant/global e por IP; com fallback automático de slot para o botão `COPY_CODE` da Meta).
   - **Efeito no consentimento:** Como o cliente inicia o contato e comprova posse do número via OTP, o agendamento público substitui a checkbox de opt-in por aviso transparente e registra automaticamente `Customer.whatsappOptInAt` (sem sobrescrever nome, e-mail ou notas já cadastrados pela barbearia).

---

## Configuração única no `.env` da plataforma + Conexão direta por barbearia

As credenciais da Zernio são configuradas **uma única vez** no `.env` (ou `.env.production`) do servidor/worker:

```dotenv
NOTIFICATIONS_MODE=live
ZERNIO_API_KEY=sk_live_sua_chave_zernio_aqui
# Opcional: sobrescreve a URL base HTTPS da Zernio (padrão: https://zernio.com/api/v1)
ZERNIO_API_BASE_URL=
# Opcional: conta padrão da plataforma caso a barbearia ainda não tenha conectado o próprio WhatsApp Business
ZERNIO_ACCOUNT_ID=66b2e19d8c3f5a7e9d0b1c2d
ZERNIO_TEMPLATE_LANGUAGE=pt_BR
ZERNIO_CONFIRMATION_TEMPLATE=booking_confirmation
ZERNIO_CUSTOMER_REMINDER_TEMPLATE=booking_customer_reminder
ZERNIO_BARBER_REMINDER_TEMPLATE=booking_barber_reminder
ZERNIO_OTP_TEMPLATE=booking_otp
# Opcional: segredo HMAC-SHA256 (mín. 16 chars) configurado no painel da Zernio para POST /v1/webhooks/zernio
ZERNIO_WEBHOOK_SECRET=
```

### Conexão do próprio WhatsApp Business por barbearia (`/tenants/:slug/whatsapp`)

Na página **Mensagens de WhatsApp** (`/tenants/:slug/whatsapp`), cada barbearia pode conectar diretamente o seu próprio WhatsApp Business usando a única `ZERNIO_API_KEY` da plataforma:

1. **`POST /v1/tenants/:slug/whatsapp/connect`**:
   - Cria automaticamente um perfil exclusivo na Zernio para o tenant (`POST https://zernio.com/api/v1/profiles`) e persiste `zernioProfileId` no banco.
   - Gera a `authUrl` oficial da Zernio (`GET https://zernio.com/api/v1/connect/whatsapp`) suportando:
     - **Coexistência (`mode: 'coexistence'`)**: Permite conectar o WhatsApp Business da barbearia escaneando o QR Code / autorizando na Meta **sem perder o aplicativo WhatsApp Business no celular**.
     - **Cloud API exclusiva (`mode: 'api'`)**: Conecta um número dedicado exclusivamente à API.
2. **`POST /v1/tenants/:slug/whatsapp/sync`**:
   - Consulta `GET https://zernio.com/api/v1/accounts?profileId=...&platform=whatsapp`, seleciona apenas contas ativas (`isActive` e status ativo), salva `zernioAccountId` e `zernioPhone` no registro do tenant e sincroniza os 3 templates (`booking_confirmation`, `booking_customer_reminder`, `booking_barber_reminder`) consultando primeiro o status real na Meta (`APPROVED`, `PENDING`, `REJECTED`) antes de criar apenas os ausentes.
   - Caso não exista mais conta ativa no perfil da Zernio, limpa o vínculo obsoleto no tenant.
3. **`GET /v1/tenants/:slug/whatsapp/templates`**:
   - Consulta em tempo real `GET https://zernio.com/api/v1/whatsapp/templates?accountId=...` e retorna o status na Meta (`APPROVED`, `PENDING`, `REJECTED`, `MISSING`) dos 3 templates para a conta ativa (própria ou padrão da plataforma).
4. **`POST /v1/tenants/:slug/whatsapp/test`**:
   - Permite ao operador (`team.manage`, limite dedicado `6/min`, auditado em `AuditLog`) disparar uma mensagem de teste real pela Zernio para validar aprovação de template e entrega antes de atender clientes.
5. **`POST /v1/tenants/:slug/whatsapp/disconnect`**:
   - Chama `DELETE https://zernio.com/api/v1/accounts/{accountId}` na Zernio (melhor esforço, tratando `404` como já desconectada) e aceita `{ behavior: 'pause' | 'fallback' }` (padrão `'pause'`): permite à barbearia escolher explicitamente entre **pausar** os disparos automáticos (`whatsappAutomationPaused = true`) ou **voltar** ao canal padrão da plataforma (`ZERNIO_ACCOUNT_ID`).
   - Exige permissão administrativa `team.manage` (assim como `connect`, `sync` e `test`) e está sujeito a rate limit dedicado (`6/min`).

### Idempotência, diagnóstico de erros e webhook assinado

- **Idempotência de envio:** cada disparo para `POST /v1/inbox/conversations` envia o cabeçalho `Idempotency-Key` derivado da notificação e janela agendada. Respostas `409` (chave em andamento na Zernio), `408`, `5xx` ou perda de conexão são tratadas como `UNKNOWN` (nunca reenviadas automaticamente para evitar duplicidade).
- **Cancelamento imediato de lembretes obsoletos:** ao cancelar, concluir, marcar `NO_SHOW` ou reagendar um atendimento, as notificações `PENDING` da versão anterior são marcadas imediatamente como `SKIPPED` na mesma transação.
- **Códigos diagnósticos sem vazamento de PII:** rejeições da Zernio são classificadas em códigos fixos (`PROVIDER_UNAUTHORIZED`, `PROVIDER_FORBIDDEN`, `ACCOUNT_OR_TEMPLATE_NOT_FOUND`, `TEMPLATE_NOT_APPROVED`, `INVALID_RECIPIENT`, `RATE_LIMITED`, `DELIVERY_FAILED`), exibidos em português no painel sem expor payloads brutos do provedor.
- **Webhook Zernio (`POST /v1/webhooks/zernio`):** valida a assinatura HMAC-SHA256 do corpo bruto no cabeçalho `X-Zernio-Signature` usando `ZERNIO_WEBHOOK_SECRET` (fail-closed `503` se não configurado, `401` se assinatura inválida). Trata automaticamente:
  - `account.disconnected` / `whatsapp.account.status_updated` (desconectada/suspensa/revogada): desvincula `zernioAccountId` do tenant, pausa a automação e registra auditoria.
  - `message.failed` / `whatsapp.message.failed`: atualiza a notificação correspondente (`providerMessageId`) para `FAILED` (`DELIVERY_FAILED`).

> **Número virtual e proteção da conta global:** números virtuais/VoIP novos não suportam o modo `coexistence` na Meta — use sempre `mode: 'api'` com número homologado (fixo STFC sem URA ou chip corporativo dedicado) e verificação do Portfólio Empresarial vinculada ao domínio `gentryhub.com.br`. No agendamento público com canal WhatsApp ativo, o cliente valida a posse do número via OTP de 6 dígitos antes de concluir a reserva, com cooldown de 60s e limites por telefone (por tenant e global) e por IP.

---

## Comandos de Provisionamento e Teste Rápido (Zernio)

1. **Habilitar o recurso `whatsapp_automation` nos planos e barbearias (no banco da plataforma):**
   ```bash
   # Habilita em todos os planos padrão da plataforma
   pnpm whatsapp:enable

   # Habilita também um override específico para uma barbearia
   pnpm whatsapp:enable gentry
   ```

2. **Descobrir o `ZERNIO_ACCOUNT_ID` da sua conta de WhatsApp conectada na Zernio:**
   ```bash
   pnpm whatsapp:verify-zernio --list-accounts <SUA_ZERNIO_API_KEY>
   ```

3. **Consultar o status real de aprovação dos 3 templates na Meta/Zernio (`GET /v1/whatsapp/templates`):**
   ```bash
   pnpm whatsapp:verify-zernio --check-templates
   ```

4. **Criar automaticamente os templates ausentes de Utilidade na Zernio (`POST /v1/whatsapp/templates`):**
   ```bash
   pnpm whatsapp:verify-zernio --provision-templates
   ```

5. **Disparar uma mensagem de confirmação de teste (`POST /v1/inbox/conversations`):**
   ```bash
   pnpm whatsapp:verify-zernio +5511999999999
   ```
