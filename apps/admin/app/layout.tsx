import { companyName } from '@platform/config';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@platform/web-kit/styles.css';

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: `${companyName()} · Administração Global`,
    description: 'Controle central de serviços, clientes, planos e sites da GentryHub.',
    robots: { index: false, follow: false },
  };
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };
export default function RootLayout({ children }: { children: ReactNode }) { return <html lang="pt-BR"><body>{children}</body></html>; }
