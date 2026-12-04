import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@platform/database';
import type { TenantContext } from '@platform/types';
import { BookingService } from './booking';

function makeContext(overrides: Partial<TenantContext> = {}): TenantContext {
  return {
    userId: 'user_staff_1',
    membershipId: 'mem_1',
    role: 'OWNER',
    permissions: ['customers.read', 'customers.update', 'appointments.manage_all'],
    tenant: {
      id: 'tenant_a',
      slug: 'barbearia-a',
      name: 'Barbearia A',
      status: 'ACTIVE',
      planId: 'plan_1',
    },
    ...overrides,
  };
}

describe('BookingService customer list & detail', () => {
  it('normalizes masked phone search queries, applies whatsapp/sort filters, and returns tenant summary counts', async () => {
    const createdAt = new Date('2026-11-10T12:00:00.000Z');
    const optedInAt = new Date('2026-11-11T15:00:00.000Z');
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'cust_1',
        name: 'Carlos Silva',
        phone: '+5511999998888',
        email: 'carlos@example.test',
        notes: 'Prefere degradê',
        version: 2,
        whatsappOptInAt: optedInAt,
        createdAt,
        _count: { appointments: 4 },
      },
    ]);
    const count = vi.fn()
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(7);

    const db = {
      customer: { findMany, count },
    } as unknown as PrismaClient;

    const service = new BookingService(db, () => new Date('2026-12-04T12:00:00.000Z'));
    const result = await service.listCustomers(makeContext(), {
      q: '(11) 99999-8888',
      page: 1,
      whatsapp: 'opted_in',
      sort: 'recent',
    });

    expect(result).toEqual({
      items: [
        {
          id: 'cust_1',
          name: 'Carlos Silva',
          phone: '+5511999998888',
          email: 'carlos@example.test',
          notes: 'Prefere degradê',
          version: 2,
          whatsappOptInAt: optedInAt.toISOString(),
          createdAt: createdAt.toISOString(),
          appointmentCount: 4,
        },
      ],
      page: 1,
      hasMore: false,
      summary: { total: 10, optedIn: 7, optedOut: 3 },
    });

    const queryArgs = findMany.mock.calls[0]?.[0] as {
      where: { tenantId: string; whatsappOptInAt?: unknown; OR?: unknown[] };
      orderBy: unknown[];
    };
    expect(queryArgs.where.tenantId).toBe('tenant_a');
    expect(queryArgs.where.whatsappOptInAt).toEqual({ not: null });
    expect(queryArgs.where.OR).toContainEqual({ phone: { contains: '11999998888' } });
    expect(queryArgs.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
  });

  it('scopes listCustomers and getCustomer to the professional for BARBER users without appointments.manage_all', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const db = {
      customer: { findFirst },
    } as unknown as PrismaClient;

    const barberContext = makeContext({
      userId: 'user_barber_1',
      role: 'BARBER',
      permissions: ['customers.read'],
    });

    const service = new BookingService(db);
    await expect(service.getCustomer(barberContext, 'cust_other')).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const where = findFirst.mock.calls[0]?.[0]?.where as Record<string, unknown>;
    expect(where).toEqual({
      tenantId: 'tenant_a',
      id: 'cust_other',
      appointments: { some: { tenantId: 'tenant_a', professional: { userId: 'user_barber_1' } } },
    });
  });

  it('returns complete customer detail with appointment metrics, WhatsApp delivery status, and redacted LGPD consent history', async () => {
    const now = new Date('2026-12-04T12:00:00.000Z');
    const createdAt = new Date('2026-10-01T10:00:00.000Z');
    const updatedAt = new Date('2026-12-01T10:00:00.000Z');
    const optedInAt = new Date('2026-12-01T10:00:00.000Z');
    const pastVisit = new Date('2026-11-20T15:00:00.000Z');
    const nextVisit = new Date('2026-12-10T15:00:00.000Z');
    const sentAt = new Date('2026-12-01T10:01:00.000Z');

    const db = {
      customer: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'cust_1',
          name: 'João Pereira',
          phone: '+5511988887777',
          email: 'joao@example.test',
          notes: 'Barba com navalha',
          version: 3,
          whatsappOptInAt: optedInAt,
          createdAt,
          updatedAt,
          _count: { appointments: 3 },
        }),
      },
      appointment: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'apt_2',
            locationId: 'loc_1',
            professionalId: 'prof_1',
            status: 'CONFIRMED',
            startsAt: nextVisit,
            endsAt: new Date(nextVisit.getTime() + 30 * 60_000),
            totalCents: 6500,
            notes: null,
            location: { name: 'Unidade Centro', timezone: 'America/Sao_Paulo' },
            professional: { name: 'Rafael' },
            services: [{ serviceId: 'svc_1', name: 'Corte', durationMinutes: 30, priceCents: 6500 }],
            notifications: [{ status: 'SENT', sentAt, lastError: null }],
          },
        ]),
        groupBy: vi.fn().mockResolvedValue([
          { status: 'COMPLETED', _count: { _all: 2 }, _sum: { totalCents: 12000 } },
          { status: 'CONFIRMED', _count: { _all: 1 }, _sum: { totalCents: 6500 } },
          { status: 'NO_SHOW', _count: { _all: 1 }, _sum: { totalCents: 5000 } },
        ]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn()
          .mockResolvedValueOnce({ startsAt: pastVisit })
          .mockResolvedValueOnce({ startsAt: nextVisit }),
      },
      auditLog: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'aud_2', action: 'customer.whatsapp_opted_in', actorUserId: null, createdAt: optedInAt },
          { id: 'aud_1', action: 'customer.created', actorUserId: 'user_staff_1', createdAt },
        ]),
      },
    } as unknown as PrismaClient;

    const service = new BookingService(db, () => now);
    const detail = await service.getCustomer(makeContext(), 'cust_1');

    expect(detail.stats).toEqual({
      totalAppointments: 4,
      completedAppointments: 2,
      upcomingAppointments: 1,
      canceledAppointments: 0,
      noShowAppointments: 1,
      totalSpentCents: 12000,
      lastVisitAt: pastVisit.toISOString(),
      nextAppointmentAt: nextVisit.toISOString(),
    });
    expect(detail.appointments).toEqual([
      expect.objectContaining({
        id: 'apt_2',
        locationName: 'Unidade Centro',
        professionalName: 'Rafael',
        whatsappStatus: 'SENT',
        whatsappSentAt: sentAt.toISOString(),
        whatsappError: null,
      }),
    ]);
    expect(detail.consentHistory).toEqual([
      { id: 'aud_2', action: 'customer.whatsapp_opted_in', source: 'public_otp', createdAt: optedInAt.toISOString() },
      { id: 'aud_1', action: 'customer.created', source: 'staff', createdAt: createdAt.toISOString() },
    ]);
    expect(JSON.stringify(detail)).not.toContain('user_staff_1');
  });
});
