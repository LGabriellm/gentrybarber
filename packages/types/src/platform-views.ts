export interface SetupStatusView {
  locationsCount: number;
  hasActiveServices: boolean;
  activeProfessionalsCount: number;
  soloProfessionalName: string | null;
}

export type WhatsAppNotificationStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'UNKNOWN'
  | 'SENT'
  | 'SKIPPED'
  | 'FAILED';

export interface WhatsAppNotificationView {
  id: string;
  appointmentId: string | null;
  templateKey: string;
  status: WhatsAppNotificationStatus;
  attempts: number;
  scheduledAt: string;
  createdAt: string;
  sentAt: string | null;
  lastError: string | null;
}

export interface AdminTenantView {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
  plan: { name: string };
  memberships: { user: { name: string; email: string } }[];
}

export interface AdminUserView {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  platformRole: string;
  createdAt: string;
}

export interface AdminPlanView {
  id: string;
  key: string;
  name: string;
  description: string | null;
  active: boolean;
  monthlyPriceCents: number;
  setupFeeCents: number;
  customDesignFeeCents: number;
}

export interface AdminPageView<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminRecentAuditView {
  id: string;
  action: string;
  resource: string;
  resourceId: string | null;
  createdAt: string;
  tenant: { name: string; slug: string } | null;
  actor: { name: string; email: string } | null;
}

export interface AdminStatsView {
  tenants: number;
  users: number;
  subscriptions: number;
  totalTenants: number;
  suspendedTenants: number;
  trialTenants?: number;
  canceledTenants?: number;
  verifiedUsers: number;
  publishedSites?: number;
  activeApiKeys?: number;
  estimatedMrrCents?: number;
  recentAudit?: AdminRecentAuditView[];
  infrastructure?: {
    environment: string;
    platformDomain: string;
    companyName: string;
    smtpConfigured: boolean;
    internalProxySigned: boolean;
  };
}
