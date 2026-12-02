import { Controller, Get, Param, Query, Req, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags, ApiCookieAuth } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import type { FoundationServices } from './services';
import { FOUNDATION } from './tokens';
import { z } from 'zod';

const ianaTimezoneSchema = z.string().trim().min(1).max(100).refine(value => {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, 'Invalid IANA timezone');

const querySchema = z.object({
  locationId: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/).optional(),
  timezone: ianaTimezoneSchema.default('America/Sao_Paulo'),
  month: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/).optional(),
}).strict();

@ApiTags('finance')
@Controller('/v1/tenants/:slug/finance')
export class FinanceController {
  constructor(@Inject(FOUNDATION) private readonly services: FoundationServices) {}

  @Get('/summary')
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Get financial summary for a calendar month (defaults to current month)' })
  async summary(
    @Req() request: FastifyRequest,
    @Param('slug') slug: string,
    @Query() query: unknown,
  ) {
    const context = await this.services.authorize(request, slug, 'reports.read', 'finance');
    const { locationId, timezone, month } = querySchema.parse(query);
    return this.services.finance.getSummary(context.tenant.id, locationId, timezone, month);
  }
}
