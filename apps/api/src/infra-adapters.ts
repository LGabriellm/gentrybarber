import { createHmac } from 'node:crypto';
import type { PlatformConfig } from '@platform/config';
import { AccessError } from '@platform/types';

export const vercelProjectKeys = ['web-public', 'dashboard', 'admin'] as const;
export type VercelProjectKey = (typeof vercelProjectKeys)[number];

export const vpsAllServices = ['api', 'worker', 'postgres', 'redis'] as const;
export type VpsServiceName = (typeof vpsAllServices)[number];

export const vpsRestartableServices = ['worker', 'api'] as const;
export type VpsRestartableService = (typeof vpsRestartableServices)[number];

export interface VercelDeploymentSummary {
  id: string;
  url: string;
  state: string;
  target: string | null;
  createdAt: number;
  commitSha: string | null;
  commitMessage: string | null;
  branch: string | null;
}

export interface VercelDomainSummary {
  name: string;
  verified: boolean;
  misconfigured?: boolean;
  verification?: { type: string; domain: string; value: string }[];
}

export interface VercelEnvMetadata {
  id: string;
  key: string;
  target: string[];
  type: string;
  updatedAt: number | null;
}

export interface VercelProjectOverview {
  key: VercelProjectKey;
  projectId: string | null;
  configured: boolean;
  error?: string;
  deployments: VercelDeploymentSummary[];
  domains: VercelDomainSummary[];
  envVars: VercelEnvMetadata[];
}

export interface VpsContainerStatus {
  service: string;
  state: string;
  health: string;
  statusText: string;
  imageId: string | null;
  memoryUsage: string | null;
  cpuPercent: string | null;
}

export interface VpsStatusOverview {
  configured: boolean;
  reachable: boolean;
  error?: string;
  releaseId?: string | null;
  hostname?: string | null;
  uptimeSeconds?: number | null;
  diskUsedPercent?: number | null;
  memoryUsedPercent?: number | null;
  lastBackup?: { filename: string; sizeBytes: number; modifiedAt: string } | null;
  containers: VpsContainerStatus[];
}

export interface HostingerVmOverview {
  configured: boolean;
  reachable: boolean;
  error?: string;
  vmId?: string;
  hostname?: string | null;
  state?: string | null;
  plan?: string | null;
  cpus?: number | null;
  memoryMb?: number | null;
  diskGb?: number | null;
  ipv4?: string | null;
  datacenter?: string | null;
}

const LOG_SECRET_PATTERNS = [
  /(authorization\s*[:=]\s*bearer\s+)[^\s"']+/gi,
  /(cookie\s*[:=]\s*)[^\r\n]+/gi,
  /(set-cookie\s*[:=]\s*)[^\r\n]+/gi,
  /ghk_live_[a-zA-Z0-9_]+/g,
  /((?:password|secret|token|api[_-]?key)\s*[:=]\s*["']?)[^\s"',;]+/gi,
];

export function redactInfraLogs(raw: string): string {
  let clean = raw;
  for (const pattern of LOG_SECRET_PATTERNS) {
    clean = clean.replace(pattern, (...args: unknown[]) => {
      const prefix = typeof args[1] === 'string' ? args[1] : undefined;
      return prefix ? `${prefix}[REDACTED]` : '[REDACTED]';
    });
  }
  return clean;
}

function isAllowedVpsAgentUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === '127.0.0.1'
      || host === 'localhost'
      || host === 'host.docker.internal'
      || /^172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)
      || /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
      || /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)
    );
  } catch {
    return false;
  }
}

export class VercelInfraAdapter {
  private readonly projectIds: Record<VercelProjectKey, string | null>;

  constructor(
    private readonly config: PlatformConfig,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.projectIds = {
      'web-public': config.VERCEL_PROJECT_WEB_PUBLIC ?? null,
      dashboard: config.VERCEL_PROJECT_DASHBOARD ?? null,
      admin: config.VERCEL_PROJECT_ADMIN ?? null,
    };
  }

  get configured(): boolean {
    return Boolean(this.config.VERCEL_API_TOKEN);
  }

  private resolveProjectId(key: VercelProjectKey): string {
    const projectId = this.projectIds[key];
    if (!this.config.VERCEL_API_TOKEN || !projectId) {
      throw new AccessError('CONFLICT', `Integração Vercel não configurada para o projeto ${key}.`);
    }
    return projectId;
  }

