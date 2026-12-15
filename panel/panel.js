// The panel: reads /api/state every 2 seconds and draws it. Titles come from outside, so text is only ever set with textContent.
const $ = (id) => document.getElementById(id);
let NAME = document.title; // replaced by the server's name at boot
const SVG = 'http://www.w3.org/2000/svg';

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
function svg(tag, attrs, text) {
  const n = document.createElementNS(SVG, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (text !== undefined) n.textContent = text;
  return n;
}
const put = (n, text) => { if (n.textContent !== text) n.textContent = text; };

function bytes(n) { // same base as Torrentio's list: 1024
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1000 && i < u.length - 1) { n /= 1024; i++; }
  return `${i < 2 || n >= 100 ? Math.round(n) : n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}
const rate = (v) => (v >= 10 || v < 0.05 ? String(Math.round(v)) : v.toFixed(1));
const dur = (min) => (min < 60 ? `${Math.floor(min)} min` : `${Math.floor(min / 60)} h ${Math.floor(min % 60)} min`);
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const hour = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const month = new Intl.DateTimeFormat('en-GB', { month: 'long' });
const lower = (t) => t.replace(/^Y/, 'y');
const secs = (ms) => { const n = Math.round(ms / 1000); return (n < 60 ? `${n} s` : `${Math.floor(n / 60)} min${n % 60 ? ` ${n % 60} s` : ''}`).replace(/ /g, '\u00a0'); };
const ymd = new Intl.DateTimeFormat('en-CA', {});
function when(t, now) {
  const min = Math.round((now - t) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (ymd.format(t) === ymd.format(now)) return hour.format(t);
  if (ymd.format(t) === ymd.format(now - 864e5)) return 'Yesterday';
  return day.format(t);
}

// Only the digits that change roll.
function reels(host) {
  const sr = el('span', 'visually-hidden');
  const row = el('span', 'reels');
  row.setAttribute('aria-hidden', 'true');
  host.append(sr, row);
  let shape = '';
  return (text) => {
    if (sr.textContent === text) return;
    sr.textContent = text;
    const next = text.replace(/\d/g, '0');
    if (next !== shape) {
      shape = next;
      row.replaceChildren(...[...text].map((ch) => {
        if (!/\d/.test(ch)) return el('span', '', ch);
        const r = el('span', 'reel');
        const col = el('span');
        for (let i = 0; i < 10; i++) col.append(el('span', '', i));
        col.style.transform = `translateY(-${ch}em)`;
        r.append(col);
        return r;
      }));
      return;
    }
    [...text].forEach((ch, i) => { if (/\d/.test(ch)) row.children[i].firstChild.style.transform = `translateY(-${ch}em)`; });
  };
}
const setIn = reels($('r-in'));
const setTv = reels($('r-tv'));
const setUp = reels($('r-up'));
const setAhead = reels($('ahead-n'));

function poster(box, url) {
  if (box.dataset.url === url) return;
  box.dataset.url = url;
  box.replaceChildren();
  if (!url) return;
  const img = el('img');
  img.alt = '';
  img.decoding = 'async';
  img.onerror = () => img.remove();
  img.src = url;
  box.append(img);
}

let state = null;

// The film strip: as many ticks as fit, each one a slice of the file.
function drawFilm(p) {
  if (!p.strip) return;
  const box = $('ticks');
  const n = Math.max(40, Math.min(p.strip.length, Math.floor((box.clientWidth + 3) / 6)));
  while (box.children.length < n) box.append(el('i'));
  while (box.children.length > n) box.lastChild.remove();
  const at = Math.min(n - 1, Math.floor(p.frac * n));
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * p.strip.length) / n);
    const b = Math.max(a + 1, Math.floor(((i + 1) * p.strip.length) / n));
    let have = 0;
    for (let k = a; k < b; k++) have += p.strip[k];
    const cls = i === at && !p.past ? 'c' : i <= at ? 'w' : have / (b - a) > 0.5 ? 'r' : '';
    if (box.children[i].className !== cls) box.children[i].className = cls;
  }
  const label = $('film-at');
  label.hidden = !!p.past;
  put(label, p.runtime ? dur(p.frac * p.runtime) : `${Math.round(p.frac * 100)}%`);
  const x = (at / (n - 1)) * (box.clientWidth - 3) + 1.5 - label.offsetWidth / 2;
  label.style.transform = `translateX(${Math.max(0, Math.min(box.clientWidth - label.offsetWidth, x))}px)`;
  put($('film-end'), p.runtime ? dur(p.runtime) : bytes(p.size));
  box.setAttribute('aria-label', `${Math.round(p.frac * 100)}% watched, ${bytes(p.aheadBytes)} ready after it`);
}

// The large artwork: the new one fades in over the old one once it has loaded.
function art(url) {
  const box = $('art');
  if (box.dataset.url === url) return;
  box.dataset.url = url;
  const old = [...box.children];
  const drop = () => old.forEach((o) => { o.classList.remove('on'); setTimeout(() => o.remove(), 1000); });
  $('hero').classList.toggle('has-art', !!url);
  if (!url) return drop();
  const img = el('img');
  img.alt = '';
  img.onload = () => { img.classList.add('on'); drop(); };
  img.onerror = () => { img.remove(); drop(); $('hero').classList.remove('has-art'); };
  img.src = url;
  box.append(img);
}

// Would this logo vanish on the dark ground (black Severance, navy Odyssey)? Averages the brightness of its visible pixels.
function darkLogo(img) {
  const c = el('canvas');
  c.width = 80;
  c.height = 31;
  const x = c.getContext('2d');
  x.drawImage(img, 0, 0, 80, 31);
  let sum = 0;
  let n = 0;
  try {
    const d = x.getImageData(0, 0, 80, 31).data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      sum += Math.max(d[i], d[i + 1], d[i + 2]);
      n++;
    }
  } catch {
    return false; // the image host does not allow it: leave the logo as it is
  }
  return n > 0 && sum / n < 130;
}

// The title: the film's own logo, or its name.
function titleArt(title, logo) {
  const n = $('now-title');
  const key = `${title}|${logo}`;
  if (n.dataset.key === key) return;
  n.dataset.key = key;
  n.textContent = title;
  if (!logo) return;
  const img = el('img');
  img.alt = title;
  img.crossOrigin = 'anonymous'; // needed to read its pixels
  img.onload = () => {
    if (n.dataset.key !== key) return;
    if (img.crossOrigin && darkLogo(img)) img.className = 'white';
    n.replaceChildren(img);
  };
  img.onerror = () => { // some images do not allow that: show them unchecked
    img.onerror = null;
    img.removeAttribute('crossorigin');
    img.src = logo;
  };
  img.src = logo;
}

function big(v, unit, label) {
  $('ahead').hidden = v === null;
  if (v === null) return;
  setAhead(v);
  put($('ahead-u'), unit);
  put($('ahead-l'), label);
}
function say(mood, title, detail) {
  document.body.dataset.mood = mood;
  put($('title-text'), title);
  put($('detail'), detail);
}
function what(it, facts) {
  art(it ? it.background || '' : '');
  $('hero').classList.toggle('empty', !it); // nothing watched yet: a wall of posters stands in for the artwork
  if (!it) wall();
  $('what').hidden = !it;
  if (!it) return;
  titleArt(it.title, it.logo);
  put($('now-sub'), it.sub);
  put($('now-facts'), facts);
}

// Well known films, by IMDb id; their posters come from Stremio's image host.
const POSTERS = 'tt0111161 tt0068646 tt0468569 tt1375666 tt0816692 tt0110912 tt0137523 tt0109830 tt0133093 tt0167260 tt0120737 tt0114369 tt0102926 tt0245429 tt1853728 tt0482571 tt0407887 tt0172495 tt0110357 tt0080684 tt0076759 tt0088763 tt0103064 tt6751668 tt1160419 tt15239678 tt4154796 tt7286456 tt0993846 tt2582802 tt0361748 tt0209144 tt0114814 tt0078748 tt0081505 tt0099685 tt0120815 tt2380307 tt0910970 tt0266697 tt15398776 tt1745960 tt0047478 tt0903747 tt0944947'.split(' ');
function wall() {
  const box = $('void');
  if (box.firstChild) return;
  const w = el('div', 'wall');
  const cols = 12;
  const per = Math.ceil(POSTERS.length / cols) + 2;
  for (let c = 0; c < cols; c++) {
    const col = el('div', 'wall__c');
    const ids = Array.from({ length: per }, (_, i) => POSTERS[(c * 7 + i * 5) % POSTERS.length]);
    for (const id of ids) {
      const img = el('img');
      img.alt = '';
      img.loading = 'lazy';
      img.onerror = () => { img.style.visibility = 'hidden'; };
      img.src = `https://images.metahub.space/poster/medium/${id}/img`;
      col.append(img);
    }
    w.append(col);
  }
  box.append(w);
}

