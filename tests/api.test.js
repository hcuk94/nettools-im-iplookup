import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isIP } from 'node:net';
import { ProxyAgent, setGlobalDispatcher } from 'undici';

let BASE_URL = process.env.BASE_URL;
let child;

function parseNoProxy() {
  const raw = process.env.NO_PROXY || process.env.no_proxy || '';
  return raw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

function hostMatchesNoProxy(host, noProxyList) {
  if (!host) return false;
  return noProxyList.some(entry => {
    if (entry === '*') return true;
    if (entry.startsWith('.')) return host.endsWith(entry);
    return host === entry;
  });
}

function proxyForUrl(urlStr) {
  const u = new URL(urlStr);
  const noProxy = parseNoProxy();
  if (hostMatchesNoProxy(u.hostname, noProxy)) return null;

  // Prefer protocol-specific proxy envs.
  if (u.protocol === 'https:') {
    return process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || null;
  }
  if (u.protocol === 'http:') {
    return process.env.HTTP_PROXY || process.env.http_proxy || null;
  }
  return null;
}

// IMPORTANT: Node/undici fetch does NOT automatically honour HTTP(S)_PROXY env vars.
// Configure a global dispatcher so our Jenkins post-deploy tests work behind the proxy.
function configureProxyDispatcher() {
  const base = BASE_URL || 'http://127.0.0.1';
  const proxy = proxyForUrl(base);
  if (!proxy) return;
  setGlobalDispatcher(new ProxyAgent(proxy));
}

configureProxyDispatcher();

async function getJson(path, { headers } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { headers });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { res, text, json };
}

async function waitForHealthy(url, { timeoutMs = 15000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.status === 200) return;
    } catch {
      // ignore
    }
    await delay(250);
  }
  throw new Error(`Server did not become healthy within ${timeoutMs}ms at ${url}`);
}

test.before(async () => {
  if (BASE_URL) return;

  // Local test mode: spin up the server for the duration of the test run.
  const port = process.env.PORT || '31337';
  BASE_URL = `http://127.0.0.1:${port}`;

  const sqlitePath = join(tmpdir(), `nettools-iplookup-test-${Date.now()}.sqlite`);

  child = spawn(process.execPath, ['src/server.js'], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      SQLITE_PATH: sqlitePath,
      TRUST_PROXY: 'false',
      // Keep defaults for CORS allowlist; tests cover behaviour.
    },
    stdio: 'inherit'
  });

  await waitForHealthy(BASE_URL);
});

test.after(() => {
  if (child) child.kill('SIGTERM');
});

test('GET /health returns ok:true', async () => {
  const { res, json, text } = await getJson('/health');
  assert.equal(res.status, 200, text);
  assert.deepEqual(json, { ok: true });
});

test('GET /me returns a valid client IP', async () => {
  const { res, json, text } = await getJson('/me');
  assert.equal(res.status, 200, text);
  assert.ok(isIP(json?.ip ?? ''), 'Expected a valid IPv4 or IPv6 address');
});

test('GET /lookup with no ip uses caller ip and returns rate limit headers', async () => {
  const me = await getJson('/me');
  assert.equal(me.res.status, 200, me.text);
  const { res, json, text } = await getJson('/lookup');
  assert.equal(res.status, 200, text);
  assert.ok(isIP(json?.ip ?? ''), 'Expected a valid caller IP');
  if (child) assert.equal(json.ip, me.json.ip);
  assert.ok(res.headers.get('x-ratelimit-limit'));
  assert.ok(res.headers.get('x-ratelimit-remaining'));
  assert.ok(res.headers.get('x-ratelimit-reset'));
});

test('GET /lookup for private IP skips RDAP (deterministic)', async () => {
  const ip = '192.168.0.1';
  const { res, json, text } = await getJson(`/lookup?ip=${encodeURIComponent(ip)}`);
  assert.equal(res.status, 200, text);

  assert.equal(json.ip, ip);
  assert.ok(json.ipClassification);
  assert.equal(json.ipClassification.public, false);

  // For non-public IPs we should not hit RDAP
  assert.equal(json.rdap, null);
  assert.equal(json.rdapSource, 'skipped');
});

test('GET /lookup for a real public IP returns RDAP', async () => {
  const ip = '1.1.1.1';
  const { res, json, text } = await getJson(`/lookup?ip=${encodeURIComponent(ip)}`);
  assert.equal(res.status, 200, text);

  assert.equal(json.ip, ip);
  assert.ok(json.ipClassification);
  assert.equal(json.ipClassification.public, true);

  // For public IPs we expect RDAP to be present (cache or live)
  assert.ok(json.rdap && typeof json.rdap === 'object');
  assert.ok(['cache', 'live'].includes(json.rdapSource), `rdapSource=${json.rdapSource}`);
});

test('GET /lookup rejects invalid ip with 400', async () => {
  const { res, json } = await getJson('/lookup?ip=not-an-ip');
  assert.equal(res.status, 400);
  assert.equal(json.error, 'request_failed');
  assert.match(json.message, /invalid/i);
});

test('CORS: request without Origin is allowed', async () => {
  const { res } = await getJson('/health');
  assert.equal(res.status, 200);
});

test('CORS: disallowed Origin gets 403', async () => {
  const { res, json } = await getJson('/health', {
    headers: {
      Origin: 'https://evil.example'
    }
  });
  assert.equal(res.status, 403);
  assert.equal(json.error, 'request_failed');
});
