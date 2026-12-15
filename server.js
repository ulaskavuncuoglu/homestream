// Stremio addon and panel. Takes Torrentio's list and sends every torrent to TorrServer on this machine;
// the TV never touches a torrent, it plays plain HTTP video from TorrServer. No packages needed (Node 22).
//
// Flow: Stremio asks for the list at the list address (HTTPS: home network certificate, Cloudflare tunnel or the
// owner's own address). Every source in it points to /play on the home network, which asks TorrServer for the
// file list and answers with a 302 to the right file.
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHmac, timingSafeEqual } = require('node:crypto');
const { createWatcher } = require('./watcher.js');
const S = require('./setup.js');

const NAME = 'Homestream'; // the product's name, shown in Stremio and the panel
const VERSION = '0.1.0';
const TORRENTIO = process.env.TORRENTIO_URL || 'https://torrentio.strem.fun';

const manifest = {
  id: 'community.homestream', // never change: Stremio would treat it as a different addon
  version: VERSION,
  name: NAME,
  description: 'Torrentio sources, downloaded by your own server. The TV only plays.',
  resources: ['stream'],
  types: ['movie', 'series'],
  idPrefixes: ['tt'],
  catalogs: [],
};

// Turns a Torrentio source into a /play link on the home network. The infoHash is left out on purpose,
// otherwise the TV would open the torrent with its own engine.
function toServer(s, type, base, id) {
  if (!s.infoHash) return null;
  const hints = s.behaviorHints || {};
  const idx = Number.isInteger(s.fileIdx) ? s.fileIdx : '-';
  return {
    name: (s.name || '').replace(/^Torrentio/, NAME),
    title: s.title,
    description: s.description,
    url: `${base}/play/${type}/${s.infoHash}/${idx}/${encodeURIComponent(hints.filename || '-')}${id ? `?id=${id}` : ''}`, // id: lets the panel find the artwork and episode name
    behaviorHints: {
      ...hints,
      bingeGroup: hints.bingeGroup && `${manifest.id}|${hints.bingeGroup}`, // the next episode opens from us too
      notWebReady: true,
    },
  };
}

// Picks the id of the file to play from TorrServer's list.
// The file name wins: Torrentio's fileIdx does not match TorrServer's order in some packs.
// Without a name: fileIdx for a series (counts from 0, TorrServer from 1), the largest file for a movie (not a sample or txt).
function pickFile(files, type, idx, name) {
  const byName = files.find((f) => f.path.split('/').pop() === name);
  if (byName) return byName.id;
  const byIdx = type === 'series' && idx !== '-' && files.find((f) => f.id === Number(idx) + 1);
  if (byIdx) return byIdx.id;
  return files.reduce((a, b) => (b.length > a.length ? b : a)).id;
}

// Retries Torrentio once on a network error.
async function torrentio(url) {
  for (let i = 0; ; i++) {
    try {
      return await fetch(url, { signal: AbortSignal.timeout(15000) });
    } catch (e) {
      if (i) throw e;
    }
  }
}

// priv: panel data; no CORS header, so other sites cannot read it from the browser.
function send(res, code, body, priv = false) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...(priv ? { 'Cache-Control': 'no-store' } : { 'Access-Control-Allow-Origin': '*' }) });
  res.end(JSON.stringify(body));
}
const same = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// ---------- who is asking ----------

// Straight from the home network or Tailscale, not through the tunnel or someone's proxy.
const PROXY = ['cf-connecting-ip', 'cf-ray', 'x-forwarded-for', 'forwarded', 'x-real-ip'];
// Docker Desktop (macOS, Windows) hides the caller's address behind its own, so there every direct caller counts as home.
let hiddenCallers = false;
const fromHome = (req) => (hiddenCallers || S.isPrivate(req.socket.remoteAddress)) && !PROXY.some((h) => req.headers[h]);
const clientIp = (req) => req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
const secure = (req) => !!req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';

