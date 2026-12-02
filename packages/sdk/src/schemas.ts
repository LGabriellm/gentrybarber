import { z } from 'zod';

export const tenantStatusEnum = z.enum(['TRIAL', 'ACTIVE', 'SUSPENDED', 'CANCELED']);

export const handshakeResponseSchema = z.object({
  ok: z.literal(true),
  hub: z.string(),
  serviceKey: z.string(),
  tenantId: z.string().nullable(),
  keyPrefix: z.string(),
  scopes: z.array(z.string()),
  serverTime: z.string(),
});

export const tenantStatusResponseSchema = z.object({
  tenantId: z.string(),
  slug: z.string(),
  name: z.string(),
  status: tenantStatusEnum,
  active: z.boolean(),
  suspended: z.boolean(),
  timezone: z.string(),
  plan: z.object({ key: z.string(), name: z.string() }),
  sitePublished: z.boolean(),
  features: z.array(z.string()),
  updatedAt: z.string(),
});

export const entitlementItemSchema = z.object({
  key: z.string(),
  enabled: z.boolean(),
  limit: z.number().int().nullable(),
  source: z.enum(['plan', 'override', 'none']),
});

export const tenantEntitlementsResponseSchema = z.object({
  tenantId: z.string(),
  slug: z.string(),
  status: tenantStatusEnum,
  entitlements: z.array(entitlementItemSchema),
});

export const publicSiteResponseSchema = z.object({
  themeId: z.string(),
  version: z.number().int(),
  versionId: z.string().optional(),
  title: z.string(),
  canonicalHost: z.string(),
  ogImagePath: z.string().nullable().optional(),
  faviconPath: z.string().nullable().optional(),
  themeContext: z.object({
    tenantId: z.string(),
    themeId: z.string(),
    allowedThemeIds: z.array(z.string()),
    features: z.array(z.string()),
  }),
  data: z.object({
    tenant: z.object({
      id: z.string(),
      name: z.string(),
      slug: z.string(),
      description: z.string(),
      contact: z.object({
        phone: z.string().optional(),
        email: z.string().optional(),
        whatsapp: z.string().optional(),
      }),
      location: z.object({
        id: z.string(),
        address: z.string(),
        city: z.string(),
        state: z.string(),
        timezone: z.string(),
        mapUrl: z.string().optional(),
      }),
    }),
    services: z.array(z.object({
      id: z.string(),
      name: z.string(),
      description: z.string().optional(),
      durationMinutes: z.number().int(),
      priceCents: z.number().int(),
      priceLabel: z.string(),
    })),
    professionals: z.array(z.object({
      id: z.string(),
      name: z.string(),
      specialty: z.string().optional(),
      serviceIds: z.array(z.string()),
    })),
    tokens: z.record(z.string(), z.unknown()).optional(),
    content: z.record(z.string(), z.unknown()).optional(),
    code: z.record(z.string(), z.unknown()).optional(),
    assetBaseUrl: z.string().optional(),
    brandAttribution: z.string().optional(),
    whiteLabel: z.boolean(),
  }),
});

export const catalogResponseSchema = z.object({
  tenant: z.object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    timezone: z.string(),
  }),
  locations: z.array(z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    timezone: z.string(),
    phone: z.string().nullable(),
    address: z.unknown(),
  })),
  services: z.array(z.object({
    id: z.string(),
    locationId: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    durationMinutes: z.number().int(),
    priceCents: z.number().int(),
  })),
  professionals: z.array(z.object({
    id: z.string(),
    locationId: z.string(),
    name: z.string(),
    bio: z.string().nullable(),
    serviceIds: z.array(z.string()),
  })),
});

export const availabilityQuerySchema = z.object({
  locationId: z.string().min(1),
  professionalId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  serviceIds: z.array(z.string().min(1)).min(1),
});

export const availabilityResponseSchema = z.object({
  date: z.string().optional(),
  timezone: z.string(),
  durationMinutes: z.number().int(),
  totalCents: z.number().int(),
  slots: z.array(z.object({
    startsAt: z.string(),
    endsAt: z.string(),
    label: z.string().optional(),
  })),
});

const bookingCustomerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, 'Informe o telefone no formato internacional E.164 (ex: +5511999999999).'),
  email: z.email().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  whatsappOptIn: z.boolean().default(false),
});

const baseBookingInputFields = {
  locationId: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/),
  professionalId: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/),
  serviceIds: z.array(z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/)).min(1).max(10),
  startsAt: z.string().min(1),
  notes: z.string().max(2000).nullable().optional(),
  idempotencyKey: z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/).optional(),
};

export const createBookingInputSchema = z.union([
  z.object({
    ...baseBookingInputFields,
    customer: bookingCustomerSchema,
  }).strict(),
  z.object({
    ...baseBookingInputFields,
    customerName: z.string().trim().min(2).max(120),
    customerPhone: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, 'Informe o telefone no formato internacional E.164 (ex: +5511999999999).'),
    customerEmail: z.email().nullable().optional(),
    whatsappOptIn: z.boolean().default(false),
  }).strict(),
]);

export const bookingResultSchema = z.object({
  id: z.string(),
  status: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  totalCents: z.number().int(),
}).passthrough();

export type HandshakeResponse = z.infer<typeof handshakeResponseSchema>;
export type TenantStatusResponse = z.infer<typeof tenantStatusResponseSchema>;
export type TenantEntitlementsResponse = z.infer<typeof tenantEntitlementsResponseSchema>;
export type PublicSiteResponse = z.infer<typeof publicSiteResponseSchema>;
export type CatalogResponse = z.infer<typeof catalogResponseSchema>;
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;
export type AvailabilityResponse = z.infer<typeof availabilityResponseSchema>;
export type CreateBookingInput = z.infer<typeof createBookingInputSchema>;
export type BookingResult = z.infer<typeof bookingResultSchema>;
