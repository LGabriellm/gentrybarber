# GentryHub SDK (`@gentryhub/sdk`)

O pacote `@gentryhub/sdk` (`packages/sdk`) fornece a camada oficial de integração entre a Central Master da **GentryHub** (`https://api.gentryhub.com.br`), os serviços verticais do ecossistema (como **GentryBarber**) e sites externos de clientes (Next.js, Astro, Node/Edge).

## Princípios de Segurança

1. **Chaves apenas server-side:** Nunca exponha uma chave `ghk_live_...` em variáveis `NEXT_PUBLIC_*` ou no navegador.
2. **Armazenamento por hash:** O backend grava apenas o `key_prefix` e o `key_hash` (SHA-256). O segredo completo é exibido uma única vez na emissão em `admin.gentryhub.com.br/integrations`.
3. **Menor privilégio e isolamento de tenant:**
   - Uma chave vinculada a um `tenantId` específico **nunca** pode ler ou gravar dados de outro tenant (`403 FORBIDDEN`).
   - Cada endpoint exige um escopo explícito (`tenant:read`, `entitlements:read`, `site:read`, `catalog:read`, `booking:read`, `booking:write`).
4. **Validação Zod nas duas pontas:** Tanto a API (`/v1/sdk/*`) quanto o cliente `@gentryhub/sdk` validam payloads com Zod e aplicam timeout via `AbortController`.

## Endpoints Disponíveis (`/v1/sdk/*`)

Autenticação via `Authorization: Bearer ghk_live_...` ou `X-GentryHub-Api-Key: ghk_live_...`.

| Endpoint | Escopo | Uso |
| --- | --- | --- |
| `GET /v1/sdk/handshake` | qualquer chave ativa | Valida credencial, serviço, escopos e relógio do servidor |
| `GET /v1/sdk/tenants/:slug/status` | `tenant:read` | Status em tempo real e **Kill Switch** (`active`, `suspended`, plano e módulos) |
| `GET /v1/sdk/tenants/:slug/entitlements` | `entitlements:read` | Matriz completa resolvida pelo `FeatureEngine` (plano + overrides) |
| `GET /v1/sdk/site?hostname=...` | `site:read` | Dados do site publicado, tema, tokens, serviços, profissionais e `canonicalHost` |
| `GET /v1/sdk/tenants/:slug/catalog` | `catalog:read` | Unidades, serviços e profissionais ativos |
| `GET /v1/sdk/tenants/:slug/availability` | `booking:read` | Horários disponíveis de agendamento |
| `POST /v1/sdk/tenants/:slug/bookings` | `booking:write` | Criação de agendamento público (com rate-limit estrito e validações do Core) |

## Uso Rápido

### 1. Cliente Principal (`@gentryhub/sdk`)

```ts
import { createGentryHubClient } from '@gentryhub/sdk';

export const hub = createGentryHubClient({
  apiUrl: process.env.GENTRYHUB_API_URL || 'https://api.gentryhub.com.br',
  apiKey: process.env.GENTRYHUB_API_KEY!,
});

const status = await hub.getTenantStatus('imperial');
const hasFinance = await hub.hasFeature('imperial', 'finance');
```

### 2. Kill Switch em Middleware (`@gentryhub/sdk/middleware`)

```ts
import { createGentryHubClient, createKillSwitchGuard } from '@gentryhub/sdk';

const client = createGentryHubClient({
  apiUrl: 'https://api.gentryhub.com.br',
  apiKey: process.env.GENTRYHUB_API_KEY!,
});

export const killSwitch = createKillSwitchGuard({
  client,
  cacheTtlMs: 15_000,
  failMode: 'closed',
});

const decision = await killSwitch.check('imperial');
if (!decision.allowed) {
  // decision.reason: 'suspended' | 'trial' | 'canceled' | 'unreachable'
}
```

### 3. Sites Externos (`@gentryhub/sdk/site`)

```ts
import { buildSiteCssVariables, buildSiteMeta } from '@gentryhub/sdk/site';

const site = await hub.getSite('imperial.gentryhub.com.br');
const meta = buildSiteMeta(site);
const cssVars = buildSiteCssVariables(site.data.tokens);
```

### 4. Webhooks Assinados com HMAC-SHA256 (`@gentryhub/sdk/hmac`)

```ts
import { GENTRYHUB_SIGNATURE_HEADER, verifySignature } from '@gentryhub/sdk/hmac';

const valid = verifySignature(
  rawBody,
  request.headers.get(GENTRYHUB_SIGNATURE_HEADER),
  process.env.GENTRYHUB_WEBHOOK_SECRET!,
);
```
