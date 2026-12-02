import { describe, expect, it } from 'vitest';
import { classifyPlatformApexHost, resolvePlatformDomain } from './hostname';

describe('platform apex hostname classification', () => {
  it('normalizes valid platform domains and ignores localhost or invalid values', () => {
    expect(resolvePlatformDomain('GentryHub.com.br')).toBe('gentryhub.com.br');
    expect(resolvePlatformDomain('gentryhub.com.br.')).toBe('gentryhub.com.br');
    expect(resolvePlatformDomain('localhost')).toBeNull();
    expect(resolvePlatformDomain('')).toBeNull();
  });

  it('classifies apex and www hosts for the configured platform domain', () => {
    expect(classifyPlatformApexHost('gentryhub.com.br', { platformDomain: 'gentryhub.com.br', nodeEnv: 'production' })).toBe('apex');
    expect(classifyPlatformApexHost('www.gentryhub.com.br', { platformDomain: 'gentryhub.com.br', nodeEnv: 'production' })).toBe('www');
    expect(classifyPlatformApexHost('GENTRYHUB.COM.BR:443', { platformDomain: 'gentryhub.com.br', nodeEnv: 'production' })).toBe('apex');
  });

  it('never classifies tenant subdomains or unknown custom domains as platform apex', () => {
    const opts = { platformDomain: 'gentryhub.com.br', nodeEnv: 'production' };
    expect(classifyPlatformApexHost('imperial.gentryhub.com.br', opts)).toBeNull();
    expect(classifyPlatformApexHost('unknown.gentryhub.com.br', opts)).toBeNull();
    expect(classifyPlatformApexHost('barbeariacliente.com.br', opts)).toBeNull();
    expect(classifyPlatformApexHost('gentryhub-web-public.vercel.app', opts)).toBeNull();
    expect(classifyPlatformApexHost('evilgentryhub.com.br', opts)).toBeNull();
  });

  it('allows local preview on localhost:3000 outside production when DEMO_MODE is not true', () => {
    expect(classifyPlatformApexHost('localhost:3000', { platformDomain: 'localhost', nodeEnv: 'development', demoMode: 'false' })).toBe('local');
    expect(classifyPlatformApexHost('localhost:3000', { platformDomain: 'localhost', nodeEnv: 'development', demoMode: 'true' })).toBeNull();
    expect(classifyPlatformApexHost('localhost:3000', { platformDomain: 'gentryhub.com.br', nodeEnv: 'production' })).toBeNull();
  });
});
