# Migração dos Frontends para a Vercel (Arquitetura Híbrida GentryHub)

A arquitetura de produção separa o **plano de apresentação (Vercel Edge)** do **Core operacional (VPS)**:

- **Vercel (3 projetos conectados ao mesmo monorepo, região `gru1` São Paulo):**
  1. `apps/web-public` → `*.gentryhub.com.br` + domínios customizados dos clientes
  2. `apps/dashboard` → `dashboard.gentryhub.com.br` (Hub do cliente)
  3. `apps/admin` → `admin.gentryhub.com.br` (Central Master GentryHub)
- **VPS (Backend-only em `api.gentryhub.com.br`):**
  - `postgres`, `redis`, `migrate`, `api`, `worker` + host Caddy somente para `api.gentryhub.com.br`
  - Libera ~1,5 GB de RAM na VPS e reduz o pacote de release CI para apenas 2 imagens (`api` e `worker`).
- **Hostinger (E-mail Corporativo):** `noreply@gentryhub.com.br` (`smtp.hostinger.com:465` SSL) e `suporte@gentryhub.com.br`.
- **Site Institucional Apex (`gentryhub.com.br` / `www`):** Hospedado de forma independente.

## 1. Configuração dos 3 Projetos na Vercel

Para cada app, importe este repositório na Vercel com as configurações abaixo:

| Projeto Vercel | Root Directory | Domínios | `vercel.json` |
| --- | --- | --- | --- |
| `gentryhub-admin` | `apps/admin` | `admin.gentryhub.com.br` | `apps/admin/vercel.json` |
| `gentryhub-dashboard` | `apps/dashboard` | `dashboard.gentryhub.com.br` | `apps/dashboard/vercel.json` |
| `gentryhub-web-public` | `apps/web-public` | `*.gentryhub.com.br` + domínios próprios | `apps/web-public/vercel.json` |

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

Como o tráfego de autenticação (`/api/auth/*`) e agendamentos passa pelos Route Handlers da Vercel antes de chegar à API na VPS:
1. `packages/web-kit/src/server.ts` lê `x-vercel-forwarded-for` (IP real do visitante na borda da Vercel) e assina o IP com HMAC-SHA256 usando `INTERNAL_PROXY_SECRET` nos headers `x-platform-forwarded-ip` e `x-platform-forwarded-ip-sig`.
2. `infra/vps/Caddyfile` em `api.gentryhub.com.br` **preserva** esses dois headers assinados (enquanto continua removendo `X-Platform-Client-Ip` e sobrescrevendo `X-Forwarded-*`).
3. `apps/api/src/rate-limit.ts` verifica a assinatura HMAC em tempo constante (`timingSafeEqual`) e aplica o rate-limit por IP real do visitante — nunca bloqueando o IP de saída da Vercel.

## 4. Mapa DNS para `gentryhub.com.br`

| Registro | Tipo | Valor | Destino |
| --- | --- | --- | --- |
| `api` | `A` | `<IP_DA_VPS>` | Caddy + API + Worker na VPS |
| `dashboard` | `CNAME` | `cname.vercel-dns.com` | Projeto `gentryhub-dashboard` |
| `admin` | `CNAME` | `cname.vercel-dns.com` | Projeto `gentryhub-admin` |
| `*` (wildcard) | Nameserver Vercel (ou DNS wildcard) | Projeto `gentryhub-web-public` | Sites `*.gentryhub.com.br` |
| `@` / `www` | Conforme hospedagem institucional | Site institucional GentryHub | Independente |
| `@` | `MX`, `TXT` (SPF/DKIM/DMARC) | Registros Hostinger Email | `noreply@` e `suporte@gentryhub.com.br` |

> **Nota sobre wildcard na Vercel (`*.gentryhub.com.br`):** A Vercel emite certificados wildcard automaticamente quando os nameservers do domínio apontam para a Vercel (`ns1.vercel-dns.com` / `ns2.vercel-dns.com`), mantendo manualmente na zona DNS da Vercel o registro `A` de `api`, o apex `@`/`www` e os registros `MX`/`TXT` da Hostinger.
