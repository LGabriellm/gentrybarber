import { companyName, platformName } from '@platform/config';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@platform/web-kit/styles.css';
import '../components/dashboard-mobile.css';

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: `${companyName()} · Painel ${platformName()}`,
    description: 'Painel de serviços contratados na plataforma GentryHub.',
    robots: { index: false, follow: false },
  };
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };
export default function RootLayout({ children }: { children: ReactNode }) { return <html lang="pt-BR"><body>{children}</body></html>; }
