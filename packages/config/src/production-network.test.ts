import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const rootFile = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

describe('production network boundary (Vercel frontends + VPS backend)', () => {
  it('binds every application port to loopback and keeps frontends optional on VPS', () => {
    const compose = rootFile('compose.production.yaml');
    expect(compose).not.toMatch(/ports:\s*\[[^\]]*0\.0\.0\.0:/);
    expect(compose.match(/ports: \['127\.0\.0\.1:\$\{/g)).toHaveLength(4);
    expect(compose.match(/profiles:\s*\['self-hosted-frontends'\]/g)).toHaveLength(3);
    expect(compose).not.toContain('BYPASS_HTTPS_CHECK');
  });

  it('serves only api.{{PLATFORM_DOMAIN}} on VPS Caddy and preserves HMAC-signed forwarded visitor IPs from Vercel', () => {
    const caddy = rootFile('infra/vps/Caddyfile');
    expect(caddy).toContain('api.{{PLATFORM_DOMAIN}}');
    expect(caddy).toContain('@private path /ready /openapi.json /internal/*');
    expect(caddy).toContain('header_up -X-Platform-Client-Ip');
    expect(caddy).not.toContain('header_up -X-Platform-Forwarded-Ip');
    expect(caddy).not.toContain('header_up -X-Platform-Forwarded-Ip-Sig');
    expect(caddy).not.toMatch(/Strict-Transport-Security[^\n]*includeSubDomains/);
  });

  it('configures all three Next.js frontends for Vercel monorepo deployment in gru1', () => {
    for (const app of ['web-public', 'dashboard', 'admin']) {
      const vercel = JSON.parse(rootFile(`apps/${app}/vercel.json`)) as {
        framework: string;
        regions: string[];
        buildCommand: string;
      };
      expect(vercel.framework).toBe('nextjs');
      expect(vercel.regions).toContain('gru1');
      expect(vercel.buildCommand).toContain(`@platform/${app}`);
    }
  });

  it('uses HTTPS service URLs and key-based deployment authentication', () => {
    const environment = rootFile('.env.production.example');
    const workflow = rootFile('.github/workflows/deploy.yml');
    const setup = rootFile('infra/vps/setup-vps.sh');
    expect(environment).toContain('PLATFORM_NAME=GentryBarber');
    expect(environment).toContain('PLATFORM_DOMAIN=gentryhub.com.br');
    expect(environment).toContain('BETTER_AUTH_URL=https://api.gentryhub.com.br');
    expect(environment).toContain('TRUSTED_ORIGINS=https://dashboard.gentryhub.com.br,https://admin.gentryhub.com.br');
    expect(environment).toContain('SMTP_HOST=smtp.hostinger.com');
    expect(environment).toContain('SMTP_PORT=465');
    expect(workflow).toContain('key: ${{ secrets.VPS_SSH_KEY }}');
    expect(workflow).toContain('passphrase: ${{ secrets.VPS_SSH_PASSPHRASE }}');
    expect(workflow).toContain('fingerprint: SHA256:3jznb3JdQinBPNtXDIMgOq+Y5tZgB3v6t3/hRp6Kyrg');
    expect(workflow).toContain('protocol: tcp4');
    expect(workflow).not.toContain('secrets.VPS_SSH_FINGERPRINT');
    expect(workflow).not.toContain('VPS_PASSWORD');
    expect(setup).toContain('chown -R "$DEPLOY_USER:$DEPLOY_USER" "$APP_DIR"');
    expect(setup).toContain('chown "$DEPLOY_USER:$DEPLOY_USER" /var/log/barber-deploy.log');
  });

  it('packages VPS infra agent consistently in CI/deploy bundles and scopes it to barber-platform-prod private networks', () => {
    const ci = rootFile('.github/workflows/ci.yml').replace(/\r\n/g, '\n');
    const deploy = rootFile('.github/workflows/deploy.yml').replace(/\r\n/g, '\n');
    const agent = rootFile('infra/vps/vps-agent.mjs');
    const unit = rootFile('infra/vps/vps-agent.service');
    const expectedFiles = [
      'compose.production.yaml',
      'infra/vps/deploy.sh',
      'infra/vps/backup.sh',
      'infra/vps/Caddyfile',
      'infra/vps/vps-agent.mjs',
      'infra/vps/vps-agent.service',
      '.env.production.example',
    ];
    expect(ci).toContain(`tar -czf release/config.tar.gz \\\n            ${expectedFiles.join(' ')}`);
    expect(deploy).toContain(`expected_entries="$(printf '%s\\n' ${expectedFiles.join(' ')})"`);
    expect(agent).toContain("process.env.COMPOSE_PROJECT_NAME || 'barber-platform-prod'");
    expect(agent).toContain('isPrivateOrLoopbackIp(req.socket.remoteAddress)');
    expect(unit).toContain('ReadWritePaths=/opt/barber-platform/backups /tmp /run/docker.sock');
  });
});
