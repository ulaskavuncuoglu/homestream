// The panel's eyes: reads TorrServer every 2 seconds and works out what is playing, whether it keeps up and how much
// went in and out. Daily totals and the history live in DATA_DIR/state.json, each viewing's speed trace in DATA_DIR/traces/<k>.json.
//
// The counters (verified with a rate-limited client on 2026-12-09):
//   bytes_read = downloaded from the internet   bytes_written = uploaded to other peers
//   what the TV has read = /cache Readers[].Reader (piece number) * PiecesLength
const fs = require('node:fs/promises');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const TICK = 2000;
const KEEP = 300; // the chart: 10 minutes
// Reading /cache extends a torrent's life by 60 s; asking forever would keep it open and never free the SSD.
// The first 60 s after the last reader are harmless, TorrServer waits 120 s before closing anyway. Then we go quiet.
const CACHE_GRACE = 55000;
const CLOSED = 8000; // no reader for this long means the film was closed; a shorter gap is a seek
const TRACE = 30000; // one point every 30 seconds in a viewing's record
const RESUME = 12 * 36e5; // the same file reopened within 12 hours is the same viewing
const days = new Map();
const dayIn = (tz) => { // 2026-12-09 in the server owner's time zone
  if (!days.has(tz)) days.set(tz, new Intl.DateTimeFormat('en-CA', { timeZone: tz }));
  return days.get(tz);
};

const mbps = (bytes, ms) => (ms > 0 ? (bytes * 8) / 1e6 / (ms / 1000) : 0);

// The piece range of the playing file inside the torrent. TorrServer sorts files by name, which may not be the
// torrent's real order in a pack. If the reader is outside the range this returns null and the panel draws no strip.
function fileRange(files, id, pieceLength, reader) {
  let start = 0;
  for (const f of files) {
    if (f.id === id) {
      const a = Math.floor(start / pieceLength);
      const b = Math.floor((start + f.length - 1) / pieceLength);
      return reader >= a && reader <= b ? { a, b } : null;
    }
    start += f.length;
  }
  return null;
}

// How many pieces are ready without a gap from the reader on.
function readyAhead(done, reader, last) {
  let i = reader;
  while (i <= last && done.has(i)) i++;
  return i - reader;
}

// Cuts the file into n slices: 1 = the whole slice is on the server, 0 = none of it.
function strip(done, { a, b }, n) {
  const out = [];
  const len = b - a + 1;
  for (let k = 0; k < n; k++) {
    const from = a + Math.floor((k * len) / n);
    const to = Math.max(from + 1, a + Math.floor(((k + 1) * len) / n));
    let have = 0;
    for (let i = from; i < to; i++) if (done.has(i)) have++;
    out.push(Math.round((have / (to - from)) * 100) / 100);
  }
  return out;
}

const n0 = (v) => (v < 10 ? Math.round(v * 10) / 10 : Math.round(v));

// The one sentence at the top of the panel.
function verdict({ up, play }) {
  if (!up) return { state: 'down', title: 'TorrServer is not answering', detail: 'Nothing can play until it is back.' };
  if (!play) return { state: 'idle', title: 'Nothing is playing', detail: '' };
  if (!play.seen) return { state: 'opening', title: 'Opening', detail: 'Looking for people who share it.' };
  const { need, rate, aheadMin, toEnd, starving, seeds } = play;
  if (toEnd) return { state: 'smooth', title: 'Playing smoothly', detail: 'The rest is already on the server.' };
  const arriving = need ? `${n0(rate)} Mbps is arriving, it needs ${n0(need)}.` : `${n0(rate)} Mbps is arriving.`;
  const people = `${seeds} ${seeds === 1 ? 'person is' : 'people are'} sharing it.`;
  if (starving) return { state: 'waiting', title: 'Waiting for data', detail: `${arriving} ${people}` };
  if (aheadMin !== null && aheadMin >= 2) return { state: 'smooth', title: 'Playing smoothly', detail: people };
  if (need && rate < need) return { state: 'behind', title: 'Falling behind', detail: `${arriving} ${people}` };
  return { state: 'filling', title: 'Building the buffer', detail: arriving };
}