// Sign-in: an HMAC of the expiry time. A new sessionKey (new password) signs everyone out.
const MONTH = 30 * 864e5;
const sign = (cfg, exp) => createHmac('sha256', cfg.sessionKey).update(String(exp)).digest('base64url');
function signedIn(req, cfg) {
  const m = /(?:^|;\s*)session=(\d+)\.([\w-]+)/.exec(req.headers.cookie || '');
  return !!(cfg.password && m && Number(m[1]) > Date.now() && same(m[2], sign(cfg, m[1])));
}
function cookie(req, res, cfg, on) {
  const exp = Date.now() + MONTH;
  res.setHeader('Set-Cookie', `session=${on ? `${exp}.${sign(cfg, exp)}` : ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${on ? MONTH / 1000 : 0}${secure(req) ? '; Secure' : ''}`);
}
// Ten wrong passwords lock that address out for 15 minutes.
const tries = new Map();
function limited(ip) {
  const t = tries.get(ip);
  if (t && Date.now() - t.at > 900000) tries.delete(ip);
  return (tries.get(ip)?.n || 0) >= 10;
}
const missed = (ip) => tries.set(ip, { n: (tries.get(ip)?.n || 0) + 1, at: tries.get(ip)?.at || Date.now() });

async function body(req) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw Object.assign(new Error('JSON only'), { code: 415 });
  // another site cannot post here: SameSite cookies, JSON needs a preflight, and the origin must be this host
  if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) throw Object.assign(new Error('wrong origin'), { code: 403 });
  let n = 0;
  const parts = [];
  for await (const c of req) {
    if ((n += c.length) > 65536) throw Object.assign(new Error('too large'), { code: 413 });
    parts.push(c);
  }
  try {
    return parts.length ? JSON.parse(Buffer.concat(parts).toString()) : {};
  } catch {
    throw Object.assign(new Error('bad JSON'), { code: 400 });
  }
}

// ---------- the panel ----------

const PANEL = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/panel.css': ['panel.css', 'text/css; charset=utf-8'],
  '/panel.js': ['panel.js', 'text/javascript; charset=utf-8'],
  '/settings.js': ['settings.js', 'text/javascript; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
  '/geist-latin.woff2': ['geist-latin.woff2', 'font/woff2'],
  '/geist-latin-ext.woff2': ['geist-latin-ext.woff2', 'font/woff2'],
};

