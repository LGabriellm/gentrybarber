# Hostnames e domínios próprios

Um site público é resolvido por hostname. O dashboard e a administração usam origens próprias; hostname não substitui sessão ou membership para ações privadas. A base de domínio da plataforma é configurável, sem depender do nome comercial provisório.

## Subdomínio

Wildcard direciona os subdomínios à mesma infraestrutura. Um slug de tenant precisa ser único, normalizado e validado. Reservar `www`, `api`, `admin`, `app`, `dashboard`, `status`, `support`, `cdn`, `assets`, `mail` e `preview`. Slug reservado ou host desconhecido deve resultar em recusa, nunca fallback para um tenant real.

O resolver deve retirar porta apenas de formato válido, tratar caixa e validar rótulos. A aplicação recebe o hostname de um proxy com política explícita; qualquer header encaminhado pelo cliente precisa ser removido/substituído no ingresso.

### Hostnames reservados da plataforma

Produção usa topologia híbrida (**Frontends na Vercel** + **Backend Core na VPS** — veja também [VERCEL_MIGRATION.md](VERCEL_MIGRATION.md) e [SDK.md](SDK.md)):

| Registro DNS | Destino | Uso |
| --- | --- | --- |
| `@` e `www` | Host do site institucional da GentryHub (independente) | Página institucional do ecossistema GentryHub |
| `api` | IP público da VPS (`A`) | API HTTPS (`api.gentryhub.com.br`), Worker e SDK (`/v1/sdk/*`); `/ready` e `/openapi.json` privados |
| `dashboard` | Vercel (`CNAME` `cname.vercel-dns.com`) | Painel unificado de serviços contratados (`apps/dashboard`) |
| `admin` | Vercel (`CNAME` `cname.vercel-dns.com`) | Central Master global de serviços, clientes, Kill Switch e SDK (`apps/admin`) |
| `*` | Vercel (`apps/web-public`, wildcard via DNS Vercel) | Sites publicados por slug de tenant (`<slug>.gentryhub.com.br`) |
| `MX` / `TXT` / `CNAME` DKIM | Hostinger (`mx1/mx2.hostinger.com`, SPF, DKIM, DMARC) | E-mail corporativo e SMTP (`noreply@gentryhub.com.br`, `suporte@gentryhub.com.br`) |

Usar registros `A` para IPv4 em `api.gentryhub.com.br` e criar `AAAA` apenas quando a VPS realmente atender o IPv6 informado. Não habilitar HSTS com `includeSubDomains` no apex. Para custom domains dos clientes, cadastre o domínio na ficha do cliente na Central Master (`/tenants/[id]#dominios`) e aponte o `CNAME` para `cname.vercel-dns.com` junto ao registro `TXT` de verificação.

## Custom domain — Fase 4

Usar adapter de Cloudflare for SaaS / Custom Hostnames. O fluxo planejado é adicionar hostname → instruções DNS → comprovar controle → verificar DNS → provisionar SSL → ativar. Estados: `PENDING`, `WAITING_DNS`, `VERIFYING`, `ACTIVE`, `FAILED`, `SUSPENDED`.

Somente hostname ativo e pertencente ao tenant pode resolver conteúdo. Verificação de ownership é distinta de DNS apontado, emissão de certificado e ativação. Proibir duplicidade entre tenants e reutilização indevida de domínio removido. Jobs de verificação precisam de retry limitado, motivo de falha observável e contexto tenant.

O `Domain`/`DomainVerification` inicial e o resolver não equivalem a provisionamento Cloudflare concluído. Exigir feature `custom_domain` no backend para configurar e ativar domínio; políticas de downgrade precisam ser claras antes da operação comercial.

## SEO e segurança

O canonical aponta para o domínio público primário ativo do tenant; os endereços secundários terão redirecionamento coerente para evitar duplicidade. Sitemap, OpenGraph e metadados de negócio local são gerados a partir dos dados publicáveis e do hostname validado. Nunca construir redirect absoluto confiando em host não verificado.

Cookies de sessão permanecem restritos às origens autenticadas apropriadas; custom domain público não recebe cookies administrativos. Preview deve usar acesso limitado e `noindex`; certificado válido não significa autorização de acesso a conteúdo privado.

Antes da ativação produtiva: conferir DNS, certificado, ownership, tenant correto, canonical, redirecionamentos, revogação, observabilidade e isolamento com dois tenants.