function drawLive(s) {
  const p = s.play;
  const it = p || s.last; // when idle, the last film stays in the background
  what(it, it && (p ? [p.device, ...p.quality, bytes(p.size)].join(' · ') : `Watched ${lower(when(it.end, s.now))} on ${it.device}`));
  say(s.verdict.state, s.verdict.title, s.verdict.detail || (s.last ? 'The server is ready.' : `Play something in Stremio and pick a ${NAME} source.`));
  document.title = `${s.verdict.title} · ${NAME}`;
  if (!p || !p.seen) big(null);
  else {
    const label = p.toEnd ? 'ready, to the end' : 'ready ahead';
    if (p.aheadMin !== null) big(p.aheadMin >= 10 || p.aheadMin < 0.05 ? String(Math.floor(p.aheadMin)) : p.aheadMin.toFixed(1), 'min', label);
    else big(...bytes(p.aheadBytes).split(' '), label);
  }
  $('film').hidden = !(p && p.strip);
  if (p) drawFilm(p);

  const busy = p || s.samples.some((x) => x[1] + x[2] > 0.5);
  if (!busy) return past(lastWatched && s.last && lastWatched.k === s.last.k ? lastWatched : null); // when idle, the last viewing's traffic
  $('flow').hidden = false;
  const last = s.samples.at(-1) || [0, 0, 0, 0];
  const to = !p ? 'To your devices' : p.named ? `To ${p.device}` : p.device === 'Another device' ? 'To another device' : `To the ${p.device}`;
  rates(['From the internet', last[1]], [to, last[2]], ['Shared back', rate(last[3]), 'Mbps']);
  chart({ pts: s.samples.filter((x) => s.now - x[0] <= 600000), from: s.now - 600000, to: s.now, start: '10 min ago', end: 'now', need: p && p.need });
}

