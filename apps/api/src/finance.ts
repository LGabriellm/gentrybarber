import type { PrismaClient } from '@platform/database';
import { calendarDay, localDate } from '@platform/booking';
import { AccessError, type FinanceSummaryView } from '@platform/types';

export function monthBounds(now: Date, timezone: string): { today: string; monthStart: Date; nextMonthStart: Date } {
  const today = localDate(now, timezone);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const firstOfMonth = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const firstOfNextMonth = `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01`;
  return {
    today,
    monthStart: new Date(calendarDay(firstOfMonth, timezone).startsAt),
    nextMonthStart: new Date(calendarDay(firstOfNextMonth, timezone).startsAt),
  };
}

export class FinanceService {
  constructor(private readonly db: PrismaClient, private readonly now: () => Date = () => new Date()) {}

  async getSummary(tenantId: string, locationId: string | undefined, timezone: string): Promise<FinanceSummaryView> {
    if (locationId) {
      const location = await this.db.location.findFirst({ where: { tenantId, id: locationId }, select: { id: true } });
      if (!location) throw new AccessError('NOT_FOUND');
    }

    const { today, monthStart, nextMonthStart } = monthBounds(this.now(), timezone);

    const appointments = await this.db.appointment.findMany({
      where: {
        tenantId,
        ...(locationId ? { locationId } : {}),
        status: 'COMPLETED',
        startsAt: { gte: monthStart, lt: nextMonthStart },
      },
      select: {
        totalCents: true,
        startsAt: true,
        professionalId: true,
        professional: { select: { name: true } },
        services: { where: { tenantId }, select: { serviceId: true, name: true, priceCents: true } },
      },
      take: 10_000,
    });

    let todayTotalCents = 0;
    let monthTotalCents = 0;
    let todayCount = 0;
    let monthCount = 0;

    const profMap = new Map<string, { name: string; totalCents: number }>();
    const serviceMap = new Map<string, { name: string; count: number; totalCents: number }>();

    for (const appt of appointments) {
      monthTotalCents += appt.totalCents;
      monthCount++;

      if (localDate(appt.startsAt, timezone) === today) {
        todayTotalCents += appt.totalCents;
        todayCount++;
      }

      const prof = profMap.get(appt.professionalId) || { name: appt.professional.name, totalCents: 0 };
      prof.totalCents += appt.totalCents;
      profMap.set(appt.professionalId, prof);

      for (const s of appt.services) {
        const srv = serviceMap.get(s.serviceId) || { name: s.name, count: 0, totalCents: 0 };
        srv.count++;
        srv.totalCents += s.priceCents;
        serviceMap.set(s.serviceId, srv);
      }
    }

    const professionalsRevenue = Array.from(profMap.entries())
      .map(([id, data]) => ({ id, ...data }))
      .sort((a, b) => b.totalCents - a.totalCents);

    const topServices = Array.from(serviceMap.entries())
      .map(([id, data]) => ({ id, ...data }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    return {
      todayTotalCents,
      monthTotalCents,
      todayAppointments: todayCount,
      monthAppointments: monthCount,
      professionalsRevenue,
      topServices,
    };
  }
}
