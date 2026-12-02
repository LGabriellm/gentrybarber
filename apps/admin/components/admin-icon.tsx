export type AdminIconName =
  | 'overview'
  | 'plans'
  | 'infra'
  | 'shop'
  | 'users'
  | 'subscription'
  | 'paused'
  | 'plus'
  | 'arrow'
  | 'tenant'
  | 'sdk'
  | 'shield'
  | 'alert'
  | 'globe'
  | 'key'
  | 'activity';

export function AdminIcon({ name, size = 18 }: { name: AdminIconName; size?: number }) {
  const paths: Record<AdminIconName, string> = {
    overview: 'M4 4h7v7H4zm9 0h7v4h-7zm0 7h7v9h-7zM4 14h7v6H4z',
    plans: 'M12 3 3 7.5 12 12l9-4.5L12 3ZM3 12l9 4.5 9-4.5M3 16.5 12 21l9-4.5',
    infra: 'M4 5h16v5H4zm0 9h16v5H4zm4-6.5h.01M8 16.5h.01',
    shop: 'M4 10v10h16V10M3 10l2-6h14l2 6M8 20v-6h8v6M3 10c0 2 3 2 4 0 1 2 4 2 5 0 1 2 4 2 5 0 1 2 4 2 4 0',
    users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m18 0v-2a4 4 0 0 0-3-4M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8m8 0a4 4 0 0 1 0 8',
    subscription: 'M4 5h16v14H4zM4 9h16m-12 4h4',
    paused: 'M12 3a9 9 0 1 0 9 9M10 9v6m4-6v6',
    plus: 'M12 5v14M5 12h14',
    arrow: 'M7 17 17 7M8 7h9v9',
    tenant: 'M4 20V9l8-6 8 6v11M9 20v-6h6v6',
    sdk: 'm8 9-4 3 4 3m8-6 4 3-4 3m-5 4 2-14',
    shield: 'M12 3 4 7v5c0 5 3.4 8.5 8 9 4.6-.5 8-4 8-9V7l-8-4Z',
    alert: 'M12 9v4m0 4h.01M10.3 3.9 2.7 17a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
    globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-9 9h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
    key: 'M15 7a4 4 0 1 0-3.8 5.2L4 19v2h3v-2h2v-2h2l1.8-1.8A4 4 0 0 0 15 7Z',
    activity: 'M3 12h4l3-7 4 14 3-7h4',
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