// A viewing from the history
function drawWatched(e) {
  what(e, [e.device, ...(e.quality || []), bytes(e.size)].join(' · '));
  const times = e.waits === 1 ? 'once' : e.waits === 2 ? 'twice' : `${e.waits} times`;
  const day0 = ymd.format(e.at) === ymd.format(Date.now()) ? 'Today' : day.format(e.at);
  const span = `${day0}, ${hour.format(e.at)} to ${hour.format(e.end)}.`;
  if (!e.tv) say('idle', 'Closed before it started', `${day0}, ${hour.format(e.at)}.`);
  else say(e.waits ? 'behind' : 'smooth', e.waits ? `Stopped to wait ${times}` : 'Played smoothly', e.waits ? `${span} ${secs(e.waitMs)} of waiting.` : span);
  document.title = `${e.title} · ${NAME}`;
  if (e.runtime && e.reach) big(String(Math.max(1, Math.round(e.reach * e.runtime))), 'min', `watched of ${dur(e.runtime)}`);
  else big(null);
  $('film').hidden = !e.reach;
  if (e.reach) drawFilm({ past: true, frac: e.reach, strip: new Array(240).fill(0), runtime: e.runtime, size: e.size, aheadBytes: 0 });

  past(e);
}

// The traffic of a finished viewing
function past(e) {
  const t = e ? e.trace : [];
  $('flow').hidden = t.length < 2;
  if (t.length < 2) return;
  const avg = (k) => t.reduce((n, x) => n + x[k], 0) / t.length;
  const [got, unit] = bytes(e.got).split(' ');
  rates(['Internet, average', avg(1)], ['Device, average', avg(2)], ['Downloaded', got, unit]);
  const pts = t.map((x) => [e.at + x[0] * 1000, x[1], x[2], 0]);
  chart({ pts, from: pts[0][0], to: pts.at(-1)[0], start: hour.format(pts[0][0]), end: hour.format(pts.at(-1)[0]), need: e.runtime ? (e.size * 8) / 1e6 / (e.runtime * 60) : null, past: true });
}

