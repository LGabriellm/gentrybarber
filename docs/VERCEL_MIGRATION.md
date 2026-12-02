# Migração dos Frontends para a Vercel (Arquitetura Híbrida GentryHub)

A arquitetura de produção separa o **plano de apresentação (Vercel Edge)** do **Core operacional (VPS)**:

- **Vercel (3 projetos conectados ao mesmo monorepo, região `gru1` São Paulo):**
  1. `apps/web-public` → `gentryhub.com.br` (site institucional Gentry Hub, `/privacidade` e `/termos`, com redirect de `www.gentryhub.com.br`) + `*.gentryhub.com.br` + domínios customizados dos clientes
  2. `apps/dashboard` → `dashboard.gentryhub.com.br` (Hub do cliente)
  3. `apps/admin` → `admin.gentryhub.com.br` (Central Master GentryHub)
- **VPS (Backend-only em `api.gentryhub.com.br`):**
  - `postgres`, `redis`, `migrate`, `api`, `worker` + host Caddy somente para `api.gentryhub.com.br`
  - Libera ~1,5 GB de RAM na VPS e reduz o pacote de release CI para apenas 2 imagens (`api` e `worker`).
- **Hostinger (E-mail Corporativo):** `noreply@gentryhub.com.br` (`smtp.hostinger.com:465` SSL) e `suporte@gentryhub.com.br`.
- **Site Institucional Apex (`gentryhub.com.br` / `www`):** Servido pelo projeto `gentryhub-web-public` (`apps/web-public`) exclusivamente para o `PLATFORM_DOMAIN` configurado (e `www` redirecionado permanentemente para o apex), mantendo isolamento completo em relação aos tenants.

## 1. Configuração dos 3 Projetos na Vercel

Para cada app, importe este repositório na Vercel com as configurações abaixo:

| Projeto Vercel | Root Directory | Domínios | `vercel.json` |
| --- | --- | --- | --- |
| `gentryhub-admin` | `apps/admin` | `admin.gentryhub.com.br` | `apps/admin/vercel.json` |
| `gentryhub-dashboard` | `apps/dashboard` | `dashboard.gentryhub.com.br` | `apps/dashboard/vercel.json` |
| `gentryhub-web-public` | `apps/web-public` | `gentryhub.com.br`, `*.gentryhub.com.br` + domínios próprios | `apps/web-public/vercel.json` |

> Opcional via CLI (na raiz do monorepo): `vercel link --repo` para mapear os 3 projetos em `.vercel/repo.json`.

## 2. Variáveis de Ambiente na Vercel

Configure em **Production** nos 3 projetos:

| Variável | Valor | Projetos |
| --- | --- | --- |
| `COMPANY_NAME` | `GentryHub` | todos |
| `PLATFORM_NAME` | `GentryBarber` | todos |
| `PLATFORM_DOMAIN` | `gentryhub.com.br` | todos |
| `API_URL` | `https://api.gentryhub.com.br` | todos |
| `INTERNAL_PROXY_SECRET` | **mesmo segredo (≥32 chars) do `.env.production` da VPS** | todos |
| `ADMIN_URL` | `https://admin.gentryhub.com.br` | `dashboard` |
| `SUPPORT_EMAIL` | `suporte@gentryhub.com.br` | `dashboard`, `admin` |
| `SUPPORT_WHATSAPP` | número virtual comercial (ex: `+5581999999999`) | `dashboard`, `admin` |

> **Importante:** Não defina `NEXT_STANDALONE=1` na Vercel. A saída `standalone` existe apenas para containers Docker.

## 3. Fluxo de IP Verificado (Vercel → Caddy → API)

Como o tráfego de autenticação (`/api/auth/*`), renderização pública (`/v1/public/site`) e agendamentos passa pelos Route Handlers / RSC da Vercel antes de chegar à API na VPS:
1. `packages/web-kit/src/server.ts` lê `x-vercel-forwarded-for` (somente este header quando `VERCEL=1`), valida o IP com `node:net` (`isIP`) e assina `${ts}:${ip}` com HMAC-SHA256 usando `INTERNAL_PROXY_SECRET` nos headers `x-platform-forwarded-ip`, `x-platform-forwarded-ip-ts` e `x-platform-forwarded-ip-sig`.
2. `infra/vps/Caddyfile` em `api.gentryhub.com.br` **preserva** esses headers assinados (enquanto continua removendo `X-Platform-Client-Ip` e sobrescrevendo `X-Forwarded-*`).
3. `apps/api/src/rate-limit.ts` verifica a janela temporal (±60s) e a assinatura HMAC em tempo constante (`timingSafeEqual`) e aplica o rate-limit por IP real do visitante — nunca bloqueando o IP de saída da Vercel.

## 4. Cache Multi-Tenant, Assets Imutáveis e Controle de Infraestrutura