  private buildUrl(pathname: string, extraParams: Record<string, string> = {}): URL {
    const url = new URL(pathname, 'https://api.vercel.com');
    if (this.config.VERCEL_TEAM_ID) url.searchParams.set('teamId', this.config.VERCEL_TEAM_ID);
    for (const [k, v] of Object.entries(extraParams)) url.searchParams.set(k, v);
    return url;
  }

  private async requestJson<T>(method: 'GET' | 'POST' | 'DELETE', pathname: string, options: { params?: Record<string, string>; body?: unknown } = {}): Promise<T> {
    if (!this.config.VERCEL_API_TOKEN) {
      throw new AccessError('CONFLICT', 'VERCEL_API_TOKEN não configurado na API.');
    }
    const response = await this.fetcher(this.buildUrl(pathname, options.params), {
      method,
      headers: {
        Authorization: `Bearer ${this.config.VERCEL_API_TOKEN}`,
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    let payload: unknown = null;
    try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
    if (!response.ok) {
      const msg = (payload as { error?: { message?: string } } | null)?.error?.message ?? `Vercel API HTTP ${response.status}`;
      throw new AccessError('CONFLICT', msg);
    }
    return payload as T;
  }

  async getOverview(): Promise<{ configured: boolean; projects: VercelProjectOverview[] }> {
    if (!this.configured) {
      return {
        configured: false,
        projects: vercelProjectKeys.map(key => ({
          key,
          projectId: this.projectIds[key],
          configured: false,
          deployments: [],
          domains: [],
          envVars: [],
        })),
      };
    }

    const projects = await Promise.all(
      vercelProjectKeys.map(async (key): Promise<VercelProjectOverview> => {
        const projectId = this.projectIds[key];
        if (!projectId) {
          return { key, projectId: null, configured: false, deployments: [], domains: [], envVars: [] };
        }
        try {
          const [depRes, domRes, envRes] = await Promise.all([
            this.requestJson<{ deployments?: Array<Record<string, unknown>> }>('GET', '/v6/deployments', {
              params: { projectId, limit: '5' },
            }),
            this.requestJson<{ domains?: Array<Record<string, unknown>> }>('GET', `/v9/projects/${encodeURIComponent(projectId)}/domains`),
            this.requestJson<{ envs?: Array<Record<string, unknown>> }>('GET', `/v9/projects/${encodeURIComponent(projectId)}/env`),
          ]);

          const deployments: VercelDeploymentSummary[] = (depRes.deployments ?? []).map(item => {
            const meta = (item.meta ?? {}) as Record<string, unknown>;
            return {
              id: String(item.uid ?? item.id ?? ''),
              url: String(item.url ?? ''),
              state: String(item.state ?? item.readyState ?? 'UNKNOWN'),
              target: typeof item.target === 'string' ? item.target : null,
              createdAt: Number(item.created ?? item.createdAt ?? 0),
              commitSha: typeof meta.githubCommitSha === 'string' ? meta.githubCommitSha.slice(0, 12) : null,
              commitMessage: typeof meta.githubCommitMessage === 'string' ? meta.githubCommitMessage.slice(0, 120) : null,
              branch: typeof meta.githubCommitRef === 'string' ? meta.githubCommitRef : null,
            };
          });

          const domains: VercelDomainSummary[] = (domRes.domains ?? []).map(item => ({
            name: String(item.name ?? ''),
            verified: Boolean(item.verified),
            verification: Array.isArray(item.verification)
              ? item.verification.map((v: Record<string, unknown>) => ({
                  type: String(v.type ?? ''),
                  domain: String(v.domain ?? ''),
                  value: String(v.value ?? ''),
                }))
              : undefined,
          }));

          // Security: NEVER serialize env var values to the Admin UI — metadata only.
          const envVars: VercelEnvMetadata[] = (envRes.envs ?? []).map(item => ({
            id: String(item.id ?? ''),
            key: String(item.key ?? ''),
            target: Array.isArray(item.target) ? item.target.map(String) : [],
            type: String(item.type ?? 'encrypted'),
            updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : null,
          }));

          return { key, projectId, configured: true, deployments, domains, envVars };
        } catch (err) {
          return {
            key,
            projectId,
            configured: true,
            error: err instanceof Error ? err.message : 'Falha ao consultar Vercel.',
            deployments: [],
            domains: [],
            envVars: [],
          };
        }
      }),
    );

    return { configured: true, projects };
  }

  async triggerRedeploy(projectKey: VercelProjectKey, deploymentId?: string): Promise<{ id: string; url: string; state: string }> {
    const projectId = this.resolveProjectId(projectKey);
    const list = await this.requestJson<{ deployments?: Array<Record<string, unknown>> }>('GET', '/v6/deployments', {
      params: { projectId, limit: '10' },
    });
    const deployments = list.deployments ?? [];
    const targetDeployment = deploymentId
      ? deployments.find(d => String(d.uid ?? d.id) === deploymentId)
      : deployments.find(d => d.target === 'production' && (d.state === 'READY' || d.readyState === 'READY')) ?? deployments[0];

    if (!targetDeployment) {
      throw new AccessError('NOT_FOUND', 'Nenhum deployment elegível encontrado neste projeto Vercel.');
    }

    const sourceId = String(targetDeployment.uid ?? targetDeployment.id);
    const projectName = String(targetDeployment.name ?? projectKey);
    const created = await this.requestJson<Record<string, unknown>>('POST', '/v13/deployments', {
      body: {
        name: projectName,
        deploymentId: sourceId,
        target: 'production',
      },
    });
    return {
      id: String(created.id ?? created.uid ?? ''),
      url: String(created.url ?? ''),
      state: String(created.readyState ?? created.status ?? 'QUEUED'),
    };
  }

  async syncWebPublicDomain(
    hostname: string,
    action: 'add' | 'verify' | 'remove',
  ): Promise<{ hostname: string; verified: boolean; verification: { type: string; domain: string; value: string }[] }> {
    const projectId = this.resolveProjectId('web-public');
    if (action === 'remove') {
      await this.requestJson('DELETE', `/v9/projects/${encodeURIComponent(projectId)}/domains/${encodeURIComponent(hostname)}`);
      return { hostname, verified: false, verification: [] };
    }
    const payload = action === 'add'
      ? await this.requestJson<Record<string, unknown>>('POST', `/v10/projects/${encodeURIComponent(projectId)}/domains`, {
          body: { name: hostname },
        })
      : await this.requestJson<Record<string, unknown>>('POST', `/v9/projects/${encodeURIComponent(projectId)}/domains/${encodeURIComponent(hostname)}/verify`);

    const verification = Array.isArray(payload.verification)
      ? payload.verification.map((item: Record<string, unknown>) => ({
          type: String(item.type ?? ''),
          domain: String(item.domain ?? ''),
          value: String(item.value ?? ''),
        }))
      : [];

    return {
      hostname,
      verified: Boolean(payload.verified),
      verification,
    };
  }
}

export class VpsInfraAdapter {
  constructor(
    private readonly config: PlatformConfig,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  get configured(): boolean {
    return Boolean(
      this.config.VPS_AGENT_URL
      && this.config.VPS_AGENT_SECRET
      && this.config.VPS_AGENT_SECRET.length >= 32
      && isAllowedVpsAgentUrl(this.config.VPS_AGENT_URL),
    );
  }

  private sign(method: string, pathWithQuery: string, rawBody: string, nowMs = Date.now()) {
    const ts = String(Math.floor(nowMs / 1000));
    const sig = createHmac('sha256', this.config.VPS_AGENT_SECRET!)
      .update(`${ts}:${method}:${pathWithQuery}:${rawBody}`)
      .digest('hex');
    return { 'x-vps-agent-ts': ts, 'x-vps-agent-sig': sig };
  }

  private async request<T>(method: 'GET' | 'POST', pathWithQuery: string, body?: unknown): Promise<T> {
    if (!this.configured) {
      throw new AccessError('CONFLICT', 'VPS Infra Agent não configurado (defina VPS_AGENT_URL local/privado e VPS_AGENT_SECRET >= 32 chars).');
    }
    const rawBody = body !== undefined ? JSON.stringify(body) : '';
    const url = new URL(pathWithQuery, this.config.VPS_AGENT_URL!);
    const response = await this.fetcher(url, {
      method,
      headers: {
        ...this.sign(method, `${url.pathname}${url.search}`, rawBody),
        ...(rawBody ? { 'content-type': 'application/json' } : {}),
      },
      ...(rawBody ? { body: rawBody } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    let payload: unknown = null;
    try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
    if (!response.ok) {
      const msg = (payload as { error?: string } | null)?.error ?? `VPS Agent HTTP ${response.status}`;
      throw new AccessError('CONFLICT', msg);
    }
    return payload as T;
  }

  async getStatus(): Promise<VpsStatusOverview> {
    if (!this.configured) {
      return { configured: false, reachable: false, containers: [] };
    }
    try {
      const data = await this.request<Omit<VpsStatusOverview, 'configured' | 'reachable'>>('GET', '/status');
      return {
        configured: true,
        reachable: true,
        releaseId: data.releaseId ?? null,
        hostname: data.hostname ?? null,
        uptimeSeconds: data.uptimeSeconds ?? null,
        diskUsedPercent: data.diskUsedPercent ?? null,
        memoryUsedPercent: data.memoryUsedPercent ?? null,
        lastBackup: data.lastBackup ?? null,
        containers: Array.isArray(data.containers) ? data.containers : [],
      };
    } catch (err) {
      return {
        configured: true,
        reachable: false,
        error: err instanceof Error ? err.message : 'VPS Agent inacessível.',
        containers: [],
      };
    }
  }

  async getLogs(service: VpsServiceName, tail: number): Promise<{ service: VpsServiceName; tail: number; lines: string }> {
    const safeTail = Math.max(10, Math.min(300, Math.floor(tail)));
    const data = await this.request<{ lines?: string }>('GET', `/logs/${encodeURIComponent(service)}?tail=${safeTail}`);
    const raw = typeof data.lines === 'string' ? data.lines.slice(0, 128 * 1024) : '';
    return { service, tail: safeTail, lines: redactInfraLogs(raw) };
  }

  async restartService(service: VpsRestartableService): Promise<{ restarted: true; service: VpsRestartableService; scheduled?: boolean }> {
    return this.request('POST', `/restart/${encodeURIComponent(service)}`, {});
  }

  async triggerBackup(): Promise<{ started: true; output?: string }> {
    return this.request('POST', '/backup', {});
  }
}

export class HostingerInfraAdapter {
  constructor(
    private readonly config: PlatformConfig,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  get configured(): boolean {
    return Boolean(this.config.HOSTINGER_API_TOKEN && this.config.HOSTINGER_VM_ID);
  }

  async getVmOverview(): Promise<HostingerVmOverview> {
    if (!this.configured) {
      return { configured: false, reachable: false };
    }
    const vmId = this.config.HOSTINGER_VM_ID!;
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(vmId)) {
      return { configured: true, reachable: false, error: 'HOSTINGER_VM_ID inválido.' };
    }
    try {
      const response = await this.fetcher(
        `https://developers.hostinger.com/api/vps/v1/virtual-machines/${encodeURIComponent(vmId)}`,
        {
          headers: { Authorization: `Bearer ${this.config.HOSTINGER_API_TOKEN!}` },
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok) {
        return { configured: true, reachable: false, vmId, error: `Hostinger API HTTP ${response.status}` };
      }
      const data = await response.json() as Record<string, unknown>;
      const ipv4List = Array.isArray(data.ipv4) ? data.ipv4 : [];
      const firstIpv4 = ipv4List[0] && typeof ipv4List[0] === 'object'
        ? String((ipv4List[0] as Record<string, unknown>).address ?? '')
        : null;
      return {
        configured: true,
        reachable: true,
        vmId,
        hostname: typeof data.hostname === 'string' ? data.hostname : null,
        state: typeof data.state === 'string' ? data.state : null,
        plan: typeof data.plan === 'string' ? data.plan : null,
        cpus: typeof data.cpus === 'number' ? data.cpus : null,
        memoryMb: typeof data.memory === 'number' ? data.memory : null,
        diskGb: typeof data.disk === 'number' ? Math.round(data.disk / 1024) : null,
        ipv4: firstIpv4,
        datacenter: typeof data.data_center_id === 'number' || typeof data.data_center_id === 'string'
          ? String(data.data_center_id)
          : null,
      };
    } catch (err) {
      return {
        configured: true,
        reachable: false,
        vmId,
        error: err instanceof Error ? err.message : 'Hostinger API inacessível.',
      };
    }
  }
}