function rates([al, a], [bl, b], [cl, c, cu]) {
  put($('r-in-l'), al);
  setIn(rate(a));
  put($('r-tv-l'), bl);
  setTv(rate(b));
  put($('r-up-l'), cl);
  setUp(c);
  put($('r-up-u'), cu);
}

const STEPS = [5, 10, 20, 40, 60, 100, 200, 400, 800, 1600];
let chartMax = 0;
let geo = null;
function chart({ pts, from, to, start, end, need, past = false }) {
  const host = $('chart');
  const w = host.clientWidth;
  const h = host.clientHeight;
  const R = 34;
  const T = 10;
  const B = 38; // level with the month chart's baseline
  const top = Math.max(need ? need * 1.25 : 0, ...pts.map((x) => Math.max(x[1], x[2])), 1);
  const want = STEPS.find((v) => v >= top) || Math.ceil(top / 1000) * 1000;
  if (past || want > chartMax || want < chartMax / 2) chartMax = want; // keep the scale from jumping every second
  const x = (t) => ((t - from) / Math.max(1, to - from)) * (w - R);
  const y = (v) => T + (1 - Math.min(v, chartMax) / chartMax) * (h - T - B);
  const line = (k) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[k]).toFixed(1)}`).join('');
  const g = svg('svg', { role: 'img', 'aria-label': `Traffic, ${start} to ${end}` });
  for (const v of [0, chartMax / 2, chartMax]) {
    g.append(svg('line', { class: 'grid', x1: 0, x2: w - R, y1: y(v), y2: y(v) }));
    g.append(svg('text', { x: w, y: y(v) + 4, 'text-anchor': 'end' }, v));
  }
  if (pts.length > 1) {
    g.append(svg('path', { class: 'a-in', d: `${line(1)}L${x(pts.at(-1)[0])},${y(0)}L${x(pts[0][0])},${y(0)}Z` }));
    if (!past) g.append(svg('path', { class: 'l-up', d: line(3) }));
    g.append(svg('path', { class: 'l-in', d: line(1) }), svg('path', { class: 'l-tv', d: line(2) }));
  }
  if (need) {
    g.append(svg('line', { class: 'need', x1: 0, x2: w - R, y1: y(need), y2: y(need) }));
    g.append(svg('text', { class: 't-need', x: 0, y: y(need) - 6 }, `Needs ${rate(need)}`));
  }
  g.append(svg('text', { x: 0, y: h - 4 }, start), svg('text', { x: w - R, y: h - 4, 'text-anchor': 'end' }, end));
  host.replaceChildren(g);
  geo = { pts, x, y, g, h, T, B, past };
  if (hover !== null) cross(hover);
}

const tip = $('tip');
function showTip(text, cx, cy) {
  tip.textContent = text;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  const left = cx + 14 + r.width > innerWidth - 8 ? cx - 14 - r.width : cx + 14;
  tip.style.transform = `translate(${Math.max(8, left)}px,${Math.max(8, cy - r.height - 10)}px)`;
}
const hideTip = () => { tip.hidden = true; };

let hover = null;
function cross(clientX) {
  if (!geo || !geo.pts.length) return;
  const box = $('chart').getBoundingClientRect();
  const p = geo.pts.reduce((a, b) => (Math.abs(geo.x(b[0]) - (clientX - box.left)) < Math.abs(geo.x(a[0]) - (clientX - box.left)) ? b : a));
  geo.g.querySelector('.cross')?.remove();
  const px = geo.x(p[0]);
  geo.g.append(svg('line', { class: 'cross', x1: px, x2: px, y1: geo.T, y2: geo.h - geo.B }));
  showTip(`${hour.format(p[0])}\nInternet ${rate(p[1])} Mbps\nDevice ${rate(p[2])} Mbps${geo.past ? '' : `\nShared ${rate(p[3])} Mbps`}`, box.left + px, box.top + geo.y(Math.max(p[1], p[2])));
}
$('chart').addEventListener('pointermove', (e) => { hover = e.clientX; cross(hover); });
$('chart').addEventListener('pointerleave', () => { hover = null; hideTip(); geo?.g.querySelector('.cross')?.remove(); });

function drawUsage(u, s) {
  put($('u-month'), bytes(u.month.in));
  const since = day.format(u.since);
  put($('u-more'), `Today ${bytes(u.today.in)} · Shared back ${bytes(u.month.up)} · ${bytes(u.total.in)} since ${since}`);
  const box = $('bars');
  const marks = $('marks');
  while (box.children.length < u.days.length) {
    const b = el('b');
    b.append(el('i'));
    box.append(b);
    marks.append(el('i'));
  }
  const max = Math.max(...u.days.map((d) => d.in), 1);
  const pick = ymd.format(open && watched ? watched.at : s.now); // the viewing's day in the history, today when live
  u.days.forEach((d, i) => {
    const b = box.children[i];
    b.className = `${d.in ? '' : 'zero'} ${d.d === pick ? 'pick' : ''}`.trim();
    b.firstChild.style.height = d.in ? `${Math.max(3, (d.in / max) * 100)}%` : '2px';
    b.dataset.tip = `${day.format(new Date(`${d.d}T12:00:00Z`))}\nDownloaded ${bytes(d.in)}\nTo your devices ${bytes(d.tv)}\nShared back ${bytes(d.up)}${d.problems.map((p) => `\n\n${hour.format(p.at)} ${p.title ? `${p.title}\n` : ''}${p.text}`).join('')}`;
    marks.children[i].className = d.problems.length ? 'on' : '';
  });
  $('bars-top').style.visibility = max > 1 ? '' : 'hidden';
  put($('bars-top'), bytes(max));
  const p = s.problem;
  $('trouble').classList.toggle('on', !!p && s.now - p.at < 30 * 864e5);
  put($('trouble'), p ? `Last problem ${lower(when(p.at, s.now))}${p.title ? `, ${p.title}` : ''}. ${p.text}.` : `No problems since ${since}.`);
  put($('bars-a'), day.format(new Date(`${u.days[0].d}T12:00:00Z`)));
  box.setAttribute('aria-label', `Downloads per day, last 30 days. Today ${bytes(u.today.in)}.`);
}
for (const ev of ['pointermove', 'pointerdown']) $('bars').addEventListener(ev, (e) => {
  const b = e.target.closest('b');
  if (b) showTip(b.dataset.tip, e.clientX, b.firstChild.getBoundingClientRect().top);
});
$('bars').addEventListener('pointerleave', hideTip);

// The history, grouped by day; a click opens that viewing's record (#<k>).
let history = null;
async function loadHistory(rev) {
  if (history && history.rev === rev) return;
  const r = await fetch('/api/history');
  if (r.ok) history = await r.json();
}
const current = (a, on) => (on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
let listKey = '';
function drawList(s) {
  if (!history) return;
  $('recent-none').hidden = history.rows.length > 0;
  const live = s.play && s.play.k;
  const group = (t) => {
    const d = ymd.format(t);
    if (d === ymd.format(s.now)) return 'Today';
    if (d === ymd.format(s.now - 864e5)) return 'Yesterday';
    if (s.now - t < 6 * 864e5) return 'This week';
    return month.format(t);
  };
  const rows = history.rows.map((r) => ({ ...r, g: group(r.end), meta: r.k === live ? 'Playing now' : `${bytes(r.size)} · ${['Today', 'Yesterday'].includes(group(r.end)) ? hour.format(r.at) : day.format(r.at)}` }));
  const key = JSON.stringify([history.rev, live, ymd.format(s.now)]);
  if (key !== listKey) {
    listKey = key;
    const out = [];
    let g = '';
    for (const r of rows) {
      if (r.g !== g) out.push(el('h2', '', (g = r.g)));
      const a = el('a', 'seen');
      a.href = `#${r.k}`;
      a.dataset.k = r.k;
      const p = el('div', 'poster');
      poster(p, r.poster);
      const t = el('div', 'seen__t');
      const name = el('span', 'seen__name', r.title);
      name.title = r.title;
      t.append(name);
      if (r.sub) t.append(el('span', 'seen__sub', r.sub));
      t.append(el('span', `seen__meta num${r.k === live ? ' live' : r.waits ? ' bad' : ''}`, r.meta));
      a.append(p, t);
      out.push(a);
    }
    $('recent').replaceChildren(...out);
  }
  for (const a of $('recent').querySelectorAll('a')) current(a, Number(a.dataset.k) === (open || live));
}

