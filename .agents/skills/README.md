# Catálogo Ordenado de Skills do Projeto

Este diretório concentra **41 skills descobríveis automaticamente** em `.agents/skills/<nome>/SKILL.md` (19 skills de domínio do projeto + 22 skills de engenharia e stack instaladas via [`skills.sh`](https://skills.sh/) e versionadas em [`skills-lock.json`](../../skills-lock.json)).

> **Por que a pasta é plana (`.agents/skills/<nome>/SKILL.md`)?**
> O sistema de descoberta progressiva do Antigravity e da CLI `skills` lê diretamente `.agents/skills/*/SKILL.md`. A ordem e a taxonomia abaixo organizam o uso das skills sem quebrar a descoberta automática.

## Regra de precedência

1. **Regras obrigatórias de [`AGENTS.md`](../../AGENTS.md)** sempre prevalecem.
2. **Skills de domínio local** (`architecture`, `multi-tenancy`, `tenant-isolation`, `security`, `database`, `booking-engine`, `billing`, `theme-engine`, `custom-design`, `frontend-ui`, etc.) prevalecem sobre recomendações genéricas de skills externas.
3. **Skills do `skills.sh`** complementam execução técnica, arquitetura profunda, performance, acessibilidade, testes e automação — nunca autorizam quebrar isolamento multi-tenant, hardcodar planos/preços ou injetar HTML/JS arbitrário em temas.
4. **Carregamento sob demanda**: leia apenas as skills relevantes à tarefa atual antes de editar código.

---

## Ordem de uso por fase do ciclo de entrega

### 01. Descoberta, Escopo e Alinhamento
Use antes de desenhar ou codar funcionalidades novas, refatorações grandes ou projetos visuais de barbearias.

| Ordem | Skill | Origem | Quando usar |
| --- | --- | --- | --- |
| 1.1 | [`grill-me`](./grill-me/SKILL.md) | `skills.sh` (`mattpocock/skills`) | Entrevista rigorosa para fechar decisões de plano, arquitetura ou produto antes de escrever código. |
| 1.2 | [`design-brief`](./design-brief/SKILL.md) | Local (domínio) | Conduzir briefing e direção visual de um site personalizado de barbearia até aprovação. |

### 02. Arquitetura, Fronteiras, Isolamento e Monorepo
Use ao criar/alterar módulos, contratos entre pacotes, resolução de tenant/domínio ou pipeline Turborepo.

| Ordem | Skill | Origem | Quando usar |
| --- | --- | --- | --- |
| 2.1 | [`architecture`](./architecture/SKILL.md) | Local (domínio) | Fronteiras do monólito modular, contratos entre apps/pacotes e ADRs. |
| 2.2 | [`codebase-design`](./codebase-design/SKILL.md) | `skills.sh` (`mattpocock/skills`) | Projetar módulos profundos, interfaces simples, seams testáveis e baixo acoplamento. |
| 2.3 | [`improve-codebase-architecture`](./improve-codebase-architecture/SKILL.md) | `skills.sh` (`mattpocock/skills`) | Auditar o repositório buscando oportunidades de simplificar módulos rasos e acoplamento. |
| 2.4 | [`multi-tenancy`](./multi-tenancy/SKILL.md) | Local (domínio) | Resolução pública por hostname, Tenant Context autenticado e propagação em módulos/jobs. |
| 2.5 | [`tenant-isolation`](./tenant-isolation/SKILL.md) | Local (domínio) | Proteção contra vazamento e relações cruzadas entre tenants em banco, API, fila e cache. |
| 2.6 | [`domains`](./domains/SKILL.md) | Local (domínio) | Subdomínios, custom hostnames, DNS/SSL, canonical e autorização TLS. |
| 2.7 | [`turborepo-caching`](./turborepo-caching/SKILL.md) | `skills.sh` (`wshobson/agents`) | Pipelines `turbo.json`, cache local/remoto e grafo de tarefas do monorepo. |

### 03. Banco de Dados e Persistência (PostgreSQL 17 + Prisma 7)
Use antes de alterar `schema.prisma`, escrever migrations SQL, índices, locks ou queries críticas.

| Ordem | Skill | Origem | Quando usar |
| --- | --- | --- | --- |
| 3.1 | [`database`](./database/SKILL.md) | Local (domínio) | Regras de schema, migrations versionadas, chaves compostas por tenant/unidade e seed. |
| 3.2 | [`supabase-postgres-best-practices`](./supabase-postgres-best-practices/SKILL.md) | `skills.sh` (`supabase/agent-skills`) | Modelagem PostgreSQL, índices, locks, concorrência, constraints e planos de consulta. |
| 3.3 | [`prisma-cli`](./prisma-cli/SKILL.md) | `skills.sh` (`prisma/skills`) | Comandos e fluxos da CLI do Prisma 7 (`generate`, `migrate`, `validate`, `studio`). |
| 3.4 | [`prisma-client-api`](./prisma-client-api/SKILL.md) | `skills.sh` (`prisma/skills`) | Queries tipadas, filtros, transações (`$transaction`) e Prisma 7 Client API. |

### 04. Backend, Autenticação e Regras de Negócio (NestJS 11 + Fastify 5 + Better Auth)
Use ao implementar casos de uso, controllers, guards, autenticação, agenda ou cobrança.

| Ordem | Skill | Origem | Quando usar |
| --- | --- | --- | --- |
| 4.1 | [`nestjs-best-practices`](./nestjs-best-practices/SKILL.md) | `skills.sh` (`Kadajett/agent-nestjs-skills`) | Módulos NestJS, injeção de dependência, pipes/guards, tratamento de erros e Fastify. |
| 4.2 | [`better-auth-best-practices`](./better-auth-best-practices/SKILL.md) | `skills.sh` (`better-auth/skills`) | Configuração servidor/cliente, Prisma adapter, sessões e fluxos do Better Auth. |
| 4.3 | [`better-auth-security-best-practices`](./better-auth-security-best-practices/SKILL.md) | `skills.sh` (`better-auth/skills`) | Rate limiting, cookies seguros, origens confiáveis, CSRF e auditoria de autenticação. |
| 4.4 | [`booking-engine`](./booking-engine/SKILL.md) | Local (domínio) | Disponibilidade, criação, reagendamento, concorrência e timezone IANA de atendimentos. |
| 4.5 | [`billing`](./billing/SKILL.md) | Local (domínio) | Planos configuráveis, assinaturas, adapters de pagamento, webhooks e Feature Engine. |

### 05. Design System, Temas Bespoke e UI/UX
Use ao evoluir tokens, componentes visuais, temas ou criar/editar sites personalizados de barbearias.

| Ordem | Skill | Origem | Quando usar |
| --- | --- | --- | --- |
| 5.1 | [`design-system`](./design-system/SKILL.md) | Local (domínio) | Tokens, primitivas e variantes em `packages/design-system` e `packages/ui`. |
| 5.2 | [`theme-engine`](./theme-engine/SKILL.md) | Local (domínio) | Theme Registry, resolução de renderer, versionamento e rollback seguro de temas. |
| 5.3 | [`custom-design`](./custom-design/SKILL.md) | Local (domínio) | Apresentações bespoke por cliente preservando Core compartilhado e reversibilidade. |
| 5.4 | [`frontend-design`](./frontend-design/SKILL.md) | `skills.sh` (`anthropics/skills`) | Direção estética intencional, tipografia, composição visual e UI autoral sem visual genérico. |
| 5.5 | [`tailwind-design-system`](./tailwind-design-system/SKILL.md) | `skills.sh` (`wshobson/agents`) | Arquitetura Tailwind CSS v4 (`@theme`, tokens CSS, padrões responsivos e variantes). |
| 5.6 | [`web-design-guidelines`](./web-design-guidelines/SKILL.md) | `skills.sh` (`vercel-labs/agent-skills`) | Auditoria de UI, acessibilidade (WCAG/WAI-ARIA), foco visível e UX. |
| 5.7 | [`create-barbershop`](./create-barbershop/SKILL.md) | Local (domínio) | Criar e integrar um novo tenant/barbearia com layout HTML/CSS personalizado. |
| 5.8 | [`edit-barbershop-theme`](./edit-barbershop-theme/SKILL.md) | Local (domínio) | Modificar HTML/CSS, estrutura ou animações do tema de uma barbearia específica. |
| 5.9 | [`generate-barbershop-site`](./generate-barbershop-site/SKILL.md) | Local (domínio) | Gerar e empacotar sites exclusivos para o Site Workspace com componentes do Core. |

### 06. Frontend Next.js 16 e React 19
Use ao desenvolver páginas, layouts, Server Components, Server Actions e proxies em `apps/web-public`, `apps/dashboard` e `apps/admin`.

| Ordem | Skill | Origem | Quando usar |
| --- | --- | --- | --- |
| 6.1 | [`frontend-ui`](./frontend-ui/SKILL.md) | Local (domínio) | Fluxos Next.js consumindo contratos do Core, estados de UI, `pt-BR` e acessibilidade. |
| 6.2 | [`nextjs-app-router-patterns`](./nextjs-app-router-patterns/SKILL.md) | `skills.sh` (`wshobson/agents`) | App Router, Server/Client Components, streaming, proxies e organização de rotas. |
| 6.3 | [`vercel-react-best-practices`](./vercel-react-best-practices/SKILL.md) | `skills.sh` (`vercel-labs/agent-skills`) | Performance React/Next.js: eliminar waterfalls, otimizar bundle e re-renders. |
| 6.4 | [`vercel-composition-patterns`](./vercel-composition-patterns/SKILL.md) | `skills.sh` (`vercel-labs/agent-skills`) | Composição escalável de componentes React 19 evitando explosão de props booleanas. |

### 07. Testes, Browser, Depuração, Segurança, Revisão e DevOps
Use para implementar test-first, depurar falhas, testar no navegador, revisar PRs e operar o ambiente.

| Ordem | Skill | Origem | Quando usar |
| --- | --- | --- | --- |
| 7.1 | [`tdd`](./tdd/SKILL.md) | `skills.sh` (`mattpocock/skills`) | Ciclo Red → Green → Refactor testando contratos públicos antes da implementação. |
| 7.2 | [`testing`](./testing/SKILL.md) | Local (domínio) | Estratégia de evidências, isolamento A/B, testes reais de PostgreSQL e gates da plataforma. |
| 7.3 | [`vitest`](./vitest/SKILL.md) | `skills.sh` (`antfu/skills`) | Escrita e manutenção de testes unitários e de integração com Vitest 5. |
| 7.4 | [`playwright-best-practices`](./playwright-best-practices/SKILL.md) | `skills.sh` (`currents-dev/playwright-best-practices-skill`) | Testes E2E confiáveis, locators acessíveis, fixtures e diagnóstico sem flakiness. |
| 7.5 | [`agent-browser`](./agent-browser/SKILL.md) | `skills.sh` (`vercel-labs/agent-browser`) | Automação de navegador via CLI (`agent-browser skills get core`) para QA exploratório e verificação visual. |
| 7.6 | [`diagnosing-bugs`](./diagnosing-bugs/SKILL.md) | `skills.sh` (`mattpocock/skills`) | Investigação sistemática de bugs difíceis e regressões de performance. |
| 7.7 | [`security`](./security/SKILL.md) | Local (domínio) | Controles de sessão, RBAC, validação de fronteira, CSP e isolamento multi-tenant. |
| 7.8 | [`security-review`](./security-review/SKILL.md) | `skills.sh` (`getsentry/skills`) | Auditoria sistemática de vulnerabilidades (injeção, XSS, auth, autorização, criptografia). |
| 7.9 | [`code-review`](./code-review/SKILL.md) | Local (domínio) | Revisão de regressões demonstráveis em isolamento, contratos do Core e validação. |
| 7.10 | [`devops`](./devops/SKILL.md) | Local (domínio) | Ambiente local (`fnm`/Docker), CI, artefatos imutáveis, migrations e operação. |

---

## Sequências prontas por tipo de tarefa

- **Feature de negócio ponta a ponta**:
  `grill-me` → `architecture` + `codebase-design` + `tenant-isolation` → `database` + `supabase-postgres-best-practices` + `prisma-cli` / `prisma-client-api` → `nestjs-best-practices` (+ `booking-engine` / `billing` / `better-auth-*`) → `frontend-ui` + `nextjs-app-router-patterns` + `vercel-react-best-practices` → `tdd` + `testing` + `vitest` + `playwright-best-practices` → `security` + `security-review` + `code-review`.
- **Feature visual / novo tema ou site de barbearia**:
  `design-brief` → `design-system` + `theme-engine` + `custom-design` → `frontend-design` + `tailwind-design-system` + `vercel-composition-patterns` (+ `create-barbershop` / `edit-barbershop-theme` / `generate-barbershop-site`) → `web-design-guidelines` + `agent-browser` / `playwright-best-practices` → `security` + `code-review`.
- **Bug ou regressão complexa**:
  `diagnosing-bugs` → skill da camada afetada → `tdd` + `vitest` / `playwright-best-practices` → `code-review`.
- **Auditoria de PR / pré-release**:
  `code-review` → `tenant-isolation` → `security` + `security-review` → `web-design-guidelines` (se houver UI) → `testing` + `devops`.

## Manutenção das skills externas

As skills instaladas do `skills.sh` ficam registradas em [`skills-lock.json`](../../skills-lock.json).

```powershell
# Verificar atualizações disponíveis
npx --yes skills check

# Atualizar skills externas instaladas
npx --yes skills update

# Carregar guia completo do agent-browser CLI antes de automatizar o navegador
agent-browser skills get core
```
