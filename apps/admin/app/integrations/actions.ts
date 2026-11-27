'use server';
import { revalidatePath } from 'next/cache';
import { isRedirectError } from 'next/dist/client/components/redirect-error';
import { apiDelete, apiPost } from '@platform/web-kit/server';

export interface CreatedKeyResult {
  id: string;
  name: string;
  keyPrefix: string;
  plainKey: string;
  scopes: string[];
  serviceKey: string;
}

export async function createSdkKeyAction(payload: {
  name: string;
  serviceKey: string;
  tenantId: string | null;
  scopes: string[];
  expiresInDays: number | null;
}): Promise<{ data?: CreatedKeyResult; error?: string }> {
  try {
    const data = await apiPost<CreatedKeyResult>('/v1/admin/api-keys', payload);
    revalidatePath('/integrations');
    if (payload.tenantId) revalidatePath(`/tenants/${payload.tenantId}`);
    return { data };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    if (error instanceof Error) {
      if (error.message === 'NOT_FOUND') return { error: 'Barbearia selecionada não encontrada.' };
      if (error.message === 'INVALID_INPUT') return { error: 'Verifique o nome, serviço e selecione ao menos um escopo.' };
    }
    return { error: 'Não foi possível gerar a chave SDK.' };
  }
}

export async function revokeSdkKeyAction(id: string, tenantId?: string | null): Promise<{ ok?: boolean; error?: string }> {
  try {
    await apiDelete<{ success: boolean }>(`/v1/admin/api-keys/${encodeURIComponent(id)}`);
    revalidatePath('/integrations');
    if (tenantId) revalidatePath(`/tenants/${tenantId}`);
    return { ok: true };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return { error: 'Não foi possível revogar a chave SDK.' };
  }
}
