// Everything a person would otherwise set up by hand: the settings file, TorrServer's settings, the HTTPS certificate
// for the home network, the Cloudflare tunnel and the connection test. No packages, Node 22.
const fs = require('node:fs/promises');
const path = require('node:path');
const dns = require('node:dns/promises');
const { spawn } = require('node:child_process');
const { randomBytes, scryptSync, timingSafeEqual, X509Certificate, createPrivateKey } = require('node:crypto');

const hex = (n) => randomBytes(n).toString('hex');

// ---------- settings ----------

function defaults() {
  return {
    secret: hex(16), // the addon's path; whoever knows it can use the addon
    sessionKey: hex(32), // signs panel sign-ins; a new one signs everyone out
    password: null, // { salt, hash } once set up
    setupDone: false,
    host: '', // the server's IPv4 address on the home network
    access: { mode: 'home', token: '', url: '' }, // home | cloudflare | custom
    torrentio: '', // the options part of a Torrentio link
    storage: { gb: 0, removeOnClose: true }, // gb 0 = pick from the free space on first start
    network: { connections: 150, down: 0, up: 0, share: true }, // Mbps, 0 = no limit
    devices: {}, // ip -> name
    panel: { homeOnly: true },
    history: { keepDays: 0 }, // 0 = keep everything
    timezone: 'UTC',
  };
}

async function loadConfig(file) {
  let saved = {};
  try {
    saved = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`${file} is unreadable: ${e.message}`); // never overwrite it
  }
  const d = defaults();
  const cfg = { ...d, ...saved };
  for (const k of ['access', 'storage', 'network', 'panel', 'history']) cfg[k] = { ...d[k], ...saved[k] };
  return cfg;
}

async function saveConfig(file, cfg) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(`${file}.tmp`, JSON.stringify(cfg, null, 2), { mode: 0o600 }); // holds the tunnel token
  await fs.rename(`${file}.tmp`, file);
}

