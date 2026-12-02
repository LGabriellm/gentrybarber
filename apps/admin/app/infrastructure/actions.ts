'use server';

import { isRedirectError } from 'next/dist/client/components/redirect-error';
import { ApiError, apiGet, apiPost } from '@platform/web-kit/server';

function formatInfraError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.userMessage) return err.userMessage;
    if (err.code === 'CONFLICT') return 'Já existe uma operação em andamento ou o estado mudou. Aguarde alguns segundos.';
    if (err.code === 'FORBIDDEN') return 'Operação não permitida para esta sessão.';
    if (err.code === 'INVALID_INPUT') return 'Revise os parâmetros informados.';
    if (err.code === 'NOT_FOUND') return 'Recurso não encontrado.';
  }
  return fallback;
}

export async function triggerVercelRedeployAction(
  project: 'web-public' | 'dashboard' | 'admin',
  reason: string,
  deploymentId?: string,
): Promise<{ ok?: boolean; deployment?: { id: string; url: string; state: string }; error?: string }> {
  try {
    const res = await apiPost<{ ok: boolean; deployment: { id: string; url: string; state: string } }>(
      '/v1/admin/infra/vercel/redeploy',
      { project, reason, ...(deploymentId ? { deploymentId } : {}) },
    );
    return { ok: true, deployment: res.deployment };
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return { error: formatInfraError(err, 'Não foi possível acionar o redeploy na Vercel.') };
  }
}

export async function syncTenantVercelDomainAction(
  tenantId: string,
  domainId: string,
  action: 'add' | 'verify' | 'remove',
): Promise<{ ok?: boolean; verified?: boolean; verification?: { type: string; domain: string; value: string }[]; error?: string }> {
  try {
    const res = await apiPost<{
      ok: boolean;
      verified: boolean;
      verification: { type: string; domain: string; value: string }[];
    }>('/v1/admin/infra/vercel/domains/sync', { tenantId, domainId, action });
    return res;
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return { error: formatInfraError(err, 'Não foi possível sincronizar o domínio com a Vercel.') };
  }
}

export async function restartVpsServiceAction(
  service: 'worker' | 'api',
  reason: string,
): Promise<{ restarted?: boolean; scheduled?: boolean; error?: string }> {
  try {
    const res = await apiPost<{ restarted: boolean; scheduled?: boolean }>(
      '/v1/admin/infra/vps/restart',
      { service, reason },
    );
    return res;
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return { error: formatInfraError(err, 'Não foi possível reiniciar o container na VPS.') };
  }
}

export async function triggerVpsBackupAction(
  reason: string,
): Promise<{ started?: boolean; error?: string }> {
  try {
    const res = await apiPost<{ started: boolean }>('/v1/admin/infra/vps/backup', { reason });
    return res;
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return { error: formatInfraError(err, 'Não foi possível disparar o backup na VPS.') };
  }
}

export async function fetchVpsLogsAction(
  service: 'api' | 'worker' | 'postgres' | 'redis',
  tail = 120,
): Promise<{ lines?: string; error?: string }> {
  try {
    const safeTail = Math.max(10, Math.min(300, Math.floor(tail)));
    const res = await apiGet<{ lines: string }>(
      `/v1/admin/infra/vps/logs?service=${encodeURIComponent(service)}&tail=${safeTail}`,
    );
    return { lines: res.lines };
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return { error: formatInfraError(err, 'Não foi possível consultar os logs do container.') };
  }
}