function createApp({ env, cfg, file, watcher, tunnel, ports, tsUrl, certInfo, update, applyTs, onAccess }) {
  const save = () => S.saveConfig(file, cfg);
  const addr = () => S.addresses(cfg, ports);
  const detected = (req) => {
    const h = (req.headers.host || '').replace(/:\d+$/, '');
    return S.isIPv4(h) && S.isPrivate(h) && !h.startsWith('127.') ? h : '';
  };

  async function view(req) {
    const a = addr();
    const addon = a.list ? `${a.list}/${cfg.secret}/manifest.json` : '';
    const disk = await fsp.statfs(env.DATA_DIR).catch(() => null);
    return {
      name: NAME, version: VERSION, setupDone: cfg.setupDone,
      host: cfg.host, detectedHost: detected(req) || (S.isIPv4(env.HOST_IP) ? env.HOST_IP : ''),
      access: { mode: cfg.access.mode, url: cfg.access.url, tokenSet: !!cfg.access.token },
      homeUrl: cfg.host ? S.homeUrl(cfg.host, ports.https) : '',
      addon, install: addon && `stremio://${addon.replace(/^https:\/\//, '')}`,
      torrentio: cfg.torrentio, storage: cfg.storage, network: cfg.network, panel: cfg.panel, history: cfg.history, timezone: cfg.timezone,
      devices: watcher.devices(),
      disk: disk && { free: disk.bavail * disk.bsize, total: disk.blocks * disk.bsize },
      playing: watcher.playing(), tunnel: tunnel.status(), cert: certInfo(), update: update(),
      ports, fromHome: fromHome(req),
    };
  }

  // One section of the settings at a time; anything wrong comes back as a sentence for the panel.
  const bad = (text) => Object.assign(new Error(text), { code: 400 });
  const int = (v, lo, hi, what) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${what} must be a whole number from ${lo} to ${hi}.`);
    return n;
  };
  const httpsUrl = (v) => {
    let u;
    try {
      u = new URL(String(v || '').trim());
    } catch {
      throw bad('Enter the full address, starting with https://');
    }
    if (u.protocol !== 'https:') throw bad('Stremio needs an https:// address.');
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  };
  async function change(section, v, req) {
    if (section === 'connection') {
      if (!S.isIPv4(v.host)) throw bad('The server address must look like 192.168.1.50.');
      const mode = ['home', 'cloudflare', 'custom'].includes(v.mode) ? v.mode : 'home';
      const next = { mode, url: mode === 'home' ? '' : httpsUrl(v.url), token: cfg.access.token };
      if (typeof v.token === 'string' && v.token.trim()) next.token = v.token.trim();
      if (mode === 'cloudflare' && !next.token) throw bad('Paste the tunnel token from Cloudflare.');
      if (mode === 'cloudflare' && !/^[A-Za-z0-9+/=_-]{40,}$/.test(next.token)) throw bad('That does not look like a tunnel token. Copy the long text after --token in Cloudflare.');
      cfg.host = v.host;
      cfg.access = next;
      await save();
      onAccess();
    } else if (section === 'sources') {
      try {
        cfg.torrentio = S.torrentioOptions(v.torrentio);
      } catch (e) {
        throw bad(e.message);
      }
      await save();
    } else if (section === 'storage' || section === 'network') {
      const prev = { storage: cfg.storage, network: cfg.network };
      if (section === 'storage') {
        const disk = await fsp.statfs(env.DATA_DIR);
        const max = Math.max(1, Math.floor((disk.bavail * disk.bsize) / 1024 ** 3) + cfg.storage.gb);
        cfg.storage = { gb: int(v.gb, 1, max, 'The buffer'), removeOnClose: !!v.removeOnClose };
      } else {
        cfg.network = { connections: int(v.connections, 10, 1000, 'Connections'), down: int(v.down, 0, 10000, 'The download limit'), up: int(v.up, 0, 10000, 'The upload limit'), share: !!v.share };
      }
      try {
        await S.ts(tsUrl, 'settings', { action: 'get' }); // answers at once if TorrServer is up
      } catch (e) {
        Object.assign(cfg, prev);
        throw Object.assign(new Error(`TorrServer did not answer (${e.message}).`), { code: 502 });
      }
      await save();
      // TorrServer restarts its client on every change (about 4 s), so the panel does not wait for it.
      applyTs().catch((e) => {
        console.error('TorrServer settings:', e.message);
        watcher.problem('TorrServer did not take the new settings');
      });
    } else if (section === 'devices') {
      const out = {};
      for (const [ip, name] of Object.entries(v.devices || {})) {
        const n = String(name || '').trim().slice(0, 40);
        if (n && (S.isIPv4(ip) || ip.includes(':'))) out[ip] = n;
      }
      cfg.devices = out;
      await save();
    } else if (section === 'security') {
      cfg.panel = { homeOnly: !!v.homeOnly };
      await save();
    } else if (section === 'history') {
      if (![0, 30, 90, 365].includes(Number(v.keepDays))) throw bad('Pick one of the choices.');
      cfg.history = { keepDays: Number(v.keepDays) };
      await save();
      await watcher.save();
    } else if (section === 'system') {
      try {
        new Intl.DateTimeFormat('en', { timeZone: v.timezone });
      } catch {
        throw bad('Unknown time zone.');
      }
      cfg.timezone = v.timezone;
      await save();
    } else throw bad('Unknown section.');
    return view(req);
  }

  async function api(req, res, p) {
    const me = signedIn(req, cfg);
    const post = req.method === 'POST' || req.method === 'PUT';
    if (p === 'session') return send(res, 200, { name: NAME, version: VERSION, needsSetup: !cfg.password, setupDone: cfg.setupDone, signedIn: me }, true);

    if (p === 'setup' && post) { // the first visit sets the password; only from the home network
      if (cfg.password) return send(res, 409, { err: 'Already set up.' }, true);
      if (!fromHome(req)) return send(res, 403, { err: 'Set it up from your home network.' }, true);
      const b = await body(req);
      if (typeof b.password !== 'string' || b.password.length < 8) return send(res, 400, { err: 'Use at least 8 characters.' }, true);
      cfg.password = S.hashPassword(b.password);
      try {
        new Intl.DateTimeFormat('en', { timeZone: b.timezone });
        cfg.timezone = b.timezone;
      } catch {}
      if (!cfg.host) cfg.host = detected(req) || (S.isIPv4(env.HOST_IP) ? env.HOST_IP : '');
      await save();
      cookie(req, res, cfg, true);
      return send(res, 200, await view(req), true);
    }
    if (p === 'login' && post) {
      const ip = clientIp(req);
      if (limited(ip)) return send(res, 429, { err: 'Too many tries. Wait 15 minutes.' }, true);
      const b = await body(req);
      if (!S.checkPassword(b.password, cfg.password)) {
        missed(ip);
        return send(res, 401, { err: 'That is not the password.' }, true);
      }
      tries.delete(ip);
      cookie(req, res, cfg, true);
      return send(res, 200, { ok: true }, true);
    }
    if (p === 'logout' && post) {
      cookie(req, res, cfg, false);
      return send(res, 200, { ok: true }, true);
    }
    if (!me) return send(res, 401, { err: 'Sign in first.' }, true);

    if (p === 'state') return send(res, 200, { version: VERSION, name: NAME, ...(await watcher.state()), connection: connectionRow() }, true);
    if (p === 'history') return send(res, 200, watcher.history(), true);
    if (p === 'watched') {
      const w = await watcher.watched(Number(new URL(req.url, 'http://x').searchParams.get('k')));
      return send(res, w ? 200 : 404, w || { err: 'not found' }, true);
    }
    if (p === 'settings' && !post) return send(res, 200, await view(req), true);
    if (p === 'settings' && post) {
      const b = await body(req);
      return send(res, 200, await change(b.section, b.values || {}, req), true);
    }
    if (p === 'test' && post) return send(res, 200, { steps: await S.testConnection(addr().list, cfg.secret, manifest.id) }, true);
    if (p === 'password' && post) {
      const b = await body(req);
      if (!S.checkPassword(b.current, cfg.password)) return send(res, 400, { err: 'The current password is not right.' }, true);
      if (typeof b.next !== 'string' || b.next.length < 8) return send(res, 400, { err: 'Use at least 8 characters.' }, true);
      cfg.password = S.hashPassword(b.next);
      cfg.sessionKey = S.hex(32); // every other sign-in ends
      await save();
      cookie(req, res, cfg, true);
      return send(res, 200, { ok: true }, true);
    }
    if (p === 'secret' && post) {
      cfg.secret = S.hex(16);
      await save();
      return send(res, 200, await view(req), true);
    }
    if (p === 'done' && post) {
      cfg.setupDone = true;
      await save();
      return send(res, 200, { ok: true }, true);
    }
    if (p === 'history/clear' && post) {
      await watcher.clear();
      return send(res, 200, { ok: true }, true);
    }
    if (p === 'history/export') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${NAME.toLowerCase()}-history.json"`, 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(watcher.exportAll(), null, 1));
    }
    if (p === 'restart' && post) {
      send(res, 200, { ok: true }, true);
      return setTimeout(() => watcher.save().finally(() => process.exit(0)), 300); // Docker starts it again
    }
    send(res, 404, { err: 'not found' }, true);
  }

  // The sidebar's line about how Stremio reaches the server.
  function connectionRow() {
    if (!cfg.setupDone) return null;
    if (cfg.access.mode === 'cloudflare') {
      const t = tunnel.status();
      return { label: 'Tunnel', text: t.state === 'connected' ? 'Connected' : t.state === 'starting' ? 'Connecting' : 'Not connected', bad: t.state === 'error' || t.state === 'off' };
    }
    if (cfg.access.mode === 'home') {
      const c = certInfo();
      return { label: 'Certificate', text: c.until ? (c.until - Date.now() < 7 * 864e5 ? 'Runs out soon' : 'Valid') : 'Missing', bad: !c.until || c.until - Date.now() < 7 * 864e5 };
    }
    return null;
  }

  return async function route(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const panelOpen = fromHome(req) || (!cfg.panel.homeOnly && !!cfg.password);
    if (PANEL[p] || p.startsWith('/api/')) {
      if (!panelOpen) return send(res, 404, { err: 'not found' }); // looks like nothing is here
      if (p.startsWith('/api/')) return api(req, res, p.slice(5));
      const [f, type] = PANEL[p];
      res.writeHead(200, {
        'Content-Type': type,
        'Cache-Control': type === 'font/woff2' ? 'max-age=31536000' : 'no-cache',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https://*.metahub.space; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'",
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      return res.end(fs.readFileSync(path.join(__dirname, 'panel', f)));
    }

    const [, secret, ...rest] = decodeURIComponent(p).split('/');
    if (!same(secret, cfg.secret)) return send(res, 404, { err: 'not found' });
    const q = rest.join('/');
    if (q === 'manifest.json') return send(res, 200, manifest);

    const list = q.match(/^stream\/(movie|series)\/(tt\d+(?::\d+:\d+)?)\.json$/);
    if (list) {
      const a = addr();
      if (!a.play) return send(res, 503, { streams: [] });
      const t0 = Date.now();
      let r;
      try {
        r = await torrentio(`${TORRENTIO}/${cfg.torrentio ? `${cfg.torrentio}/` : ''}stream/${list[1]}/${list[2]}.json`);
        if (!r.ok) throw new Error(`Torrentio ${r.status}`);
        watcher.sourceResult(true, Date.now() - t0);
      } catch (e) {
        watcher.sourceResult(false, null, e.cause?.code || e.message);
        throw e;
      }
      const { streams = [] } = await r.json();
      // Order and text are exactly Torrentio's: do not sort, filter or annotate the list.
      const torrents = streams.filter((s) => s.infoHash);
      // ask for the first two torrents' metadata now, so picking one does not wait for it
      for (const s of torrents.slice(0, 2)) fetch(`${tsUrl}/stream/x?link=${s.infoHash}&stat`, { signal: AbortSignal.timeout(90000) }).catch(() => {});
      return send(res, 200, { streams: torrents.map((s) => toServer(s, list[1], `${a.play}/${cfg.secret}`, list[2])) });
    }

    const play = q.match(/^play\/(movie|series)\/([a-f0-9]{40})\/(\d+|-)\/(.+)$/);
    if (play) {
      const [, type, hash, idx, name] = play;
      const t0 = Date.now();
      const took = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
      const r = await fetch(`${tsUrl}/stream/x?link=${hash}&stat`, { signal: AbortSignal.timeout(60000) });
      const files = (await r.json()).file_stats || [];
      if (!files.length) {
        console.error(`play ${hash.slice(0, 8)} no file list (${took()})`);
        watcher.problem('No one answered for this torrent', name === '-' ? '' : name);
        return send(res, 504, { err: 'no torrent metadata' });
      }
      const id = pickFile(files, type, idx, name);
      console.log(`play ${req.method} ${type} ${hash.slice(0, 8)} -> ${id} (${took()}) ${req.socket.remoteAddress} ${(req.headers['user-agent'] || '-').slice(0, 90)}`);
      const tt = url.searchParams.get('id') || '';
      watcher.opened({
        type, hash, name, files, fileId: id, id: /^tt\d+(:\d+:\d+)?$/.test(tt) ? tt : '',
        ip: (req.socket.remoteAddress || '').replace('::ffff:', ''), ua: req.headers['user-agent'],
      });
      const f = encodeURIComponent(name === '-' ? 'video' : name);
      res.writeHead(302, { Location: `${addr().torrserver}/stream/${f}?link=${hash}&index=${id}&play` });
      return res.end();
    }
    send(res, 404, { err: 'not found' });
  };
}

async function main() {
  const env = process.env;
  env.DATA_DIR ||= path.join(__dirname, 'data');
  const ports = { app: Number(env.APP_PORT) || 7000, https: Number(env.HTTPS_PORT) || 7443, ts: Number(env.TS_PORT) || 8090 };
  const tsUrl = env.TS_URL || 'http://torrserver:8090'; // inside Docker; the TV gets the home address instead
  // host.docker.internal only resolves inside Docker Desktop.
  hiddenCallers = await require('node:dns').promises.lookup('host.docker.internal').then(() => true, () => false);
  if (hiddenCallers) console.log('Docker Desktop: callers\' addresses are hidden, so the panel cannot tell home from away');
  const file = path.join(env.DATA_DIR, 'config.json');
  const cfg = await S.loadConfig(file);
  if (!cfg.host && S.isIPv4(env.HOST_IP)) cfg.host = env.HOST_IP; // the install script finds it on the machine
  if (!cfg.storage.gb) { // a fair share of the free disk, at most 30 GB
    const d = await fsp.statfs(env.DATA_DIR).catch(() => null);
    cfg.storage.gb = d ? Math.max(2, Math.min(30, Math.floor((d.bavail * d.bsize * 0.4) / 1024 ** 3))) : 10;
  }
  await S.saveConfig(file, cfg);

  const watcher = createWatcher({ tsUrl, torrentio: TORRENTIO, dataDir: env.DATA_DIR, settings: () => cfg });
  watcher.start().catch((e) => console.error('watcher did not start', e.message));
  const tunnel = createTunnelLogged(watcher);

  // TorrServer may start after us: keep trying until it has our settings.
  const applyTs = () => S.applyTorrServer(tsUrl, cfg).then((changed) => changed && console.log('TorrServer settings applied'));
  (async function first() {
    for (let wait = 2000; ; wait = Math.min(wait * 2, 60000)) {
      try {
        return await applyTs();
      } catch (e) {
        console.error('TorrServer not ready:', e.message);
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  })();

  // The home network certificate, renewed daily while the home address is in use.
  let cert = { until: 0, error: '' };
  let tlsServer = null;
  let handler = null;
  async function renew() {
    if (cfg.access.mode !== 'home') return;
    try {
      const c = await S.homeCert(path.join(env.DATA_DIR, 'tls'));
      cert = { until: c.until, error: c.error || '' };
      if (c.error) watcher.problem('Could not renew the home network certificate');
      if (tlsServer) tlsServer.setSecureContext({ key: c.key, cert: c.cert });
      else {
        tlsServer = https.createServer({ key: c.key, cert: c.cert }, (req, res) => handler(req, res));
        tlsServer.listen(7443, () => console.log(`https ready :7443 (published as ${ports.https})`));
      }
    } catch (e) {
      cert = { until: cert.until, error: e.message };
      console.error('certificate:', e.message);
      watcher.problem('Could not get the home network certificate');
    }
  }
  setInterval(renew, 864e5);
  const onAccess = () => {
    tunnel.set(cfg.access.mode === 'cloudflare' ? cfg.access.token : '');
    renew();
  };
  onAccess();

  // Updates: a release newer than this one on GitHub (UPDATE_REPO = owner/name).
  let latest = null;
  async function checkUpdate() {
    if (!env.UPDATE_REPO) return;
    const r = await fetch(`https://api.github.com/repos/${env.UPDATE_REPO}/releases/latest`, { signal: AbortSignal.timeout(10000) }).catch(() => null);
    const tag = r && r.ok && (await r.json()).tag_name;
    if (tag) latest = tag.replace(/^v/, '');
  }
  checkUpdate();
  setInterval(checkUpdate, 864e5);
  const newer = (a, b) => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

  const route = createApp({
    env, cfg, file, watcher, tunnel, ports, tsUrl, applyTs, onAccess,
    certInfo: () => ({ ...cert, active: cfg.access.mode === 'home' }),
    update: () => (latest && newer(latest, VERSION) ? { version: latest, repo: env.UPDATE_REPO } : null),
  });
  handler = async (req, res) => {
    try {
      await route(req, res);
    } catch (e) {
      if (!e.code || typeof e.code !== 'number') console.error(req.url.replace(cfg.secret, '***'), e.message, e.cause?.code || '');
      if (!res.headersSent) send(res, typeof e.code === 'number' ? e.code : 502, typeof e.code === 'number' ? { err: e.message } : { streams: [] }, true);
    }
  };
  http.createServer(handler).listen(Number(env.PORT) || 7000, () => console.log(`${NAME} ${VERSION} ready :${env.PORT || 7000} (published as ${ports.app})`));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { tunnel.stop(); watcher.save().finally(() => process.exit(0)); });
}

function createTunnelLogged(watcher) {
  return S.createTunnel({ error: (k, m) => { console.error(k, m); watcher.problem('The Cloudflare tunnel stopped'); } });
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { toServer, pickFile, createApp, manifest, NAME };