function hashPassword(pw) {
  const salt = hex(16);
  return { salt, hash: scryptSync(pw, salt, 64).toString('hex') };
}
function checkPassword(pw, saved) {
  if (!saved || typeof pw !== 'string') return false;
  const a = scryptSync(pw, saved.salt, 64);
  const b = Buffer.from(saved.hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

// A Torrentio link, its stremio:// form or just its options part -> the options part. Debrid keys are dropped:
// with them Torrentio answers with debrid links instead of torrents, and this addon only plays torrents.
const DEBRID = /^(realdebrid|premiumize|alldebrid|debridlink|easydebrid|offcloud|torbox|putio|debridoptions)=/i;
function torrentioOptions(text) {
  let s = String(text || '').trim();
  s = s.replace(/^(stremio|https?):\/\/torrentio\.strem\.fun\/?/i, '').replace(/\/?(manifest\.json|configure)?$/i, '');
  if (s.includes('/')) throw new Error('This is not a Torrentio link.');
  return s.split('|').filter((p) => p && !DEBRID.test(p)).join('|');
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const isIPv4 = (s) => IPV4.test(s || '') && s.split('.').every((n) => Number(n) <= 255);
// Home network, Tailscale (100.64/10) and the machine itself.
function isPrivate(ip) {
  ip = String(ip || '').replace(/^::ffff:/, '');
  if (ip === '::1') return true;
  if (/^f[cd]|^fe80/i.test(ip)) return true;
  if (!isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

// ---------- addresses ----------

const LOCAL_IP = 'local-ip.medicmobile.org';
// https://192-168-1-50.local-ip.medicmobile.org:7443 resolves to 192.168.1.50 and has a real certificate.
const homeUrl = (host, port) => `https://${host.replace(/\./g, '-')}.${LOCAL_IP}${port === 443 ? '' : `:${port}`}`;

function addresses(cfg, ports) {
  const host = cfg.host;
  const list = cfg.access.mode === 'home' ? (host ? homeUrl(host, ports.https) : '') : cfg.access.url;
  return {
    list, // where Stremio asks for the list of sources
    play: host ? `http://${host}:${ports.app}` : '', // where the video starts; always the home network
    torrserver: host ? `http://${host}:${ports.ts}` : '',
  };
}

// ---------- TorrServer ----------

async function ts(url, ep, body, ms = 5000) {
  const r = await fetch(`${url}/${ep}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`TorrServer ${ep} ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

const kbs = (mbps) => Math.round((mbps * 1e6) / 8 / 1024); // TorrServer counts in KB/s

// Sets TorrServer to what the settings say. Changing anything drops what is playing, so it only sends when something differs.
async function applyTorrServer(url, cfg) {
  const cur = await ts(url, 'settings', { action: 'get' });
  const want = {
    ...cur,
    CacheSize: cfg.storage.gb * 1024 ** 3,
    UseDisk: true, // the buffer lives on the disk, not in memory
    TorrentsSavePath: '/opt/ts/cache',
    RemoveCacheOnDrop: cfg.storage.removeOnClose,
    ConnectionsLimit: cfg.network.connections,
    DownloadRateLimit: kbs(cfg.network.down),
    UploadRateLimit: kbs(cfg.network.up),
    DisableUpload: !cfg.network.share,
    TorrentDisconnectTimeout: 120,
  };
  if (Object.keys(want).every((k) => JSON.stringify(want[k]) === JSON.stringify(cur[k]))) return false;
  await ts(url, 'settings', { action: 'set', sets: want }, 30000); // takes about 4 s, longer on a small machine
  return true;
}

// ---------- the certificate for the home network ----------

// local-ip.medicmobile.org publishes a wildcard certificate and its key, on purpose, so that LAN addresses can have HTTPS.
// The key is public, so this protects nothing on the home network; it only satisfies Stremio, which wants HTTPS.
async function homeCert(dir, fetcher = fetch) {
  const keyFile = path.join(dir, 'key.pem');
  const certFile = path.join(dir, 'fullchain.pem');
  const read = async () => {
    const [key, cert] = await Promise.all([fs.readFile(keyFile, 'utf8'), fs.readFile(certFile, 'utf8')]);
    return { key, cert, until: new Date(new X509Certificate(cert).validTo).getTime() };
  };
  const have = await read().catch(() => null);
  if (have && have.until - Date.now() > 20 * 864e5) return { ...have, fresh: false };
  const get = async (p) => {
    const r = await fetcher(`https://${LOCAL_IP}/${p}`, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`${LOCAL_IP}/${p}: ${r.status}`);
    return r.text();
  };
  try {
    const [key, cert] = await Promise.all([get('key'), get('fullchain')]);
    const x = new X509Certificate(cert);
    if (!x.subject.includes(`*.${LOCAL_IP}`) || !x.checkPrivateKey(createPrivateKey(key))) throw new Error('the certificate does not match');
    if (new Date(x.validTo).getTime() < Date.now()) throw new Error('the certificate has expired');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(keyFile, key);
    await fs.writeFile(certFile, cert);
    return { ...(await read()), fresh: true };
  } catch (e) {
    if (have && have.until > Date.now()) return { ...have, fresh: false, error: e.message }; // keep the old one while it lasts
    throw e;
  }
}

// ---------- the Cloudflare tunnel ----------

// Runs cloudflared inside this container while a token is set. The token goes in through the environment, not argv.
function createTunnel(log = console, bin = 'cloudflared') {
  let child = null;
  let token = '';
  let wait = 5000;
  let timer = null;
  const status = { state: 'off', message: '' };
  function start() {
    clearTimeout(timer);
    if (!token) return;
    Object.assign(status, { state: 'starting', message: '' });
    const c = spawn(bin, ['tunnel', '--no-autoupdate', 'run'], { env: { ...process.env, TUNNEL_TOKEN: token }, stdio: ['ignore', 'ignore', 'pipe'] });
    child = c;
    c.stderr.setEncoding('utf8');
    c.stderr.on('data', (t) => {
      if (/Registered tunnel connection/i.test(t)) {
        Object.assign(status, { state: 'connected', message: '' });
        wait = 5000;
      } else if (/Unauthorized|invalid.*token|token.*invalid|Provided Tunnel token is not valid/i.test(t)) {
        Object.assign(status, { state: 'error', message: 'Cloudflare did not accept the token.' });
      }
    });
    c.on('error', (e) => Object.assign(status, { state: 'error', message: e.message }));
    c.on('exit', (code) => {
      if (child !== c) return;
      child = null;
      if (!token) return Object.assign(status, { state: 'off', message: '' });
      if (status.state !== 'error') Object.assign(status, { state: 'error', message: `cloudflared stopped (${code}).` });
      log.error('tunnel', status.message);
      timer = setTimeout(start, wait);
      wait = Math.min(wait * 2, 300000);
    });
  }
  function set(next) {
    if (next === token) return;
    token = next;
    wait = 5000;
    const old = child;
    child = null;
    if (old) old.kill();
    if (!token) Object.assign(status, { state: 'off', message: '' });
    start();
  }
  return { set, status: () => ({ ...status }), stop: () => set('') };
}

// ---------- the connection test ----------

// Asks for the addon the way Stremio will, from the outside in, and says which step failed.
async function testConnection(base, secret, id, fetcher = fetch, lookup = dns.lookup) {
  const steps = [];
  let t = Date.now();
  const step = (name, ok, text) => { // ms: how long the step took, shown beside it
    steps.push({ name, ok, text, ms: Date.now() - t });
    t = Date.now();
    return ok;
  };
  let url;
  try {
    url = new URL(base);
  } catch {
    step('Address', false, 'The address is not a valid link.');
    return steps;
  }
  if (url.protocol !== 'https:') return step('Address', false, 'Stremio needs an https:// address.'), steps;
  try {
    const { address } = await lookup(url.hostname);
    step('Address', true, `${url.hostname} points to ${address}.`);
  } catch {
    step('Address', false, `${url.hostname} does not exist yet. Check the name, or give the DNS a few minutes.`);
    return steps;
  }
  let r;
  try {
    r = await fetcher(`${base.replace(/\/$/, '')}/${secret}/manifest.json`, { signal: AbortSignal.timeout(10000), redirect: 'manual' });
    step('Certificate', true, 'The certificate is valid.');
  } catch (e) {
    const code = e.cause?.code || e.name || '';
    if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code)) step('Certificate', false, 'The certificate is not valid for this address, so Stremio will refuse it.');
    else step('Certificate', false, `Nothing answered at this address${code && code !== 'TimeoutError' ? ` (${code})` : ''}. Check that the server is on and that its firewall lets the port through.`);
    return steps;
  }
  const m = r.ok && (await r.json().catch(() => null));
  if (m && m.id === id) step('Addon', true, 'Stremio can install the addon from here.');
  else step('Addon', false, r.status >= 300 && r.status < 400 ? 'The address redirects somewhere else, it must point straight at this server.' : `The address answers, but not with this addon (${r.status}). Point it at port 7000 of this server.`);
  return steps;
}

module.exports = {
  defaults, loadConfig, saveConfig, hashPassword, checkPassword, torrentioOptions, isIPv4, isPrivate,
  homeUrl, addresses, ts, applyTorrServer, homeCert, createTunnel, testConnection, hex,
};
