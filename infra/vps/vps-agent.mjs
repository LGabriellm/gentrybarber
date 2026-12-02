#!/usr/bin/env node
/**
 * Minimal, dedicated host-side VPS Infra Agent for GentryHub.
 *
 * Security model:
 * - Binds ONLY to loopback / private Docker bridge (never exposed via Caddy or UFW).
 * - Authenticates every request with HMAC-SHA256 + timestamp (+-30s skew).
 * - Never exposes container Env vars or arbitrary Docker commands.
 * - Executes ONLY allowlisted read/restart/backup operations via execFileSync (no shell).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.VPS_AGENT_PORT || '4099');
const BIND_HOST = process.env.VPS_AGENT_BIND_HOST || '127.0.0.1';
const SECRET = (process.env.VPS_AGENT_SECRET || '').trim();
const PROJECT = process.env.COMPOSE_PROJECT_NAME || 'barber-platform-prod';
const ROOT_DIR = process.env.PLATFORM_ROOT_DIR || '/opt/barber-platform';
const MAX_SKEW_SECONDS = 30;

function isPrivateOrLoopbackIp(remoteAddress) {
  if (typeof remoteAddress !== 'string' || !remoteAddress) return false;
  const ip = remoteAddress.startsWith('::ffff:') ? remoteAddress.slice(7) : remoteAddress;
  return (
    ip === '127.0.0.1'
    || ip === '::1'
    || /^172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(ip)
    || /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ip)
    || /^192\.168\.\d{1,3}\.\d{1,3}$/.test(ip)
  );
}

if (SECRET.length < 32) {
  console.error('VPS_AGENT_SECRET (>= 32 chars) is required.');
  process.exit(1);
}

const ALLOWED_LOG_SERVICES = new Set(['api', 'worker', 'postgres', 'redis']);
const ALLOWED_RESTART_SERVICES = new Set(['worker', 'api']);

function verifySignature(method, pathWithQuery, rawBody, tsHeader, sigHeader) {
  if (typeof tsHeader !== 'string' || typeof sigHeader !== 'string') return false;
  if (!/^\d{9,12}$/.test(tsHeader) || !/^[a-f0-9]{64}$/i.test(sigHeader)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - Number(tsHeader)) > MAX_SKEW_SECONDS) return false;
  const expected = createHmac('sha256', SECRET).update(`${tsHeader}:${method}:${pathWithQuery}:${rawBody}`).digest('hex');
  const a = Buffer.from(sigHeader.toLowerCase(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 16_384) {
        req.destroy();
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function containerName(service) {
  const out = execFileSync('docker', [
    'ps', '-a',
    '--filter', `label=com.docker.compose.project=${PROJECT}`,
    '--filter', `label=com.docker.compose.service=${service}`,
    '--format', '{{.Names}}',
  ], { encoding: 'utf8', timeout: 5_000 }).trim();
  const first = out.split(/\r?\n/).find(Boolean);
  return first || null;
}

function getContainersStatus() {
  const services = ['api', 'worker', 'postgres', 'redis'];
  const statsMap = new Map();
  try {
    const statsRaw = execFileSync('docker', ['stats', '--no-stream', '--format', '{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}'], {
      encoding: 'utf8',
      timeout: 8_000,
    });
    for (const line of statsRaw.trim().split(/\r?\n/)) {
      const [name, cpu, mem] = line.split('\t');
      if (name) statsMap.set(name, { cpu: cpu || null, mem: mem || null });
    }
  } catch {
    // stats optional
  }

  return services.map(service => {
    try {
      const name = containerName(service);
      if (!name) {
        return { service, state: 'missing', health: 'unknown', statusText: 'Container não encontrado', imageId: null, memoryUsage: null, cpuPercent: null };
      }
      const inspectRaw = execFileSync('docker', [
        'inspect',
        '--format',
        '{{.State.Status}}\t{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}\t{{.Image}}',
        name,
      ], { encoding: 'utf8', timeout: 5_000 }).trim();
      const [state, health, imageId] = inspectRaw.split('\t');
      const stat = statsMap.get(name);
      return {
        service,
        state: state || 'unknown',
        health: health || 'none',
        statusText: `${state || 'unknown'} (${health || 'none'})`,
        imageId: imageId ? imageId.slice(0, 19) : null,
        memoryUsage: stat?.mem ?? null,
        cpuPercent: stat?.cpu ?? null,
      };
    } catch {
      return { service, state: 'error', health: 'unknown', statusText: 'Erro ao inspecionar', imageId: null, memoryUsage: null, cpuPercent: null };
    }
  });
}

function getDiskUsedPercent() {
  try {
    const out = execFileSync('df', ['-P', '/'], { encoding: 'utf8', timeout: 3_000 });
    const lines = out.trim().split(/\r?\n/);
    const cols = (lines[1] || '').trim().split(/\s+/);
    const pct = Number((cols[4] || '').replace('%', ''));
    return Number.isFinite(pct) ? pct : null;
  } catch {
    return null;
  }
}

function getLastBackup() {
  try {
    const dir = path.join(ROOT_DIR, 'backups');
    if (!existsSync(dir)) return null;
    const files = readdirSync(dir)
      .filter(f => f.endsWith('.dump'))
      .map(filename => {
        const st = statSync(path.join(dir, filename));
        return { filename, sizeBytes: st.size, modifiedAt: st.mtime.toISOString(), mtimeMs: st.mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (!files.length) return null;
    const { filename, sizeBytes, modifiedAt } = files[0];
    return { filename, sizeBytes, modifiedAt };
  } catch {
    return null;
  }
}

function getReleaseId() {
  try {
    const p = path.join(ROOT_DIR, 'current', 'RELEASE_ID');
    return existsSync(p) ? readFileSync(p, 'utf8').trim() : null;
  } catch {
    return null;
  }
}

function json(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

const server = createServer(async (req, res) => {
  try {
    if (!isPrivateOrLoopbackIp(req.socket.remoteAddress)) {
      return json(res, 403, { error: 'FORBIDDEN' });
    }
    const url = new URL(req.url || '/', `http://${BIND_HOST}:${PORT}`);
    const pathWithQuery = `${url.pathname}${url.search}`;
    const rawBody = req.method === 'POST' ? await readBody(req) : '';

    if (!verifySignature(req.method || 'GET', pathWithQuery, rawBody, req.headers['x-vps-agent-ts'], req.headers['x-vps-agent-sig'])) {
      return json(res, 401, { error: 'UNAUTHORIZED' });
    }

    if (req.method === 'GET' && url.pathname === '/status') {
      const totalMem = os.totalmem();
      const usedMemPct = totalMem > 0 ? Math.round(((totalMem - os.freemem()) / totalMem) * 100) : null;
      return json(res, 200, {
        releaseId: getReleaseId(),
        hostname: os.hostname(),
        uptimeSeconds: Math.floor(os.uptime()),
        diskUsedPercent: getDiskUsedPercent(),
        memoryUsedPercent: usedMemPct,
        lastBackup: getLastBackup(),
        containers: getContainersStatus(),
      });
    }

    const logsMatch = /^\/logs\/([a-z]+)$/.exec(url.pathname);
    if (req.method === 'GET' && logsMatch && ALLOWED_LOG_SERVICES.has(logsMatch[1])) {
      const service = logsMatch[1];
      const tail = Math.max(10, Math.min(300, Number(url.searchParams.get('tail') || '100') || 100));
      const name = containerName(service);
      if (!name) return json(res, 404, { error: 'CONTAINER_NOT_FOUND' });
      const lines = execFileSync('docker', ['logs', '--tail', String(tail), '--timestamps', name], {
        encoding: 'utf8',
        timeout: 8_000,
        maxBuffer: 256 * 1024,
      });
      return json(res, 200, { service, tail, lines: lines.slice(-128 * 1024) });
    }

    const restartMatch = /^\/restart\/([a-z]+)$/.exec(url.pathname);
    if (req.method === 'POST' && restartMatch && ALLOWED_RESTART_SERVICES.has(restartMatch[1])) {
      const service = restartMatch[1];
      const name = containerName(service);
      if (!name) return json(res, 404, { error: 'CONTAINER_NOT_FOUND' });
      if (service === 'api') {
        // Delay restart briefly so the HTTP response finishes cleanly to apps/api.
        setTimeout(() => {
          try { execFileSync('docker', ['restart', name], { timeout: 20_000 }); } catch { /* logged by docker */ }
        }, 750);
        return json(res, 200, { restarted: true, service, scheduled: true });
      }
      execFileSync('docker', ['restart', name], { timeout: 20_000 });
      return json(res, 200, { restarted: true, service, scheduled: false });
    }

    if (req.method === 'POST' && url.pathname === '/backup') {
      const backupScript = path.join(ROOT_DIR, 'current', 'infra', 'vps', 'backup.sh');
      if (!existsSync(backupScript)) return json(res, 404, { error: 'BACKUP_SCRIPT_NOT_FOUND' });
      execFileSync('flock', ['-n', '/tmp/barber-backup.lock', 'bash', backupScript], {
        encoding: 'utf8',
        timeout: 60_000,
      });
      return json(res, 200, { started: true });
    }

    return json(res, 404, { error: 'NOT_FOUND' });
  } catch (err) {
    return json(res, 500, { error: err instanceof Error ? err.message.slice(0, 160) : 'AGENT_ERROR' });
  }
});

server.listen(PORT, BIND_HOST, () => {
  console.log(JSON.stringify({ event: 'vps_agent.listening', host: BIND_HOST, port: PORT }));
});
