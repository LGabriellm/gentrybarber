import { describe, expect, it } from 'vitest';
import { buildBookingIcs } from './booking-widget';

describe('buildBookingIcs', () => {
  it('generates a valid RFC 5545 VCALENDAR payload with escaped service names and exact UTC window', () => {
    const ics = buildBookingIcs({
      id: 'apt_123',
      startsAt: '2026-12-05T13:00:00.000Z',
      durationMinutes: 45,
      services: ['Corte, Barba', 'Sobrancelha; Acabamento'],
    });
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('UID:apt_123@gentryhub');
    expect(ics).toContain('DTSTART:20261205T130000Z');
    expect(ics).toContain('DTEND:20261205T134500Z');
    expect(ics).toContain('SUMMARY:Barbearia — Corte\\, Barba\\, Sobrancelha\\; Acabamento');
    expect(ics).toContain('END:VCALENDAR');
  });
});
