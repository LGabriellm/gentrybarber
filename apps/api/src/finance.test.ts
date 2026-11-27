import { describe, expect, it } from 'vitest';
import { monthBounds } from './finance';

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
});
