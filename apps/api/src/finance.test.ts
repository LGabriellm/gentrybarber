import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@platform/database';
import { FinanceService, monthBounds } from './finance';

describe('FinanceService monthBounds', () => {
  it('computes exact midnight start and next-month upper bound without dropping 00:00:00.000 appointments', () => {
    const { today, monthStart, nextMonthStart } = monthBounds(new Date('2026-09-26T12:34:56.123Z'), 'America/Sao_Paulo');
    expect(today).toBe('2026-09-26');
    // 2026-09-01 00:00:00.000 America/Sao_Paulo (UTC-3) === 2026-09-01T03:00:00.000Z
    expect(monthStart.toISOString()).toBe('2026-09-01T03:00:00.000Z');
    // 2026-10-01 00:00:00.000 America/Sao_Paulo (UTC-3) === 2026-10-01T03:00:00.000Z
    expect(nextMonthStart.toISOString()).toBe('2026-10-01T03:00:00.000Z');
  });

  it('handles December -> January year rollover accurately', () => {
    const { today, monthStart, nextMonthStart } = monthBounds(new Date('2026-12-31T23:00:00.000Z'), 'America/Sao_Paulo');
    expect(today).toBe('2026-12-31');
    expect(monthStart.toISOString()).toBe('2026-12-01T03:00:00.000Z');
    expect(nextMonthStart.toISOString()).toBe('2027-01-01T03:00:00.000Z');
  });

  it('rejects invalid IANA timezones with INVALID_INPUT', () => {
    expect(() => monthBounds(new Date('2026-09-26T12:00:00.000Z'), 'Invalid/Timezone')).toThrow('INVALID_INPUT');
  });

  it('supports explicit YYYY-MM month selection and rejects invalid month strings', () => {
    const feb = monthBounds(new Date('2026-09-26T12:00:00.000Z'), 'America/Sao_Paulo', '2026-02');
    expect(feb.monthKey).toBe('2026-02');
    expect(feb.monthStart.toISOString()).toBe('2026-02-01T03:00:00.000Z');
    expect(feb.nextMonthStart.toISOString()).toBe('2026-03-01T03:00:00.000Z');
    expect(() => monthBounds(new Date('2026-09-26T12:00:00.000Z'), 'America/Sao_Paulo', '2026-13')).toThrow('INVALID_INPUT');
  });

  it('aggregates monthly/daily revenue, professionals, and top services purely via SQL', async () => {
    const aggregate = vi.fn()
      .mockResolvedValueOnce({ _sum: { totalCents: 125_000 }, _count: { _all: 25 } })
      .mockResolvedValueOnce({ _sum: { totalCents: 15_000 }, _count: { _all: 3 } });
    const apptGroupBy = vi.fn().mockResolvedValue([
      { professionalId: 'p2', _sum: { totalCents: 80_000 } },
      { professionalId: 'p1', _sum: { totalCents: 45_000 } },
    ]);
    const serviceGroupBy = vi.fn().mockResolvedValue([
      { serviceId: 's1', name: 'Corte', _count: { _all: 15 }, _sum: { priceCents: 75_000 } },
      { serviceId: 's2', name: 'Barba', _count: { _all: 10 }, _sum: { priceCents: 30_000 } },
    ]);
    const profFindMany = vi.fn().mockResolvedValue([
      { id: 'p1', name: 'João' },
      { id: 'p2', name: 'Carlos' },
    ]);
    const db = {
      appointment: { aggregate, groupBy: apptGroupBy },
      appointmentService: { groupBy: serviceGroupBy },
      professional: { findMany: profFindMany },
    } as unknown as PrismaClient;

    const svc = new FinanceService(db, () => new Date('2026-09-26T15:00:00.000Z'));
    const summary = await svc.getSummary('tenant_1', undefined, 'America/Sao_Paulo');
    expect(summary.monthTotalCents).toBe(125_000);
    expect(summary.monthAppointments).toBe(25);
    expect(summary.todayTotalCents).toBe(15_000);
    expect(summary.todayAppointments).toBe(3);
    expect(summary.professionalsRevenue).toEqual([
      { id: 'p2', name: 'Carlos', totalCents: 80_000 },
      { id: 'p1', name: 'João', totalCents: 45_000 },
    ]);
    expect(summary.topServices[0]).toEqual({ id: 's1', name: 'Corte', count: 15, totalCents: 75_000 });
  });
});
