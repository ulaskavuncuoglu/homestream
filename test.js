// node test.js  ->  silent means it passed
const assert = require('node:assert');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { toServer, pickFile, createApp, manifest } = require('./server.js');
const S = require('./setup.js');
const { createWatcher, fileRange, readyAhead, strip, verdict, deviceName } = require('./watcher.js');

const B = 'http://192.168.1.50:7000/secret';
const s = toServer({
  name: 'Torrentio\n4k HDR', title: 'x', infoHash: 'abc', fileIdx: 6,
  behaviorHints: { bingeGroup: 'torrentio|4k', filename: 'Some Film.mkv' },
}, 'series', B);
assert.strictEqual(s.url, `${B}/play/series/abc/6/Some%20Film.mkv`);
assert.strictEqual(s.name, 'Homestream\n4k HDR');
assert.strictEqual(s.behaviorHints.bingeGroup, `${manifest.id}|torrentio|4k`);
assert.strictEqual(s.behaviorHints.notWebReady, true);
assert.ok(!('infoHash' in s)); // or the TV would use its own engine
assert.strictEqual(toServer({ infoHash: 'h' }, 'movie', B).url, `${B}/play/movie/h/-/-`);
assert.strictEqual(toServer({ url: 'http://elsewhere' }, 'movie', B), null);

// A real case (a Breaking Bad S01 pack): Torrentio says fileIdx 6 for S01E03, but 7 is S01E01 in TorrServer.
const pack = [
  { id: 1, length: 2e6, path: 'p/0' },
  { id: 7, length: 10e9, path: 'p/Breaking Bad  S01E01  Pilot.mkv' },
  { id: 9, length: 7e9, path: 'p/Breaking Bad  S01E03  River.mkv' },
];
assert.strictEqual(pickFile(pack, 'series', '6', 'Breaking Bad  S01E03  River.mkv'), 9); // the name wins
assert.strictEqual(pickFile(pack, 'series', '0', '-'), 1); // no name, series: fileIdx + 1
const movie = [{ id: 1, length: 5e4, path: 'm/sample.mkv' }, { id: 2, length: 9e9, path: 'm/Film.mkv' }];
assert.strictEqual(pickFile(movie, 'movie', '0', '-'), 2); // no name, movie: the largest file
assert.ok(toServer({ infoHash: 'h' }, 'series', B, 'tt1:4:3').url.endsWith('/-/-?id=tt1:4:3'));

// File range, ready part, strip
const files = [{ id: 1, length: 100 }, { id: 2, length: 50 }];
assert.deepStrictEqual(fileRange(files, 2, 10, 12), { a: 10, b: 14 });
assert.strictEqual(fileRange(files, 2, 10, 3), null);
assert.strictEqual(readyAhead(new Set([3, 4, 5, 7]), 3, 9), 3);
assert.deepStrictEqual(strip(new Set([0, 1, 2]), { a: 0, b: 3 }, 2), [1, 0.5]);
assert.strictEqual(deviceName('192.168.1.9', 'libmpv', {}), 'Computer');
assert.strictEqual(deviceName('192.168.1.9', 'libmpv', { '192.168.1.9': 'Living room TV' }), 'Living room TV');

const P = { seen: true, need: 20, rate: 12, aheadMin: 0.5, toEnd: false, starving: false, seeds: 15 };
assert.strictEqual(verdict({ up: false }).state, 'down');
assert.strictEqual(verdict({ up: true, play: null }).state, 'idle');
assert.strictEqual(verdict({ up: true, play: { ...P, seen: false } }).state, 'opening');
assert.strictEqual(verdict({ up: true, play: P }).state, 'behind');
assert.strictEqual(verdict({ up: true, play: { ...P, rate: 30 } }).state, 'filling');
assert.strictEqual(verdict({ up: true, play: { ...P, aheadMin: 8 } }).state, 'smooth');
assert.strictEqual(verdict({ up: true, play: { ...P, starving: true } }).state, 'waiting');

