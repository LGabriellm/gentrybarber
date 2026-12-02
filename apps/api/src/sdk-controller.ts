import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AccessError } from '@platform/types';
import { FOUNDATION } from './tokens';
import type { FoundationServices } from './services';

const emptyQuery = z.object({}).strict();

@ApiTags('GentryHub SDK')
@Controller('/v1/sdk')
export class SdkController {
  constructor(@Inject(FOUNDATION) private readonly services: FoundationServices) {}

  @Get('/handshake')
  @ApiOperation({ summary: 'Verify SDK API key validity and scopes' })
  async handshake(@Req() request: FastifyRequest) {
    emptyQuery.parse(request.query);
    const key = await this.services.sdk.authenticate(request);
    return this.services.sdk.handshake(key);
  }

  @Get('/tenants/:slug/status')
  @ApiOperation({ summary: 'Real-time tenant status & Kill Switch check for services and sites' })
  async tenantStatus(@Req() request: FastifyRequest, @Param('slug') slug: string) {
    emptyQuery.parse(request.query);
    const key = await this.services.sdk.authenticate(request, 'tenant:read');
    return this.services.sdk.tenantStatus(key, slug);
  }

  @Get('/tenants/:slug/entitlements')
  @ApiOperation({ summary: 'Resolved Feature Engine entitlements for a tenant' })
  async tenantEntitlements(@Req() request: FastifyRequest, @Param('slug') slug: string) {
    emptyQuery.parse(request.query);
    const key = await this.services.sdk.authenticate(request, 'entitlements:read');
    return this.services.sdk.tenantEntitlements(key, slug);
  }

  @Get('/site')
  @ApiOperation({ summary: 'Resolve published public site payload, tokens and catalog via SDK' })
  async site(@Req() request: FastifyRequest, @Query() query: unknown) {
    const key = await this.services.sdk.authenticate(request, 'site:read');
    const { hostname } = z.object({ hostname: z.string().min(1).max(260) }).strict().parse(query);
    return this.services.sdk.publicSite(key, hostname);
  }

  @Get('/tenants/:slug/catalog')
  @ApiOperation({ summary: 'Read active locations, services and professionals for a tenant' })
  async catalog(@Req() request: FastifyRequest, @Param('slug') slug: string) {
    emptyQuery.parse(request.query);
    const key = await this.services.sdk.authenticate(request, 'catalog:read');
    return this.services.sdk.catalog(key, slug);
  }

  @Get('/tenants/:slug/availability')
  @ApiOperation({ summary: 'Query public booking availability slots via SDK' })
  async availability(@Req() request: FastifyRequest, @Param('slug') slug: string, @Query() query: unknown) {
    const key = await this.services.sdk.authenticate(request, 'booking:read');
    return this.services.sdk.availability(key, slug, query);
  }

  @Post('/tenants/:slug/bookings')
  @ApiOperation({ summary: 'Create a public appointment via SDK' })
  async createBooking(@Req() request: FastifyRequest, @Param('slug') slug: string, @Body() body: unknown) {
    emptyQuery.parse(request.query);
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
      throw new AccessError('INVALID_INPUT');
    }
    const key = await this.services.sdk.authenticate(request, 'booking:write');
    return this.services.sdk.createBooking(key, slug, body);
  }
}
