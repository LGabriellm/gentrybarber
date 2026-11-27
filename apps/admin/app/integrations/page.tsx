import { apiGet } from '@platform/web-kit/server';
import { AdminLayout } from '../../components/admin-layout';
import type { AdminPage, AdminTenant } from '../../components/admin-data';
import { SdkManager, type ApiKeyItem } from './client';

export const dynamic = 'force-dynamic';

interface ApiKeysResponse {
  availableScopes: string[];
  items: ApiKeyItem[];
}

export default async function IntegrationsPage() {
  const [keysRes, tenantsRes] = await Promise.all([
    apiGet<ApiKeysResponse>('/v1/admin/api-keys'),
    apiGet<AdminPage<AdminTenant>>('/v1/admin/tenants'),
  ]);

  const platformDomain = process.env.PLATFORM_DOMAIN?.trim() || 'gentryhub.com.br';
  const apiBaseUrl = platformDomain === 'localhost' ? 'http://localhost:4000' : `https://api.${platformDomain}`;

  return (
    <AdminLayout
      activeTab="integrations"
      title="SDK & Serviços"
      description="Emita chaves com menor privilégio, conecte serviços ao Kill Switch central e integre sites externos com @gentryhub/sdk."
    >
      <SdkManager
        initialKeys={keysRes.items}
        tenants={tenantsRes.items.map(t => ({ id: t.id, name: t.name, slug: t.slug }))}
        availableScopes={keysRes.availableScopes}
        apiBaseUrl={apiBaseUrl}
      />
    </AdminLayout>
  );
}