// ---------- setup.js ----------
assert.strictEqual(S.torrentioOptions('https://torrentio.strem.fun/sort=qualitysize|realdebrid=KEY|language=turkish/manifest.json'), 'sort=qualitysize|language=turkish');
assert.strictEqual(S.torrentioOptions('stremio://torrentio.strem.fun/providers=yts/manifest.json'), 'providers=yts');
assert.strictEqual(S.torrentioOptions(''), '');
assert.throws(() => S.torrentioOptions('https://example.com/a/b'));
for (const ip of ['192.168.1.5', '10.0.0.1', '172.20.1.1', '100.101.1.1', '127.0.0.1', '::ffff:192.168.1.5', '::1']) assert.ok(S.isPrivate(ip), ip);
for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '', 'x']) assert.ok(!S.isPrivate(ip), ip);
assert.ok(S.isIPv4('192.168.1.50') && !S.isIPv4('192.168.1.256') && !S.isIPv4('a.b.c.d'));
assert.strictEqual(S.homeUrl('192.168.1.50', 7443), 'https://192-168-1-50.local-ip.medicmobile.org:7443');
const ports = { app: 7000, https: 7443, ts: 8090 };
const cfg0 = { ...S.defaults(), host: '192.168.1.50' };
assert.deepStrictEqual(S.addresses(cfg0, ports), { list: 'https://192-168-1-50.local-ip.medicmobile.org:7443', play: 'http://192.168.1.50:7000', torrserver: 'http://192.168.1.50:8090' });
assert.strictEqual(S.addresses({ ...cfg0, access: { mode: 'custom', url: 'https://tv.x.test' } }, ports).list, 'https://tv.x.test');
const pw = S.hashPassword('correct horse');
assert.ok(S.checkPassword('correct horse', pw) && !S.checkPassword('wrong', pw) && !S.checkPassword(undefined, pw) && !S.checkPassword('x', null));

