import type { PrismaClient } from '@platform/database';
import { calendarDay, localDate } from '@platform/booking';
import { AccessError, type FinanceSummaryView } from '@platform/types';

export function monthBounds(now: Date, timezone: string, requestedMonth?: string): { today: string; monthKey: string; monthStart: Date; nextMonthStart: Date } {
  const today = localDate(now, timezone);
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7));
  if (requestedMonth) {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(requestedMonth);
    if (!match) throw new AccessError('INVALID_INPUT');
    year = Number(match[1]);
    month = Number(match[2]);
  }
  const monthKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
  const firstOfMonth = `${monthKey}-01`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const firstOfNextMonth = `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01`;
  return {
    today,
    monthKey,
    monthStart: new Date(calendarDay(firstOfMonth, timezone).startsAt),
    nextMonthStart: new Date(calendarDay(firstOfNextMonth, timezone).startsAt),
  };
}

export class FinanceService {
  constructor(private readonly db: PrismaClient, private readonly now: () => Date = () => new Date()) {}

  async getSummary(tenantId: string, locationId: string | undefined, timezone: string, month?: string): Promise<FinanceSummaryView> {
    if (locationId) {
      const location = await this.db.location.findFirst({ where: { tenantId, id: locationId }, select: { id: true } });
      if (!location) throw new AccessError('NOT_FOUND');
    }

    const { today, monthStart, nextMonthStart } = monthBounds(this.now(), timezone, month);
    const todayRange = calendarDay(today, timezone);
    const todayStart = new Date(todayRange.startsAt);
    const tomorrowStart = new Date(todayRange.endsAt);

    const monthWhere = {
      tenantId,
      ...(locationId ? { locationId } : {}),
      status: 'COMPLETED' as const,
      startsAt: { gte: monthStart, lt: nextMonthStart },
    };

    const todayWhere = {
      tenantId,
      ...(locationId ? { locationId } : {}),
      status: 'COMPLETED' as const,
      startsAt: { gte: todayStart, lt: tomorrowStart },
    };

    // Pure SQL aggregations avoid loading thousands of rows in memory or silently truncating at 10,000.
    const [monthAgg, todayAgg, profGroups, serviceGroups] = await Promise.all([
      this.db.appointment.aggregate({
        where: monthWhere,
        _sum: { totalCents: true },
        _count: { _all: true },
      }),
      this.db.appointment.aggregate({
        where: todayWhere,
        _sum: { totalCents: true },
        _count: { _all: true },
      }),
      this.db.appointment.groupBy({
        by: ['professionalId'],
        where: monthWhere,
        _sum: { totalCents: true },
      }),
      this.db.appointmentService.groupBy({
        by: ['serviceId', 'name'],
        where: {
          tenantId,
          ...(locationId ? { locationId } : {}),
          appointment: {
            tenantId,
            ...(locationId ? { locationId } : {}),
            status: 'COMPLETED',
            startsAt: { gte: monthStart, lt: nextMonthStart },
          },
        },
        _count: { _all: true },
        _sum: { priceCents: true },
      }),
    ]);

    const profIds = profGroups.map(item => item.professionalId);
    const profRecords = profIds.length
      ? await this.db.professional.findMany({
          where: { tenantId, id: { in: profIds } },
          select: { id: true, name: true },
        })
      : [];
    const profNames = new Map(profRecords.map(p => [p.id, p.name]));

    const professionalsRevenue = profGroups
      .map(item => ({
        id: item.professionalId,
        name: profNames.get(item.professionalId) ?? 'Profissional',
        totalCents: item._sum.totalCents ?? 0,
      }))
      .sort((a, b) => b.totalCents - a.totalCents);

    const serviceMap = new Map<string, { name: string; count: number; totalCents: number }>();
    for (const row of serviceGroups) {
      const current = serviceMap.get(row.serviceId) ?? { name: row.name, count: 0, totalCents: 0 };
      current.count += row._count._all;
      current.totalCents += row._sum.priceCents ?? 0;
      serviceMap.set(row.serviceId, current);
    }

    const topServices = Array.from(serviceMap.entries())
      .map(([id, data]) => ({ id, ...data }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    return {
      todayTotalCents: todayAgg._sum.totalCents ?? 0,
      monthTotalCents: monthAgg._sum.totalCents ?? 0,
      todayAppointments: todayAgg._count._all,
      monthAppointments: monthAgg._count._all,
      professionalsRevenue,
      topServices,
    };
  }
}