function drawSystem(y) {
  const rows = [
    ['TorrServer', y.torrserver.up ? 'Running' : 'Not answering', !y.torrserver.up],
    ['Torrentio', y.torrentio.up === null ? 'Checking' : y.torrentio.up ? 'Answering' : 'Not answering', y.torrentio.up === false],
    ['Buffer on disk', y.buffer.capacity ? `${bytes(y.buffer.used)} of ${bytes(y.buffer.capacity)}` : bytes(y.buffer.used), false],
  ];
  if (y.disk) rows.push(['Free disk', bytes(y.disk.free), y.buffer.capacity > 0 && y.disk.free < y.buffer.capacity - y.buffer.used]); // the buffer may not fit
  if (state.connection) rows.push([state.connection.label, state.connection.text, state.connection.bad]);
  const dl = $('system');
  while (dl.children.length < rows.length) {
    const d = el('div', 'sys');
    d.append(el('dt'), el('dd', 'num'));
    dl.append(d);
  }
  rows.forEach(([k, v, bad], i) => {
    dl.children[i].classList.toggle('sys--bad', bad);
    put(dl.children[i].children[0], k);
    put(dl.children[i].children[1], v);
  });
}

let open = Number(location.hash.slice(1)) || 0; // 0 = live view
let watched = null;
let lastWatched = null;
async function go() {
  if (location.hash.startsWith('#settings')) return showSettings(location.hash.split('/')[1]);
  hideSettings();
  open = Number(location.hash.slice(1)) || 0;
  if (state && state.play && state.play.k === open) open = 0; // the one playing: live view
  if (open) {
    const r = await fetch(`/api/watched?k=${open}`).catch(() => null);
    watched = r && r.ok ? await r.json() : null;
    if (!watched) open = 0;
  }
  if (state) draw();
  $('scroller').scrollTo?.({ top: 0 });
  if (innerWidth <= 860) scrollTo({ top: 0 });
}
addEventListener('hashchange', go);