function quality(name) {
  const out = [];
  const has = (re) => re.test(name);
  if (has(/2160p|\b4k\b|uhd/i)) out.push('4K');
  else if (has(/1080p/i)) out.push('1080p');
  else if (has(/720p/i)) out.push('720p');
  if (has(/\bDV\b|dolby.?vision|\bdovi\b/i)) out.push('Dolby Vision');
  if (has(/HDR10(\+|plus|p\b)/i)) out.push('HDR10+');
  else if (has(/\bHDR/i)) out.push('HDR');
  return out;
}

const https = (u) => (/^https:\/\//.test(u || '') ? u : '');
const cleanName = (name) => name.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[._]+/g, ' ').trim();

function deviceName(ip, ua, known) {
  if (known[ip]) return known[ip];
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Macintosh|Mac OS|Darwin/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'PC';
  if (/mpv|^Lavf\//i.test(ua)) return 'Computer'; // Stremio on the Mac and Windows plays with mpv
  if (/Android|ExoPlayer/i.test(ua)) return 'Android device'; // TVs too; the owner can name it in Settings
  return 'Another device';
}

const emptyStore = () => ({ since: Date.now(), total: { in: 0, tv: 0, up: 0 }, days: {}, history: [], problems: [] });

// settings() returns the live settings: devices (ip -> name), timezone, history.keepDays.
function createWatcher({ tsUrl, torrentio, dataDir, settings = () => ({}), log = console }) {
  const DAY = { format: (t) => dayIn(settings().timezone || 'UTC').format(t) };
  const named = () => settings().devices || {};
  const file = path.join(dataDir, 'state.json');
  const traceFile = (k) => path.join(dataDir, 'traces', `${k}.json`);
  let rev = 1; // bumped when the history list changes
  let store = emptyStore();
  let dirty = false;
  let canSave = false;

  let up = true;
  let version = '';
  let capacity = 0;
  let first = true;
  let prevAt = 0;
  const prev = new Map(); // hash -> { in, up }
  const samples = []; // [t, in, tv, up] Mbps
  let session = null; // ponytail: one viewer; with two devices at once the last one opened is shown
  let bufferUsed = 0;
  const source = { up: null, ms: null, at: 0 };
  let viewedAt = 0;
  const metaCache = new Map();
  const seenAt = new Map(); // ip -> { kind, at }: devices that played something since the start
  const device = (e) => named()[e.ip] || e.kind || e.device || 'Another device';

  const post = async (ep, body) => {
    const r = await fetch(`${tsUrl}/${ep}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error(`TorrServer ${ep} ${r.status}`);
    return r.json();
  };

  function add(kind, bytes) {
    if (!(bytes > 0)) return;
    const d = DAY.format(Date.now());
    const day = (store.days[d] ||= { in: 0, tv: 0, up: 0 });
    day[kind] += bytes;
    store.total[kind] += bytes;
    dirty = true;
  }

  function problem(text, title = '') {
    const last = store.problems[0];
    if (last && last.text === text && last.title === title && Date.now() - last.at < 600000) return; // same problem within 10 min
    store.problems.unshift({ at: Date.now(), text, title });
    store.problems.length = Math.min(store.problems.length, 500);
    dirty = true;
  }

  async function meta(type, id) {
    const tt = id.split(':')[0];
    if (!metaCache.has(tt)) {
      const r = await fetch(`https://v3-cinemeta.strem.io/meta/${type}/${tt}.json`, { signal: AbortSignal.timeout(15000) });
      const m = r.ok && (await r.json()).meta;
      if (!m) return null;
      if (metaCache.size > 50) metaCache.clear();
      metaCache.set(tt, m);
    }
    const m = metaCache.get(tt);
    const [, s, e] = id.split(':').map(Number);
    const ep = s !== undefined && (m.videos || []).find((v) => v.season === s && (v.episode ?? v.number) === e);
    return {
      title: m.name,
      sub: s !== undefined ? [`S${s} E${e}`, ep && (ep.name || ep.title)].filter(Boolean).join(', ') : String(m.year || m.releaseInfo || ''),
      poster: https(m.poster),
      background: https(m.background).replace('/background/medium/', '/background/big/'), // the large artwork behind the panel
      logo: https(m.logo),
      runtime: parseInt(m.runtime, 10) || 0,
    };
  }

  // Called by the addon on /play: who opened what, and which file.
  function opened({ type, id, hash, name, files, fileId, ip, ua }) {
    if (ip) seenAt.set(ip, { kind: deviceName(ip, ua || '', {}), at: Date.now() });
    const f = files.find((x) => x.id === fileId);
    const now = Date.now();
    if (session && session.hash === hash && session.fileId === fileId) {
      session.lastReader = now; // a seek or a reconnect
      return;
    }
    const fname = name !== '-' ? name : f.path.split('/').pop();
    session = {
      hash, fileId, files, size: f.length, name: fname, at: now, id: id || '',
      ip: ip || '', kind: deviceName(ip, ua || '', {}),
      title: cleanName(fname), sub: '', poster: '', background: '', logo: '', runtime: 0, quality: quality(fname),
      seen: false, lastReader: now, reader: null, movedAt: now, tv: [], rates: [], got: 0, entry: null, trace: [], bucket: null, run: 0, jumped: false, lastIn: 0, moved: false, wasStarving: false,
    };
    const s = session;
    if (id) {
      meta(type, id).then((m) => {
        if (!m) return;
        Object.assign(s, m);
        if (s.entry) Object.assign(s.entry, { title: s.title, sub: s.sub, poster: s.poster, background: s.background, logo: s.logo, runtime: s.runtime });
        rev++;
        dirty = true;
      }).catch((e) => log.error('cinemeta', e.message));
    }
  }

  // Starts a viewing's record, or carries on the last one if the same file was watched a moment ago.
  function remember(s) {
    const i = store.history.findIndex((r) => r.hash === s.hash && r.name === s.name && s.at - r.end < RESUME);
    const same = i >= 0 ? store.history.splice(i, 1)[0] : null;
    s.entry = {
      ...(same || { k: s.at, at: s.at, got: 0, tv: 0, reach: 0, waits: 0, waitMs: 0 }),
      hash: s.hash, name: s.name, title: s.title, sub: s.sub, poster: s.poster, background: s.background, logo: s.logo,
      runtime: s.runtime, quality: s.quality, size: s.size, ip: s.ip, kind: s.kind, end: s.at,
    };
    if (same) {
      try {
        s.trace = JSON.parse(readFileSync(traceFile(same.k), 'utf8'));
      } catch {} // no trace on disk: it starts here
    }
    store.history.unshift(s.entry);
    store.history.length = Math.min(store.history.length, 3000);
    rev++;
    dirty = true;
  }

  // A viewing's record: how far it got, how often it waited, its speed trace.
  function record(s, now, dt, moved) {
    const e = s.entry;
    e.end = now;
    e.tv += moved;
    if (moved) s.moved = true;
    // Players peek at the index at the end of the file when they open it, so a spot counts as watched only after a minute of video was read there.
    s.run = moved ? s.run + moved : s.jumped ? 0 : s.run;
    const minute = s.runtime ? s.size / s.runtime : 50e6;
    if (s.run >= Math.min(minute, s.size / 10) && s.frac !== null && s.frac !== undefined) e.reach = Math.max(e.reach, s.toEnd && s.frac > 0.97 ? 1 : s.frac);
    const starving = s.starving && s.moved; // waiting for the very first data is not a stall
    if (starving) {
      if (!s.wasStarving) {
        e.waits++;
        rev++;
      }
      e.waitMs += dt;
    }
    s.wasStarving = starving;
    const b = (s.bucket ||= { t: now - dt, in: 0, tv: 0 });
    b.in += s.lastIn;
    b.tv += moved;
    if (now - b.t >= TRACE) {
      const r = (v) => Math.round(mbps(v, now - b.t) * 10) / 10;
      s.trace.push([Math.round((now - e.at) / 1000), r(b.in), r(b.tv)]);
      s.bucket = null;
    }
    dirty = true;
  }

  async function readCache(s, now, dt) {
    const c = await post('cache', { action: 'get', hash: s.hash });
    const pl = c.PiecesLength || 0;
    const readers = (c.Readers || []).map((r) => r.Reader);
    if (!pl || !readers.length) {
      s.starving = false;
      return;
    }
    const pos = readers.reduce((a, b) => (Math.abs(b - (s.reader ?? 0)) < Math.abs(a - (s.reader ?? 0)) ? b : a));
    if (!s.seen) {
      s.seen = true;
      remember(s);
    }
    s.lastReader = now;
    let moved = 0;
    s.jumped = false;
    if (s.reader !== null && pos !== s.reader) {
      const bytes = (pos - s.reader) * pl;
      // A device at home can pull about 60 MB/s at most; anything more is a seek and is not counted.
      if (bytes > 0 && bytes <= 60e6 * (dt / 1000) + pl) moved = bytes;
      else s.jumped = true;
      s.movedAt = now;
    }
    s.reader = pos;
    add('tv', moved);
    s.tv.push([now, moved]);

    const done = new Set();
    for (const p of Object.values(c.Pieces || {})) if (p.Completed) done.add(p.Id);
    const range = fileRange(s.files, s.fileId, pl, pos);
    const last = range ? range.b : (c.PiecesCount || 1) - 1;
    const ahead = readyAhead(done, pos, last);
    s.aheadBytes = ahead * pl;
    s.toEnd = !!range && pos + ahead >= range.b; // the last piece may be shared with the next file and arrives last
    s.frac = range ? (pos - range.a) / Math.max(1, range.b - range.a) : null;
    s.strip = range ? strip(done, range, 240) : null;
    s.starving = ahead === 0 && now - s.movedAt > 4000;
    record(s, now, dt, moved);
  }

  const closed = (s) => s.seen && Date.now() - s.lastReader > CLOSED;

  function live() {
    const s = session;
    if (!s || closed(s)) return null;
    const need = s.runtime ? (s.size * 8) / 1e6 / (s.runtime * 60) : null;
    const rate = s.rates.length ? s.rates.reduce((a, b) => a + b, 0) / s.rates.length : 0;
    return {
      seen: s.seen, need, rate, starving: !!s.starving, toEnd: !!s.toEnd, seeds: s.seeds || 0,
      aheadMin: need && s.aheadBytes !== undefined ? (s.aheadBytes * 8) / 1e6 / need / 60 : null,
    };
  }

  async function tick() {
    const now = Date.now();
    const dt = prevAt ? now - prevAt : TICK;
    let list;
    try {
      list = (await post('torrents', { action: 'list' })) || [];
      up = true;
      prevAt = now; // stands still on a failed round, so the bytes after an outage are spread over it instead of showing a false spike
    } catch (e) {
      if (up) problem('TorrServer stopped answering');
      up = false;
      samples.push([now, 0, 0, 0]);
      if (samples.length > KEEP) samples.shift();
      return;
    }
    let dIn = 0;
    let dUp = 0;
    bufferUsed = 0;
    const alive = new Set();
    for (const t of list) {
      alive.add(t.hash);
      bufferUsed += t.loaded_size || 0;
      const cur = { in: t.bytes_read || 0, up: t.bytes_written || 0 };
      const was = prev.get(t.hash) || (first ? cur : { in: 0, up: 0 }); // at startup, do not count what was already downloaded
      const i = cur.in >= was.in ? cur.in - was.in : cur.in;
      const u = cur.up >= was.up ? cur.up - was.up : cur.up;
      prev.set(t.hash, cur);
      dIn += i;
      dUp += u;
      if (session && session.hash === t.hash) {
        session.seeds = t.connected_seeders || 0;
        session.rates.push(mbps(i, dt));
        if (session.rates.length > 10) session.rates.shift(); // 20 s average
        session.lastIn = i;
        if (session.entry) session.entry.got += i;
        else session.got += i;
      }
    }
    for (const h of prev.keys()) if (!alive.has(h)) prev.delete(h);
    first = false;
    add('in', dIn);
    add('up', dUp);

    const s = session;
    if (s) {
      if (now - s.lastReader < CACHE_GRACE && alive.has(s.hash)) {
        const had = s.entry;
        await readCache(s, now, dt).catch((e) => log.error('cache', e.message));
        if (!had && s.entry) s.entry.got += s.got;
      } else if (now - s.lastReader >= CACHE_GRACE) {
        await saveTrace(s);
        if (!s.seen) problem('Did not open on the device', s.sub ? `${s.title} ${s.sub}` : s.title);
        if (session === s) session = null;
        rev++;
      }
      if (s.starving && now - s.movedAt > 8000) {
        const p = live();
        if (p) problem(p.need ? `Waited for data: ${n0(p.rate)} of ${n0(p.need)} Mbps was arriving` : 'Waited for data', s.sub ? `${s.title} ${s.sub}` : s.title);
      }
    }
    if (session) session.tv = closed(session) ? [] : session.tv.filter(([t]) => now - t <= 20000);
    const tv = session ? session.tv.reduce((a, [, b]) => a + b, 0) : 0;
    const span = session && session.tv.length > 1 ? Math.max(TICK, now - session.tv[0][0]) : TICK;
    samples.push([now, mbps(dIn, dt), mbps(tv, span), mbps(dUp, dt)]);
    if (samples.length > KEEP) samples.shift();
  }

  // The addon reports every list request; while the panel is open we also ask once a minute.
  function sourceResult(ok, ms, error) {
    Object.assign(source, { up: ok, ms: ms ?? source.ms, at: Date.now() });
    if (ok) return;
    log.error('torrentio', error || '');
    problem('Torrentio did not answer');
  }

  async function slow() {
    if (Date.now() - viewedAt > 15000) return;
    if (Date.now() - source.at > 60000) {
      const t = Date.now();
      try {
        const r = await fetch(`${torrentio}/manifest.json`, { signal: AbortSignal.timeout(10000) });
        await r.arrayBuffer();
        sourceResult(r.ok, Date.now() - t, r.ok ? '' : String(r.status));
      } catch (e) {
        sourceResult(false, null, e.cause?.code || e.name);
      }
    }
    if (!version || !capacity) {
      version = (await (await fetch(`${tsUrl}/echo`, { signal: AbortSignal.timeout(5000) })).text()).trim();
      capacity = (await post('settings', { action: 'get' })).CacheSize || 0;
    }
  }

  async function state() {
    viewedAt = Date.now();
    const s = session;
    const p = live();
    const disk = await fs.statfs(dataDir).catch(() => null);
    const today = DAY.format(Date.now());
    const month = { in: 0, tv: 0, up: 0 };
    for (const [d, v] of Object.entries(store.days)) if (d.startsWith(today.slice(0, 7))) for (const k in month) month[k] += v[k];
    const days = [];
    const trouble = {};
    for (const p of store.problems) (trouble[DAY.format(p.at)] ||= []).push(p);
    for (let i = 29; i >= 0; i--) {
      const d = DAY.format(Date.now() - i * 864e5);
      days.push({ d, ...(store.days[d] || { in: 0, tv: 0, up: 0 }), problems: (trouble[d] || []).slice(0, 6) });
    }
    return {
      now: Date.now(),
      verdict: verdict({ up, play: p }),
      play: p && up ? {
        k: s.entry ? s.entry.k : null, title: s.title, sub: s.sub, background: s.background, logo: s.logo, device: device(s), named: !!named()[s.ip], quality: s.quality, size: s.size, runtime: s.runtime,
        ...p, aheadBytes: s.aheadBytes ?? 0, frac: s.frac ?? null, strip: s.strip ?? null,
      } : null,
      samples,
      usage: { since: store.since, total: store.total, month, today: store.days[today] || { in: 0, tv: 0, up: 0 }, days },
      rev, last: store.history[0] ? pub(store.history[0]) : null,
      problem: store.problems[0] || null,
      system: {
        torrserver: { up, version }, torrentio: { up: source.up, ms: source.ms },
        buffer: { used: bufferUsed, capacity },
        disk: disk ? { free: disk.bavail * disk.bsize, total: disk.blocks * disk.bsize } : null,
      },
    };
  }

  const pub = ({ hash, name, ip, kind, ...e }) => ({ ...e, device: device({ ip, kind, device: e.device }) });
  const history = () => ({ rev, rows: store.history.slice(0, 500).map(({ k, title, sub, poster, size, at, end, waits }) => ({ k, title, sub, poster, size, at, end, waits })) });
  async function watched(k) {
    const e = store.history.find((r) => r.k === k);
    if (!e) return null;
    const trace = session && session.entry === e ? session.trace : await fs.readFile(traceFile(k), 'utf8').then(JSON.parse).catch(() => []);
    return { ...pub(e), trace };
  }
  async function saveTrace(s) {
    if (!s || !s.entry || !s.trace.length) return;
    await fs.mkdir(path.join(dataDir, 'traces'), { recursive: true });
    await fs.writeFile(traceFile(s.entry.k), JSON.stringify(s.trace));
  }

  async function load() {
    try {
      store = { ...emptyStore(), ...JSON.parse(await fs.readFile(file, 'utf8')) };
    } catch (e) {
      if (e.code !== 'ENOENT') {
        // never overwrite a broken file, set it aside
        await fs.rename(file, `${file}.broken-${Date.now()}`).catch(() => {});
        log.error('state.json is unreadable, starting over:', e.message);
      }
    }
    canSave = true;
    dirty = true;
  }

  // History > Keep: drops viewings, problems and days older than that, with their traces.
  async function prune() {
    const keep = (settings().history || {}).keepDays;
    if (!keep) return;
    const from = Date.now() - keep * 864e5;
    const old = store.history.filter((r) => r.end < from && !(session && session.entry === r));
    if (!old.length && !store.problems.some((p) => p.at < from)) return;
    store.history = store.history.filter((r) => !old.includes(r));
    store.problems = store.problems.filter((p) => p.at >= from);
    const first = DAY.format(from);
    for (const d of Object.keys(store.days)) if (d < first) delete store.days[d];
    for (const r of old) await fs.rm(traceFile(r.k), { force: true });
    rev++;
    dirty = true;
  }

  // History > Clear: forgets every viewing and problem. The traffic totals stay.
  async function clear() {
    store.history = store.history.filter((r) => session && session.entry === r);
    store.problems = [];
    const keep = new Set(store.history.map((r) => `${r.k}.json`));
    for (const f of await fs.readdir(path.join(dataDir, 'traces')).catch(() => [])) if (!keep.has(f)) await fs.rm(path.join(dataDir, 'traces', f), { force: true });
    rev++;
    dirty = true;
    await save();
  }

  // Devices that played something: the ones in the history and the ones seen since the start.
  function devices() {
    const out = new Map();
    for (const r of [...store.history].reverse()) if (r.ip) out.set(r.ip, { ip: r.ip, kind: r.kind, at: r.end });
    for (const [ip, v] of seenAt) out.set(ip, { ip, kind: v.kind, at: Math.max(v.at, out.get(ip)?.at || 0) });
    for (const ip of Object.keys(named())) if (!out.has(ip)) out.set(ip, { ip, kind: '', at: 0 });
    return [...out.values()].map((d) => ({ ...d, name: named()[d.ip] || '' })).sort((a, b) => b.at - a.at);
  }

  const exportAll = () => ({ exported: Date.now(), since: store.since, total: store.total, days: store.days, history: store.history.map(({ hash, ...e }) => e), problems: store.problems });

  async function save() {
    if (!canSave) return;
    await prune();
    if (!dirty) return;
    dirty = false;
    try {
      await fs.mkdir(dataDir, { recursive: true });
      await saveTrace(session);
      await fs.writeFile(`${file}.tmp`, JSON.stringify(store));
      await fs.rename(`${file}.tmp`, file);
    } catch (e) {
      dirty = true;
      log.error('could not write state.json:', e.message);
    }
  }

  async function start() {
    await load();
    let busy = false;
    setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        await tick();
      } catch (e) {
        log.error('watcher', e.message);
      }
      busy = false;
    }, TICK);
    setInterval(() => slow().catch((e) => log.error('watcher', e.message)), 5000);
    setInterval(save, 30000);
  }

  return { start, save, load, tick, state, history, watched, opened, problem, sourceResult, devices, clear, exportAll, playing: () => !!live() };
}

module.exports = { createWatcher, fileRange, readyAhead, strip, verdict, quality, deviceName };
