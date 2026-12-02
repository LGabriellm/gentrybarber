'use server';
import { revalidatePath } from 'next/cache';
import { isRedirectError } from 'next/dist/client/components/redirect-error';
import { headers } from 'next/headers';
import { logger } from '@platform/config';
import { featureKeys } from '@platform/types';
import { apiDelete, apiPatch, apiPost, apiPut, buildForwardedIpHeaders } from '@platform/web-kit/server';

const validId = (value: string) => /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const allowedFeatureKeys = new Set<string>(featureKeys);

export async function saveBarbershop(id: string, kind: 'details' | 'location', locationId: string | null, body: unknown): Promise<{ error?: string; saved?: boolean }> {
  if (!validId(id) || (locationId !== null && !validId(locationId)) || !['details', 'location'].includes(kind)) return { error: 'Identificador inválido.' };
  const incoming = await headers();
  const path = `/v1/admin/tenants/${id}${kind === 'location' ? `/locations${locationId ? `/${locationId}` : ''}` : ''}`;
  try {
    const originHeader = incoming.get('origin') || '';
    const response = await fetch(new URL(path, process.env.API_URL || 'http://localhost:4000'), {
      method: kind === 'location' && !locationId ? 'POST' : 'PATCH', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(15000),
      headers: { 'content-type': 'application/json', cookie: incoming.get('cookie') ?? '', origin: originHeader, ...buildForwardedIpHeaders(incoming) },
      body: JSON.stringify(body),
    });
    if (response.ok) {
      revalidatePath(`/tenants/${id}`);
      return { saved: true };
    }
    const messages: Record<number, string> = {
      400: 'Revise os campos. Use um e-mail e um fuso horário válidos e selecione um plano disponível.',
      401: 'Sua sessão expirou. Entre novamente.',
      403: 'A operação não foi permitida. Confira seu acesso e o limite de unidades habilitado no plano.',
      404: 'Barbearia ou unidade não encontrada. Recarregue a página.',
      409: 'Não foi possível salvar: os dados podem ter mudado, o identificador pode estar em uso ou a unidade possui atendimentos futuros. Recarregue antes de tentar novamente.',
      429: 'Muitas solicitações. Aguarde um momento.',
    };
    return { error: messages[response.status] ?? 'Não foi possível confirmar a alteração. Recarregue para conferir os dados.' };
  } catch (err) {
    logger.error('Failed to save barbershop', err, { tenantId: id, locationId, kind });
    return { error: 'A conexão foi interrompida. Recarregue para conferir se a alteração foi salva.' };
  }
}

export async function setTenantStatusAction(id: string, status: 'ACTIVE' | 'SUSPENDED' | 'TRIAL' | 'CANCELED', reason?: string): Promise<{ ok?: boolean; error?: string }> {
  if (!validId(id)) return { error: 'Identificador inválido.' };
  try {
    await apiPost<{ success: boolean }>(`/v1/admin/tenants/${encodeURIComponent(id)}/status`, {
      status,
      ...(reason?.trim() ? { reason: reason.trim() } : {}),
    });
    revalidatePath('/');
    revalidatePath('/tenants');
    revalidatePath(`/tenants/${id}`);
    return { ok: true };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return { error: 'Não foi possível atualizar o status de acesso da barbearia.' };
  }
}

export async function setTenantFeatureOverrideAction(
  tenantId: string,
  featureKey: string,
  payload: { enabled: boolean; limit?: number | null; reason: string },
): Promise<{ ok?: boolean; error?: string }> {
  if (!validId(tenantId) || !allowedFeatureKeys.has(featureKey)) return { error: 'Identificador inválido.' };
  try {
    await apiPut<{ success: boolean }>(
      `/v1/admin/tenants/${encodeURIComponent(tenantId)}/features/${encodeURIComponent(featureKey)}`,
      payload,
    );
    revalidatePath(`/tenants/${tenantId}`);
    return { ok: true };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return { error: 'Informe um motivo (mín. 3 caracteres) para aplicar o override.' };
  }
}

export async function removeTenantFeatureOverrideAction(tenantId: string, featureKey: string): Promise<{ ok?: boolean; error?: string }> {
  if (!validId(tenantId) || !allowedFeatureKeys.has(featureKey)) return { error: 'Identificador inválido.' };
  try {
    await apiDelete<{ success: boolean }>(
      `/v1/admin/tenants/${encodeURIComponent(tenantId)}/features/${encodeURIComponent(featureKey)}`,
    );
    revalidatePath(`/tenants/${tenantId}`);
    return { ok: true };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return { error: 'Não foi possível remover o override.' };
  }
}

export async function addTenantDomainAction(tenantId: string, hostname: string, isPrimary: boolean): Promise<{ ok?: boolean; error?: string }> {
  if (!validId(tenantId)) return { error: 'Identificador inválido.' };
  try {
    await apiPost(`/v1/admin/tenants/${encodeURIComponent(tenantId)}/domains`, { hostname, isPrimary });
    revalidatePath(`/tenants/${tenantId}`);
    return { ok: true };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    if (error instanceof Error && error.message === 'CONFLICT') {
      return { error: 'Este domínio já está cadastrado em outro ambiente.' };
    }
    return { error: 'Informe um domínio próprio válido (ex: www.suabarbearia.com.br).' };
  }
}

export async function updateTenantDomainAction(
  tenantId: string,
  domainId: string,
  body: { status?: 'PENDING' | 'WAITING_DNS' | 'VERIFYING' | 'ACTIVE' | 'FAILED' | 'SUSPENDED'; isPrimary?: boolean },
): Promise<{ ok?: boolean; error?: string }> {
  if (!validId(tenantId) || !validId(domainId)) return { error: 'Identificador inválido.' };
  try {
    await apiPatch(`/v1/admin/tenants/${encodeURIComponent(tenantId)}/domains/${encodeURIComponent(domainId)}`, body);
    revalidatePath(`/tenants/${tenantId}`);
    return { ok: true };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return { error: 'Não foi possível atualizar o domínio.' };
  }
}

export async function deleteTenantDomainAction(tenantId: string, domainId: string): Promise<{ ok?: boolean; error?: string }> {
  if (!validId(tenantId) || !validId(domainId)) return { error: 'Identificador inválido.' };
  try {
    await apiDelete(`/v1/admin/tenants/${encodeURIComponent(tenantId)}/domains/${encodeURIComponent(domainId)}`);
    revalidatePath(`/tenants/${tenantId}`);
    return { ok: true };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return { error: 'Não foi possível remover o domínio.' };
  }
}