function draw() {
  const s = state;
  document.body.dataset.state = s.verdict.state;
  $('version').hidden = false;
  put($('version'), s.version.replace(/\.0$/, ''));
  document.body.dataset.view = open ? 'watched' : 'live';
  if (open && watched) drawWatched(watched);
  else drawLive(s);
  drawUsage(s.usage, s);
  drawList(s);
  drawSystem(s.system);
}

let misses = 0;
async function poll() {
  try {
    const r = await fetch('/api/state', { signal: AbortSignal.timeout(8000) });
    if (r.status === 401) return showLogin();
    if (!r.ok) throw new Error(r.status);
    state = await r.json();
    misses = 0;
    await loadHistory(state.rev);
    if (!state.play && state.last && (!lastWatched || lastWatched.k !== state.last.k || lastWatched.end !== state.last.end)) {
      const r = await fetch(`/api/watched?k=${state.last.k}`);
      if (r.ok) lastWatched = await r.json();
    }
    if (open && !watched) await go();
    else draw();
  } catch (e) {
    if (++misses >= 2) {
      document.body.dataset.state = state ? 'lost' : 'loading';
      say('lost', 'The panel lost the server', 'It keeps trying.');
    }
    if (!(e instanceof TypeError) && e.name !== 'TimeoutError') console.error(e);
  }
}
// Started by settings.js once signed in and set up.
let live = false;
function startLive() {
  if (live) return;
  live = true;
  (async function loop() {
    for (;;) {
      if (!document.hidden && document.body.dataset.gate === undefined) await poll();
      await new Promise((r) => setTimeout(r, 2000));
    }
  })();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  new ResizeObserver(() => { if (state && !misses) draw(); }).observe($('scroller'));
  go();
}
