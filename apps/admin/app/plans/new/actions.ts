'use server';
import { isRedirectError } from 'next/dist/client/components/redirect-error';
import { apiPost } from '@platform/web-kit/server';
import { revalidatePath } from 'next/cache';

export async function createPlanAction(formData: FormData) {
  try {
    const key = String(formData.get('key') ?? '').trim();
    const name = String(formData.get('name') ?? '').trim();
    const rawDescription = String(formData.get('description') ?? '').trim();
    const rawBasePlanId = String(formData.get('basePlanId') ?? '').trim();
    const payload = {
      key,
      name,
      ...(rawDescription ? { description: rawDescription } : {}),
      monthlyPriceCents: Number.parseInt(String(formData.get('monthlyPriceCents') ?? ''), 10),
      setupFeeCents: Number.parseInt(String(formData.get('setupFeeCents') ?? ''), 10),
      customDesignFeeCents: Number.parseInt(String(formData.get('customDesignFeeCents') ?? ''), 10),
      ...(rawBasePlanId ? { basePlanId: rawBasePlanId } : {}),
    };
    const result = await apiPost<{ id: string; key: string }>('/v1/admin/plans', payload);
    revalidatePath('/plans');
    return { key: result.key };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    if (error instanceof Error) {
      if (error.message === 'CONFLICT') return { error: 'Este identificador de plano já existe.' };
      if (error.message === 'INVALID_INPUT') return { error: 'Preencha os dados corretamente.' };
    }
    return { error: 'Ocorreu um erro ao criar o plano.' };
  }
}
