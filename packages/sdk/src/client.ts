import { requestJson } from './http';
import {
  availabilityQuerySchema,
  availabilityResponseSchema,
  bookingResultSchema,
  catalogResponseSchema,
  createBookingInputSchema,
  handshakeResponseSchema,
  publicSiteResponseSchema,
  tenantEntitlementsResponseSchema,
  tenantStatusResponseSchema,
  type AvailabilityQuery,
  type AvailabilityResponse,
  type BookingResult,
  type CatalogResponse,
  type CreateBookingInput,
  type HandshakeResponse,
  type PublicSiteResponse,
  type TenantEntitlementsResponse,
  type TenantStatusResponse,
} from './schemas';

export interface GentryHubClientConfig {
  /** Base URL of the GentryHub API (e.g. "https://api.gentryhub.com.br"). */
  apiUrl: string;
  /** GentryHub SDK API Key (format: "ghk_live_..."). Keep server-side only. */
  apiKey: string;
  /** Request timeout in milliseconds (default: 10000). */
  timeoutMs?: number;
  /** Optional custom fetch implementation (useful for testing or Next.js extensions). */
  fetchImpl?: typeof fetch;
}

export interface GentryHubClient {
  handshake(): Promise<HandshakeResponse>;
  getTenantStatus(slug: string): Promise<TenantStatusResponse>;
  isTenantActive(slug: string): Promise<boolean>;
  getEntitlements(slug: string): Promise<TenantEntitlementsResponse>;
  hasFeature(slug: string, featureKey: string): Promise<boolean>;
  getSite(hostname: string): Promise<PublicSiteResponse>;
  getCatalog(slug: string): Promise<CatalogResponse>;
  getAvailability(slug: string, query: AvailabilityQuery): Promise<AvailabilityResponse>;
  createBooking(slug: string, input: CreateBookingInput): Promise<BookingResult>;
}

/** Creates a strongly-typed GentryHub SDK client for services and external websites. */
export function createGentryHubClient(config: GentryHubClientConfig): GentryHubClient {
  const baseUrl = config.apiUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error('GentryHub SDK: apiUrl must start with http:// or https://');
  }
  const apiKey = config.apiKey.trim();
  if (!apiKey.startsWith('ghk_')) {
    throw new Error('GentryHub SDK: apiKey must be a valid GentryHub key (prefix ghk_)');
  }

  const authHeaders = {
    Authorization: `Bearer ${apiKey}`,
    'X-GentryHub-Api-Key': apiKey,
  };

  const urlFor = (path: string) => `${baseUrl}${path}`;

  return {
    handshake() {
      return requestJson({
        url: urlFor('/v1/sdk/handshake'),
        headers: authHeaders,
        schema: handshakeResponseSchema,
        timeoutMs: config.timeoutMs,
        fetchImpl: config.fetchImpl,
      });
    },

    getTenantStatus(slug: string) {
      return requestJson({
        url: urlFor(`/v1/sdk/tenants/${encodeURIComponent(slug)}/status`),
        headers: authHeaders,
        schema: tenantStatusResponseSchema,
        timeoutMs: config.timeoutMs,
        fetchImpl: config.fetchImpl,
      });
    },

    async isTenantActive(slug: string) {
      const status = await this.getTenantStatus(slug);
      return status.active;
    },

    getEntitlements(slug: string) {
      return requestJson({
        url: urlFor(`/v1/sdk/tenants/${encodeURIComponent(slug)}/entitlements`),
        headers: authHeaders,
        schema: tenantEntitlementsResponseSchema,
        timeoutMs: config.timeoutMs,
        fetchImpl: config.fetchImpl,
      });
    },

    async hasFeature(slug: string, featureKey: string) {
      const result = await this.getEntitlements(slug);
      return result.entitlements.some(item => item.key === featureKey && item.enabled);
    },

    getSite(hostname: string) {
      const params = new URLSearchParams({ hostname: hostname.trim().toLowerCase() });
      return requestJson({
        url: urlFor(`/v1/sdk/site?${params.toString()}`),
        headers: authHeaders,
        schema: publicSiteResponseSchema,
        timeoutMs: config.timeoutMs,
        fetchImpl: config.fetchImpl,
      });
    },

    getCatalog(slug: string) {
      return requestJson({
        url: urlFor(`/v1/sdk/tenants/${encodeURIComponent(slug)}/catalog`),
        headers: authHeaders,
        schema: catalogResponseSchema,
        timeoutMs: config.timeoutMs,
        fetchImpl: config.fetchImpl,
      });
    },

    getAvailability(slug: string, query: AvailabilityQuery) {
      const parsed = availabilityQuerySchema.parse(query);
      const params = new URLSearchParams({
        locationId: parsed.locationId,
        professionalId: parsed.professionalId,
        date: parsed.date,
        serviceIds: parsed.serviceIds.join(','),
      });
      return requestJson({
        url: urlFor(`/v1/sdk/tenants/${encodeURIComponent(slug)}/availability?${params.toString()}`),
        headers: authHeaders,
        schema: availabilityResponseSchema,
        timeoutMs: config.timeoutMs,
        fetchImpl: config.fetchImpl,
      });
    },

    createBooking(slug: string, input: CreateBookingInput) {
      const parsed = createBookingInputSchema.parse(input);
      const idempotencyKey = parsed.idempotencyKey ?? crypto.randomUUID();
      const customer = 'customer' in parsed
        ? {
            name: parsed.customer.name,
            phone: parsed.customer.phone,
            email: parsed.customer.email ?? null,
            notes: parsed.customer.notes ?? null,
            whatsappOptIn: parsed.customer.whatsappOptIn,
          }
        : {
            name: parsed.customerName,
            phone: parsed.customerPhone,
            email: parsed.customerEmail ?? null,
            notes: null,
            whatsappOptIn: parsed.whatsappOptIn,
          };
      const payload = {
        locationId: parsed.locationId,
        professionalId: parsed.professionalId,
        serviceIds: parsed.serviceIds,
        startsAt: parsed.startsAt,
        notes: parsed.notes ?? null,
        idempotencyKey,
        customer,
      };
      return requestJson({
        url: urlFor(`/v1/sdk/tenants/${encodeURIComponent(slug)}/bookings`),
        method: 'POST',
        headers: authHeaders,
        body: payload,
        schema: bookingResultSchema,
        timeoutMs: config.timeoutMs,
        fetchImpl: config.fetchImpl,
      });
    },
  };
}