- **`apps/web-public` (SSR + Assets + Revalidação):**
  - Sites de código (`CodeSite`) renderizam diretamente em SSR dentro de `.site-canvas` com CSS validado e escopado por PostCSS (eliminando `<iframe srcDoc>` no site público).
  - Assets raster da versão publicada são servidos por `/api/assets/[tenantSlug]/[versionId]/[name]` (`Cache-Control: public, max-age=31536000, immutable`), reduzindo o JSON do `/v1/public/site` e viabilizando `og:image` e favicon reais.
  - Em produção, o snapshot público usa cache em Redis (60s) + Next.js Data Cache (`tags: ['site:host:<host>']`), com invalidação ativa via `POST /api/revalidate` autenticado por HMAC (`WEB_PUBLIC_URL` + `INTERNAL_PROXY_SECRET` na API).
- **Painel de Controle de Infraestrutura (`apps/admin/app/infrastructure`):**
  - Integra-se exclusivamente pelo backend (`apps/api/src/infra-controller.ts` + `infra-adapters.ts`, sem secrets nos frontends) à **Vercel REST API** (`VERCEL_API_TOKEN` + allowlist dos 3 projetos), à **Hostinger VPS API** (`HOSTINGER_API_TOKEN` + `HOSTINGER_VM_ID`) e ao **VPS Infra Agent** isolado no host (`infra/vps/vps-agent.mjs` / `vps-agent.service`, autenticado por HMAC sem montar `/var/run/docker.sock` na API).
  - Sincronização de domínios customizados em `/tenants/[id]` (`Registrar na Vercel` / `Verificar DNS Vercel`) vinculada diretamente ao projeto `gentryhub-web-public`.

## 5. Mapa DNS para `gentryhub.com.br`

| Registro | Tipo | Valor | Destino |
| --- | --- | --- | --- |
| `api` | `A` | `<IP_DA_VPS>` | Caddy + API + Worker na VPS |
| `dashboard` | `CNAME` | `cname.vercel-dns.com` | Projeto `gentryhub-dashboard` |
| `admin` | `CNAME` | `cname.vercel-dns.com` | Projeto `gentryhub-admin` |
| `*` (wildcard) | Nameserver Vercel (ou DNS wildcard) | Projeto `gentryhub-web-public` | Sites `*.gentryhub.com.br` |
| `@` / `www` | Nameserver Vercel (`ALIAS`) | Projeto `gentryhub-web-public` | Site institucional Gentry Hub (`www` → apex) |
| `@` | `MX`, `TXT` (SPF/DKIM/DMARC) | Registros Hostinger Email | `noreply@` e `suporte@gentryhub.com.br` |

> **Nota sobre wildcard na Vercel (`*.gentryhub.com.br`):** A Vercel emite certificados wildcard automaticamente quando os nameservers do domínio apontam para a Vercel (`ns1.vercel-dns.com` / `ns2.vercel-dns.com`), mantendo manualmente na zona DNS da Vercel o registro `A` de `api`, o apex `@`/`www` e os registros `MX`/`TXT` da Hostinger.

## 6. Variáveis da VPS Hostinger (`/opt/barber-platform/.env.production`) e VPS Infra Agent

Para ativar a revalidação sob demanda (`apps/web-public`) e o painel `/infrastructure` (`apps/admin`) a partir da VPS Hostinger:

1. No `/opt/barber-platform/.env.production` da VPS, preencher (sem nunca expor nos frontends da Vercel):
   - `WEB_PUBLIC_URL`: URL de subdomínio reservado no projeto `gentryhub-web-public` (ex: `https://cdn.gentryhub.com.br`, evitando Vercel SSO Protection em `.vercel.app`) para `POST /api/revalidate` assinado por `INTERNAL_PROXY_SECRET`.
   - `VERCEL_API_TOKEN`, `VERCEL_TEAM_ID` (se aplicável), `VERCEL_PROJECT_WEB_PUBLIC`, `VERCEL_PROJECT_DASHBOARD`, `VERCEL_PROJECT_ADMIN`.
   - `HOSTINGER_API_TOKEN` e `HOSTINGER_VM_ID`.
   - `VPS_AGENT_URL=http://host.docker.internal:4099` e `VPS_AGENT_SECRET` (segredo aleatório ≥ 32 chars).
2. No host da VPS (como `root`, após o primeiro deploy que empacota `infra/vps/vps-agent.mjs` e `infra/vps/vps-agent.service` em `/opt/barber-platform/current/infra/vps/`):
   - Garantir Node.js 24 instalado no host (`node -v`).
   - Liberar somente a bridge Docker no firewall UFW para a porta do agente:
     `ufw allow from 172.16.0.0/12 to any port 4099 proto tcp comment 'VPS Infra Agent (Docker bridge)'`
   - Instalar e ativar o serviço systemd:
     `install -m 0644 /opt/barber-platform/current/infra/vps/vps-agent.service /etc/systemd/system/vps-agent.service && systemctl daemon-reload && systemctl enable --now vps-agent.service`