(async () => {
  // The connection test says which step failed.
  const ok = async () => ({ address: '192.168.1.50' });
  const id = manifest.id;
  const answer = (body, status = 200) => async () => new Response(JSON.stringify(body), { status });
  let steps = await S.testConnection('https://tv.x.test', 'sec', id, answer({ id }), ok);
  assert.deepStrictEqual(steps.map((x) => x.ok), [true, true, true]);
  steps = await S.testConnection('https://tv.x.test', 'sec', id, answer({ id: 'other' }), ok);
  assert.deepStrictEqual(steps.map((x) => x.ok), [true, true, false]);
  steps = await S.testConnection('https://tv.x.test', 'sec', id, async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ERR_TLS_CERT_ALTNAME_INVALID' } }); }, ok);
  assert.ok(!steps[1].ok && /certificate/.test(steps[1].text));
  steps = await S.testConnection('https://nope.x.test', 'sec', id, answer({ id }), async () => { throw new Error('ENOTFOUND'); });
  assert.deepStrictEqual(steps.map((x) => x.ok), [false]);
  steps = await S.testConnection('http://tv.x.test', 'sec', id, answer({ id }), ok);
  assert.ok(!steps[0].ok && /https/.test(steps[0].text));
  // A download that is not the certificate is refused.
  await assert.rejects(S.homeCert(fs.mkdtempSync(path.join(os.tmpdir(), 'hs-tls-')), async () => new Response('junk')));

  // TorrServer gets our settings, and only when something differs (a change drops what is playing).
  const tsSettings = { CacheSize: 1, UseDisk: false, TorrentsSavePath: '', RemoveCacheOnDrop: false, ConnectionsLimit: 25, DownloadRateLimit: 0, UploadRateLimit: 0, DisableUpload: false, TorrentDisconnectTimeout: 30, PreloadCache: 50 };
  let sets = 0;
  const H = 'a'.repeat(40);
  const ts = { read: 5e6, written: 1e5, reader: 0, readers: 1, cacheCalls: 0, off: false };
  const tsSrv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d)).on('end', () => {
      if (ts.off) return res.writeHead(500).end();
      if (req.url === '/settings') {
        const q = JSON.parse(b);
        if (q.action === 'set') { sets++; Object.assign(tsSettings, q.sets); return res.end(''); }
        return res.end(JSON.stringify(tsSettings));
      }
      if (req.url === '/torrents') return res.end(JSON.stringify([{ hash: H, bytes_read: ts.read, bytes_written: ts.written, loaded_size: ts.read, connected_seeders: 7 }]));
      ts.cacheCalls++;
      const Pieces = Object.fromEntries([0, 1, 2, 3].map((i) => [i, { Id: i, Completed: true }]));
      res.end(JSON.stringify({ PiecesLength: 1e6, PiecesCount: 10, Filled: 4e6, Pieces, Readers: ts.readers ? [{ Reader: ts.reader }] : [] }));
    });
  }).listen(0);
  await new Promise((r) => tsSrv.once('listening', r));
  const tsUrl = `http://127.0.0.1:${tsSrv.address().port}`;
  const cfgTs = { ...S.defaults(), storage: { gb: 20, removeOnClose: true }, network: { connections: 150, down: 8, up: 0, share: true } };
  assert.strictEqual(await S.applyTorrServer(tsUrl, cfgTs), true);
  assert.strictEqual(tsSettings.CacheSize, 20 * 1024 ** 3);
  assert.strictEqual(tsSettings.DownloadRateLimit, 977); // 8 Mbps in KB/s
  assert.ok(tsSettings.UseDisk && tsSettings.RemoveCacheOnDrop && tsSettings.TorrentsSavePath === '/opt/ts/cache');
  assert.strictEqual(tsSettings.PreloadCache, 50); // what we do not manage stays
  assert.strictEqual(await S.applyTorrServer(tsUrl, cfgTs), false);
  assert.strictEqual(sets, 1);

  // ---------- the watcher ----------
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-'));
  const live = { devices: {}, timezone: 'Europe/Istanbul', history: { keepDays: 0 } };
  const make = () => createWatcher({ tsUrl, torrentio: 'http://127.0.0.1:1', dataDir, settings: () => live, log: { error() {} } });
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  const step = async (w, ms = 2000) => { clock += ms; await w.tick(); };

  let w = make();
  await w.load();
  await w.tick();
  assert.strictEqual((await w.state()).usage.total.in, 0); // what was downloaded before startup does not count
  ts.read += 3e6; ts.written += 2e5;
  await step(w);
  assert.deepStrictEqual((await w.state()).usage.total, { in: 3e6, tv: 0, up: 2e5 });
  assert.strictEqual(ts.cacheCalls, 0); // nothing playing: /cache is never read

  w.opened({ type: 'movie', id: '', hash: H, name: 'Film.2160p.DV.mkv', files: [{ id: 1, length: 10e6, path: 'Film.2160p.DV.mkv' }], fileId: 1, ip: '10.0.0.9', ua: 'ExoPlayerLib' });
  await step(w);
  ts.reader = 2;
  await step(w);
  let st = await w.state();
  assert.strictEqual(st.usage.total.tv, 2e6);
  assert.strictEqual(st.play.aheadBytes, 2e6);
  assert.deepStrictEqual(st.play.quality, ['4K', 'Dolby Vision']);
  assert.strictEqual(st.play.device, 'Android device');
  live.devices = { '10.0.0.9': 'Living room TV' }; // named in Settings: the name shows at once, the history too
  st = await w.state();
  assert.ok(st.play.device === 'Living room TV' && st.play.named && st.last.device === 'Living room TV');
  assert.deepStrictEqual(w.devices().map((d) => [d.ip, d.kind, d.name]), [['10.0.0.9', 'Android device', 'Living room TV']]);

  ts.reader = 4; // out of data, the TV waits
  for (let i = 0; i < 6; i++) await step(w);
  st = await w.state();
  assert.strictEqual(st.verdict.state, 'waiting');
  assert.match(st.problem.text, /^Waited for data/);

  for (let i = 0; i < 15; i++) await step(w);
  const k = w.history().rows[0].k;
  let rec = await w.watched(k);
  assert.strictEqual(rec.waits, 1);
  assert.ok(rec.waitMs > 20000 && rec.tv === 4e6 && rec.trace.length >= 1);
  assert.ok(!('hash' in rec) && !('ip' in rec));

  ts.readers = 0; // closed after 8 s; /cache goes quiet after 55 s so TorrServer can free the disk
  for (let i = 0; i < 5; i++) await step(w);
  assert.strictEqual((await w.state()).play, null);
  for (let i = 0; i < 40; i++) await step(w);
  const calls = ts.cacheCalls;
  for (let i = 0; i < 40; i++) await step(w);
  assert.strictEqual(ts.cacheCalls, calls);

  await w.save(); // totals, history and traces survive a restart
  const total = (await w.state()).usage.total;
  w = make();
  await w.load();
  await w.tick();
  assert.deepStrictEqual((await w.state()).usage.total, total);
  rec = await w.watched(k);
  assert.ok(rec.waits === 1 && rec.trace.length >= 1);
  assert.ok(w.exportAll().history.length === 1 && !('hash' in w.exportAll().history[0]));

  // Keep for 30 days: a viewing 40 days old goes, with its trace.
  live.history.keepDays = 30;
  clock += 40 * 864e5;
  await w.save();
  assert.strictEqual(w.history().rows.length, 0);
  assert.ok(!fs.existsSync(path.join(dataDir, 'traces', `${k}.json`)));
  live.history.keepDays = 0;

  // Clear forgets viewings and problems, the totals stay.
  w.opened({ type: 'movie', id: '', hash: H, name: 'B.mkv', files: [{ id: 1, length: 10e6, path: 'B.mkv' }], fileId: 1, ip: '', ua: '' });
  ts.readers = 1; ts.reader = 1;
  await step(w); await step(w);
  ts.readers = 0;
  for (let i = 0; i < 40; i++) await step(w);
  assert.strictEqual(w.history().rows.length, 1);
  w.problem('Something');
  await w.clear();
  assert.strictEqual(w.history().rows.length, 0);
  assert.strictEqual((await w.state()).problem, null);
  assert.deepStrictEqual((await w.state()).usage.total.in > 0, true);

  ts.off = true;
  await step(w);
  assert.strictEqual((await w.state()).verdict.state, 'down');
  ts.off = false;
  fs.writeFileSync(path.join(dataDir, 'state.json'), '{broken'); // a broken file is set aside, not deleted
  w = make();
  await w.load();
  assert.ok(fs.readdirSync(dataDir).some((f) => f.includes('.broken-')));
  Date.now = realNow;

  // ---------- the panel's doors ----------
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-app-'));
  const file = path.join(appDir, 'config.json');
  const cfg = await S.loadConfig(file);
  cfg.host = '192.168.1.50';
  let tunnelToken = '';
  const route = createApp({
    env: { DATA_DIR: appDir }, cfg, file, watcher: w, ports, tsUrl, applyTs: () => S.applyTorrServer(tsUrl, cfg),
    tunnel: { status: () => ({ state: 'off' }), set: (t) => (tunnelToken = t) },
    onAccess: () => {}, certInfo: () => ({ until: 0 }), update: () => null,
  });
  const app = http.createServer((req, res) => route(req, res).catch((e) => res.writeHead(typeof e.code === 'number' ? e.code : 500).end(e.message))).listen(0);
  await new Promise((r) => app.once('listening', r));
  const base = `http://127.0.0.1:${app.address().port}`;
  let jar = '';
  const call = async (p, { body, headers = {}, method } = {}) => {
    const r = await fetch(base + p, { method: method || (body ? 'POST' : 'GET'), headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(jar ? { cookie: jar } : {}), ...headers }, body: body && JSON.stringify(body), redirect: 'manual' });
    const c = r.headers.get('set-cookie');
    if (c) jar = c.split(';')[0];
    return r;
  };
  const tunnel = { 'cf-connecting-ip': '8.8.8.8' };

  assert.strictEqual((await call('/api/session')).status, 200);
  assert.strictEqual((await call('/api/state')).status, 401); // nothing without signing in
  assert.strictEqual((await call('/api/setup', { body: { password: 'long enough' }, headers: tunnel })).status, 404); // the first visit only from home
  assert.strictEqual((await call('/api/setup', { body: { password: 'short' } })).status, 400);
  assert.strictEqual((await call('/api/setup', { body: { password: 'long enough' }, headers: { origin: 'https://evil.test' } })).status, 403);
  assert.strictEqual((await call('/api/setup', { body: { password: 'long enough', timezone: 'Europe/Istanbul' } })).status, 200);
  assert.ok(jar.startsWith('session='));
  assert.strictEqual((await call('/api/setup', { body: { password: 'another one' } })).status, 409); // once only
  assert.strictEqual((await call('/api/state')).status, 200);
  assert.strictEqual(cfg.timezone, 'Europe/Istanbul');

  // settings: each section checks what it gets
  const put = (section, values) => call('/api/settings', { body: { section, values } });
  assert.strictEqual((await put('connection', { host: 'nope', mode: 'home' })).status, 400);
  assert.strictEqual((await put('connection', { host: '192.168.1.50', mode: 'cloudflare', url: 'https://tv.x.test', token: 'short' })).status, 400);
  assert.strictEqual((await put('connection', { host: '192.168.1.50', mode: 'custom', url: 'http://tv.x.test' })).status, 400);
  const tok = 'eyJ'.padEnd(80, 'A');
  let v = await (await put('connection', { host: '192.168.1.50', mode: 'cloudflare', url: 'https://tv.x.test/', token: tok })).json();
  assert.ok(v.addon === `https://tv.x.test/${cfg.secret}/manifest.json` && v.access.tokenSet && !JSON.stringify(v).includes(tok)); // the token never goes back out
  v = await (await put('connection', { host: '192.168.1.50', mode: 'cloudflare', url: 'https://tv.x.test', token: '' })).json(); // empty keeps the saved one
  assert.strictEqual(cfg.access.token, tok);
  assert.strictEqual((await put('storage', { gb: 0, removeOnClose: true })).status, 400);
  assert.strictEqual((await put('storage', { gb: 3, removeOnClose: false })).status, 200);
  await new Promise((r) => setTimeout(r, 50)); // TorrServer gets the settings after the panel's answer
  assert.strictEqual(tsSettings.CacheSize, 3 * 1024 ** 3);
  assert.strictEqual((await put('network', { connections: 5, down: 0, up: 0, share: true })).status, 400);
  assert.strictEqual((await put('sources', { torrentio: 'https://torrentio.strem.fun/realdebrid=K|sort=size/manifest.json' })).status, 200);
  assert.strictEqual(cfg.torrentio, 'sort=size');
  assert.strictEqual((await put('history', { keepDays: 7 })).status, 400);
  assert.strictEqual((await put('system', { timezone: 'Mars/Base' })).status, 400);
  assert.strictEqual((await put('devices', { devices: { '10.0.0.9': ' Salon TV ', '10.0.0.8': '' } })).status, 200);
  assert.deepStrictEqual(cfg.devices, { '10.0.0.9': 'Salon TV' });
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.strictEqual(saved.torrentio, 'sort=size');
  assert.strictEqual((fs.statSync(file).mode & 0o777).toString(8), '600'); // it holds the tunnel token

  // the addon only answers on its secret path
  assert.strictEqual((await call('/wrong/manifest.json')).status, 404);
  assert.strictEqual((await (await call(`/${cfg.secret}/manifest.json`, { headers: tunnel })).json()).id, manifest.id);

  // home only: through the tunnel the panel is not there, even signed in
  assert.strictEqual((await call('/api/state', { headers: tunnel })).status, 404);
  assert.strictEqual((await call('/', { headers: tunnel })).status, 404);
  await put('security', { homeOnly: false });
  assert.strictEqual((await call('/api/state', { headers: tunnel })).status, 200);

  // a new password signs every other browser out; ten wrong ones lock the door
  const old = jar;
  assert.strictEqual((await call('/api/password', { body: { current: 'wrong', next: 'new password' } })).status, 400);
  assert.strictEqual((await call('/api/password', { body: { current: 'long enough', next: 'new password' } })).status, 200);
  const mine = jar;
  jar = old;
  assert.strictEqual((await call('/api/state')).status, 401);
  jar = '';
  for (let i = 0; i < 10; i++) assert.strictEqual((await call('/api/login', { body: { password: 'nope' }, headers: { 'x-forwarded-for': '9.9.9.9' } })).status, 401);
  assert.strictEqual((await call('/api/login', { body: { password: 'new password' }, headers: { 'x-forwarded-for': '9.9.9.9' } })).status, 429);
  assert.strictEqual((await call('/api/login', { body: { password: 'new password' } })).status, 200); // another address is not locked
  jar = mine;
  const before = cfg.secret;
  await call('/api/secret', { body: {} });
  assert.notStrictEqual(cfg.secret, before);
  assert.strictEqual((await call(`/${before}/manifest.json`)).status, 404);

  app.close();
  app.closeAllConnections();
  tsSrv.close();
  tsSrv.closeAllConnections();
  for (const d of [dataDir, appDir]) fs.rmSync(d, { recursive: true });
})().catch((e) => { console.error(e); process.exit(1); });
