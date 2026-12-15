// Settings, the first-run setup and the sign-in. Shares $, el, svg, put, bytes, when, lower, day, hour, reels and
// current with panel.js, and like it sets text only with textContent.
// The look follows beautifului.dev (question cards, capsules, pill buttons) and the motion interior.dev
// (faces that keep a button's width, segmented thumb, spring switch, rolling digits), rebuilt without a framework.
let settings = null; // GET /api/settings
let uid = 0;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = 'cubic-bezier(.23,1,.32,1)';
const EXIT = 'cubic-bezier(.4,0,1,1)';
const FADE = 'cubic-bezier(.25,1,.5,1)'; // interior's CROSSFADE spring, 640 ms

async function api(p, data) {
  const r = await fetch(`/api/${p}`, data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && !['login', 'session'].includes(p)) {
    showLogin();
    throw new Error('Sign in first.');
  }
  if (!r.ok) throw new Error(j.err || `Something went wrong (${r.status}).`);
  return j;
}

// ---------- icons: one set, 24 grid, round caps ----------

const PATHS = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  cross: 'M7 7l10 10M17 7L7 17',
  bang: 'M12 6v7.5M12 17.6v.4',
  copy: 'M9 9h10v10H9zM15 9V5H5v10h4',
  minus: 'M6 12h12',
  plus: 'M12 6v12M6 12h12',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  back: 'M15 6l-6 6 6 6',
  fwd: 'M9 6l6 6-6 6',
};
function icon(name, size = 14, width = 1.6) {
  const g = svg('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': (width * 24) / size, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  g.append(svg('path', { d: PATHS[name], pathLength: 1 }));
  return g;
}
const spinner = () => el('i', 'spin');

// The mark: a sphere of slivers, with a play button cut from its middle.
const SLIVERS = [[4, 0.7, 6], [6, 0.9, 8], [8, 1.05, 9.17], [10, 1.15, 9.8], [12, 1.2, 10], [14, 1.15, 9.8], [16, 1.05, 9.17], [18, 0.9, 8], [20, 0.7, 6]];
function mark(size = 22) {
  const id = `cut${++uid}`;
  const g = svg('svg', { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'logo' });
  const m = svg('mask', { id });
  m.append(svg('rect', { width: 24, height: 24, fill: '#fff' }), svg('path', { d: 'M9.6 7.6L16.8 12l-7.2 4.4z', stroke: '#000', 'stroke-width': 1.6, 'stroke-linejoin': 'round' }));
  const defs = svg('defs', {});
  defs.append(m);
  const body = svg('g', { fill: 'currentColor', mask: `url(#${id})` });
  for (const [cx, rx, ry] of SLIVERS) body.append(svg('ellipse', { cx, cy: 12, rx, ry }));
  g.append(defs, body);
  return g;
}

// ---------- parts ----------

function row(label, text, control, { stack = false, more = null } = {}) {
  const r = el('div', `row${stack ? ' row--stack' : ''}`);
  const t = el('div', 'row__t');
  const input = control && (control.input || (/^(INPUT|SELECT)$/.test(control.tagName) ? control : null));
  const l = el(input ? 'label' : 'div', 'row__l', label);
  if (input) l.htmlFor = input.id ||= `f${++uid}`;
  else if (control && control.getAttribute && /switch|radiogroup|group/.test(control.getAttribute('role') || '')) control.setAttribute('aria-label', label);
  t.append(l);
  if (text) t.append(el('p', 'row__p', text));
  if (more) t.append(more);
  r.append(t);
  if (control) r.append(control);
  return r;
}
function group(...rows) {
  const g = el('div', 'group');
  g.append(...rows.filter(Boolean));
  return g;
}
const note = (text, cls = '') => el('p', `note ${cls}`.trim(), text);
function link(text, href) {
  const a = el('a', 'link', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
function choose(options, value) {
  const s = el('select', 'in');
  for (const [v, t] of options) {
    const o = el('option', '', t);
    o.value = v;
    s.append(o);
  }
  s.value = String(value);
  return s;
}

// A button whose faces share one grid cell: it never changes width when its label does.
function faced(cls, faces) {
  const b = el('button', cls);
  b.type = 'button';
  const box = el('span', 'faces');
  const map = {};
  for (const [k, text, ico] of faces) {
    const f = el('span', 'face');
    f.dataset.k = k;
    if (ico) f.append(ico());
    f.append(el('span', '', text));
    map[k] = f;
    box.append(f);
  }
  b.append(box);
  b.face = (k) => {
    for (const [name, f] of Object.entries(map)) {
      f.toggleAttribute('data-on', name === k);
      f.setAttribute('aria-hidden', String(name !== k));
    }
    b.dataset.face = k;
  };
  b.face(faces[0][0]);
  return b;
}
const button = (text, kind, onClick) => {
  const b = el('button', `btn${kind ? ` btn--${kind}` : ''}`, text);
  b.type = 'button';
  if (onClick) b.onclick = () => onClick(b);
  return b;
};
// Idle, working, done, failed. Clicks while working are ignored; the result settles back after 1.4 s.
function action(label, kind, fn, { busy = 'Working', ok = 'Done', bad = 'Failed' } = {}) {
  const b = faced(`btn${kind ? ` btn--${kind}` : ''}`, [['idle', label], ['busy', busy, spinner], ['ok', ok, () => icon('check', 12)], ['bad', bad, () => icon('bang', 12)]]);
  b.onclick = async () => {
    if (b.dataset.face !== 'idle') return;
    b.face('busy');
    try {
      await fn(b);
      b.face('ok');
    } catch (e) {
      b.face('bad');
      toast(e.message, true);
    }
    setTimeout(() => b.face('idle'), 1400);
  };
  return b;
}
function copyButton(text, label = 'Copy address') {
  const b = faced('btn copy', [['idle', label, () => icon('copy', 14)], ['ok', 'Copied', () => icon('check', 14)]]);
  b.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch { // the panel on http:// has no clipboard API
      const t = el('textarea');
      t.value = text;
      document.body.append(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
    b.face('ok');
    setTimeout(() => b.face('idle'), 2000);
  };
  return b;
}

// A text field that checks itself after the first blur. Room for one error line is kept, so nothing moves.
function field(type, value, { placeholder = '', check = null, attrs = {} } = {}) {
  const w = el('div', 'fld');
  const i = el('input', 'in');
  i.type = type;
  for (const [k, v] of Object.entries({ spellcheck: 'false', autocomplete: 'off', ...attrs })) i.setAttribute(k, v);
  i.placeholder = placeholder;
  i.value = value ?? '';
  const mk = el('span', 'fld__mk');
  const err = el('p', 'fld__err');
  err.id = `e${++uid}`;
  i.setAttribute('aria-describedby', err.id);
  w.append(i, mk);
  if (check) w.append(err);
  let touched = false;
  let timer = 0;
  const run = (now) => {
    const e = check ? check(i.value.trim()) : '';
    clearTimeout(timer);
    const show = () => {
      w.dataset.state = e ? 'bad' : i.value.trim() && check ? 'ok' : '';
      i.setAttribute('aria-invalid', String(!!e));
      mk.replaceChildren(e ? icon('bang', 14) : icon('check', 14));
      err.textContent = e;
    };
    if (!e || now) show();
    else timer = setTimeout(show, 400); // errors wait for a pause in typing, fixes clear at once
    return !e;
  };
  i.addEventListener('blur', () => { touched = true; run(true); });
  i.addEventListener('input', () => touched && run(false));
  w.input = i;
  w.valid = () => { touched = true; return run(true); };
  return w;
}

// Segmented control: the thumb slides, and the bright copy of the labels inside it is clipped to it.
function seg(options, value, onChange) {
  const n = options.length;
  const w = el('div', 'seg');
  w.setAttribute('role', 'radiogroup');
  w.style.setProperty('--n', n);
  const thumb = el('span', 'seg__thumb');
  const top = el('span', 'seg__top');
  top.setAttribute('aria-hidden', 'true');
  let at = Math.max(0, options.findIndex(([v]) => v === value));
  const btns = options.map(([v, t], i) => {
    const b = el('button', 'seg__b', t);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.onclick = () => pick(i, true);
    top.append(el('span', '', t));
    return b;
  });
  w.append(thumb, ...btns, top);
  function pick(i, user) {
    at = i;
    w.style.setProperty('--i', i);
    btns.forEach((b, k) => {
      b.setAttribute('aria-checked', String(k === i));
      b.tabIndex = k === i ? 0 : -1;
    });
    if (user) {
      onChange(options[i][0]);
      w.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  w.onkeydown = (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    pick((at + d + n) % n, true);
    btns[at].focus();
  };
  pick(at, false);
  w.value = () => options[at][0];
  return w;
}

// Spring switch: the thumb overshoots a little and a check draws on inside it.
function sw(on) {
  const b = el('button', 'switch');
  b.type = 'button';
  b.setAttribute('role', 'switch');
  b.setAttribute('aria-checked', String(!!on));
  const t = el('span', 'switch__t');
  t.append(icon('check', 11, 2.2));
  b.append(t);
  b.onclick = () => {
    b.setAttribute('aria-checked', String(!b.on));
    b.dispatchEvent(new Event('input', { bubbles: true }));
  };
  Object.defineProperty(b, 'on', { get: () => b.getAttribute('aria-checked') === 'true' });
  return b;
}

// Slider with detents: snaps within 4.5% of the range, ticks at or under the value light up.
function slider(label, min, max, value, detents, fmt) {
  const w = el('div', 'sld');
  const head = el('div', 'sld__head');
  const l = el('label', '', label);
  const out = el('output', 'num');
  head.append(l, out);
  const hit = el('div', 'sld__hit');
  const i = el('input');
  i.type = 'range';
  i.min = min;
  i.max = max;
  i.step = 1;
  i.value = value;
  l.htmlFor = i.id = `f${++uid}`;
  const ticks = el('div', 'sld__ticks');
  const ds = detents.filter((d) => d > min && d < max);
  for (const d of ds) {
    const t = el('i');
    t.style.left = `calc(9px + (100% - 18px) * ${(d - min) / (max - min)})`;
    t.dataset.v = d;
    ticks.append(t);
  }
  hit.append(i, ticks);
  w.append(head, hit);
  const paint = () => {
    let v = Number(i.value);
    const near = ds.find((d) => Math.abs(d - v) <= (max - min) * 0.045);
    if (near !== undefined && near !== v) i.value = v = near;
    i.style.setProperty('--f', (v - min) / Math.max(1, max - min));
    for (const t of ticks.children) t.classList.toggle('on', Number(t.dataset.v) <= v);
    out.textContent = fmt(v);
  };
  i.addEventListener('input', paint);
  paint();
  w.input = i;
  return w;
}

// Number stepper over a list of values: changed digits roll, the ends bump, holding repeats.
function stepper(values, value, fmt, label) {
  let at = values.reduce((best, v, k) => (Math.abs(v - value) < Math.abs(values[best] - value) ? k : best), 0);
  const w = el('div', 'stp');
  w.setAttribute('role', 'group');
  w.setAttribute('aria-label', label);
  const less = el('button', 'stp__k');
  less.type = 'button';
  less.setAttribute('aria-label', 'Less');
  less.append(icon('minus', 12));
  const more = el('button', 'stp__k');
  more.type = 'button';
  more.setAttribute('aria-label', 'More');
  more.append(icon('plus', 12));
  const val = el('span', 'stp__v num');
  val.setAttribute('aria-live', 'polite');
  const set = reels(val);
  const bar = el('span', 'stp__bar');
  bar.append(el('i'));
  w.append(less, val, more, bar);
  const paint = () => {
    set(fmt(values[at]));
    less.toggleAttribute('data-end', at === 0);
    more.toggleAttribute('data-end', at === values.length - 1);
    bar.firstChild.style.transform = `scaleX(${at / Math.max(1, values.length - 1)})`;
  };
  const move = (d) => {
    if (at + d < 0 || at + d >= values.length) {
      if (!calm()) val.animate([{ transform: 'translateX(0)', color: '#FFC21F' }, { transform: `translateX(${d * 4}px)`, color: '#FFC21F', offset: 0.25 }, { transform: 'translateX(0)' }], { duration: 620, easing: EASE });
      return false;
    }
    at += d;
    paint();
    w.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  };
  for (const [b, d] of [[less, -1], [more, 1]]) {
    let timer = 0;
    const stop = () => clearTimeout(timer);
    b.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault();
      move(d);
      let gap = 120;
      const again = () => { if (move(d)) timer = setTimeout(again, (gap = Math.max(38, gap * 0.86))); };
      timer = setTimeout(again, 380);
    });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, stop);
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); move(d); } });
  }
  w.addEventListener('keydown', (e) => {
    const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (d) { e.preventDefault(); move(d); }
  });
  paint();
  w.value = () => values[at];
  return w;
}

// Password strength: four segments that fill with a 30 ms stagger.
const COMMON = /^(password|passw0rd|12345678|123456789|qwerty|letmein|iloveyou|admin|welcome|stremio|homestream)/i;
function strength(input) {
  const w = el('div', 'pws');
  const bars = el('div', 'pws__bars');
  for (let i = 0; i < 4; i++) bars.append(el('i'));
  const say = el('p', 'pws__say');
  w.append(bars, say);
  let last = 0;
  input.addEventListener('input', () => {
    const v = input.value;
    const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^\w\s]/].filter((r) => r.test(v)).length;
    let s = !v ? 0 : v.length < 8 ? 1 : 2 + (v.length >= 12) + (kinds >= 3 && v.length >= 10);
    if (COMMON.test(v)) s = Math.min(s, 1);
    s = Math.min(4, s);
    w.dataset.s = s;
    [...bars.children].forEach((b, k) => { b.style.transitionDelay = s > last ? `${(k - last) * 30}ms` : '0ms'; });
    last = s;
    say.textContent = ['', COMMON.test(v) ? 'Easy to guess' : 'Too short', 'Fair', 'Good', 'Strong'][s];
  });
  return w;
}

// Task steps: pending squares, a spinner and a shimmering label while it works, then a check or a cross.
function taskRow(text, kind, ms) {
  const li = el('li', `task task--${kind}`);
  const ic = el('span', 'task__i');
  if (kind === 'run') ic.append(spinner());
  else if (kind === 'ok') ic.append(icon('check', 11, 2.4));
  else if (kind === 'bad') ic.append(icon('cross', 10, 2.4));
  li.append(ic, el('span', `task__t${kind === 'run' ? ' shimmer' : ''}`, text));
  li.append(el('span', 'task__m num', ms !== undefined ? (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`) : ''));
  return li;
}
const TESTING = ['Finding the address', 'Checking the certificate', 'Asking for the addon'];
async function runTest(box) {
  box.hidden = false;
  box.replaceChildren(...TESTING.map((t, i) => taskRow(t, i ? 'wait' : 'run')));
  let steps;
  try {
    steps = (await api('test', {})).steps;
  } catch (e) {
    steps = [{ ok: false, text: e.message }];
  }
  for (let i = 0; i < TESTING.length; i++) { // the results land one by one, like the steps they are
    const s = steps[i];
    box.children[i].replaceWith(s ? taskRow(s.text, s.ok ? 'ok' : 'bad', s.ms) : taskRow(TESTING[i], 'skip'));
    if (s && !s.ok) {
      for (let k = i + 1; k < TESTING.length; k++) box.children[k].replaceWith(taskRow(TESTING[k], 'skip'));
      return false;
    }
    if (!calm()) await new Promise((r) => setTimeout(r, 180));
    if (box.children[i + 1]) box.children[i + 1].replaceWith(taskRow(TESTING[i + 1], 'run'));
  }
  return true;
}

let toastTimer = 0;
function toast(text, bad = false) {
  let t = $('toast');
  if (!t) {
    t = el('div', 'toast');
    t.id = 'toast';
    t.setAttribute('role', 'status');
  }
  ($('sheet').open ? $('sheet') : document.body).append(t); // above the settings when they are open
  t.textContent = text;
  t.classList.toggle('bad', bad);
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2600);
}

// Modal: rises from 12 px and .96, leaves to 6 px and .98 in 150 ms.
function ask(title, text, yes) {
  const d = $('ask');
  put($('ask-t'), title);
  put($('ask-p'), text);
  put($('ask-yes'), yes);
  d.returnValue = '';
  d.showModal();
  return new Promise((done) => {
    const form = d.querySelector('form');
    form.onsubmit = async (e) => {
      e.preventDefault();
      const v = e.submitter?.value || 'no';
      if (!calm()) await d.animate([{}, { opacity: 0, transform: 'translateY(6px) scale(.98)' }], { duration: 150, easing: EXIT }).finished;
      d.close(v);
    };
    d.addEventListener('close', () => done(d.returnValue === 'yes'), { once: true });
  });
}

// ---------- the sections ----------

const SECTIONS = [
  ['connection', 'Connection', 'How Stremio reaches this server.'],
  ['install', 'Install in Stremio', 'Add the addon to your Stremio account.'],
  ['sources', 'Sources', 'Where the list of films and episodes comes from.'],
  ['storage', 'Storage', 'How much disk a film may use while it plays.'],
  ['network', 'Network', 'How it downloads and shares.'],
  ['devices', 'Devices', 'Names for the screens that play from it.'],
  ['security', 'Security', 'Who can open this panel and the addon.'],
  ['history', 'History', 'What it remembers about your viewings.'],
  ['system', 'System', 'The server itself.'],
];
const isIp = (v) => /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(v) && v.split('.').every((n) => n <= 255);
const httpsCheck = (v) => (!v ? 'Enter the address.' : !/^https:\/\/[^/\s]+\.[^/\s]+/.test(v) ? 'Start with https:// and a full name.' : '');

const BUILD = {
  connection(v) {
    let mode = v.access.mode;
    const host = field('text', v.host || v.detectedHost, { placeholder: '192.168.1.50', attrs: { inputmode: 'decimal' }, check: (x) => (isIp(x) ? '' : 'Like 192.168.1.50') });
    const url = field('url', v.access.url, { placeholder: 'https://tv.example.com', check: httpsCheck });
    const token = field('password', '', { placeholder: v.access.tokenSet ? 'Saved. Paste a new one to replace it.' : 'eyJhIjoi', check: (x) => (!x && v.access.tokenSet ? '' : x.length < 40 ? 'Copy the whole token, it is long.' : '') });
    const extra = el('div', 'extra');
    const paint = () => {
      const h = host.input.value.trim();
      if (mode === 'home') extra.replaceChildren(group(row('Address for Stremio', 'A real certificate from local-ip.medicmobile.org. It renews by itself.', el('span', 'val num', isIp(h) ? `${h.replace(/\./g, '-')}.local-ip.medicmobile.org` : 'Needs the server address'))));
      else if (mode === 'cloudflare') extra.replaceChildren(group(
        row('Tunnel token', 'Cloudflare One, Networks, Tunnels: create one, choose Docker, and copy the long token from the command it shows.', token, { stack: true, more: link('Open Cloudflare', 'https://one.dash.cloudflare.com/') }),
        row('Public address', 'Give the tunnel a public hostname with the service http://localhost:7000.', url, { stack: true }),
      ));
      else extra.replaceChildren(group(row('Address', `Point your proxy at http://${isIp(h) ? h : 'this-server'}:${v.ports.app}.`, url, { stack: true })));
    };
    const modes = seg([['home', 'Home network'], ['cloudflare', 'Cloudflare'], ['custom', 'Own address']], mode, (m) => { mode = m; paint(); });
    host.input.addEventListener('input', paint);
    paint();
    const steps = el('ol', 'tasks');
    steps.hidden = true;
    return {
      node: [
        group(row('Server address', 'On your home network. The TV plays from here.', host)),
        el('h2', 'sub', 'How Stremio reaches it'),
        modes, extra,
        note('The video always comes over the home network. Away from home, use Tailscale or another VPN.', 'quiet'),
        steps,
      ],
      values: () => ({ host: host.input.value.trim(), mode, url: url.input.value.trim(), token: token.input.value.trim() }),
      valid: () => host.valid() && (mode === 'home' || url.valid()) && (mode !== 'cloudflare' || token.valid()),
      test: () => runTest(steps),
      saving: 'Testing',
    };
  },

  install(v) {
    if (!v.addon) return { node: [note('Set up the connection first.')] };
    const go = el('a', 'btn btn--primary');
    go.href = v.install;
    go.append(mark(14), el('span', '', 'Install in Stremio'));
    const box = el('div', 'install');
    box.append(go, copyButton(v.addon));
    const addr = el('input', 'in');
    addr.readOnly = true;
    addr.value = v.addon;
    addr.onfocus = () => addr.select();
    return {
      node: [
        box,
        note('Stremio keeps addons in your account. Install it once on a phone or computer and the TV gets it too.'),
        group(
          row('Addon address', 'If the button does not open Stremio, paste this in its Addons search.', addr, { stack: true }),
          row('No Stremio app here', 'Stremio Web installs it too. Allow it to reach your network if asked.', link('Open Stremio Web', `https://web.stremio.com/#/addons?addon=${encodeURIComponent(v.addon)}`)),
        ),
      ],
    };
  },

  sources(v) {
    const f = field('text', v.torrentio, { placeholder: 'Empty: Torrentio defaults' });
    return {
      node: [group(row('Torrentio settings', 'Pick languages and qualities on Torrentio, then paste the install link here. Debrid accounts are left out: this server is the debrid.', f, { stack: true, more: link('Open Torrentio settings', 'https://torrentio.strem.fun/configure') }))],
      values: () => ({ torrentio: f.input.value.trim() }),
    };
  },

  storage(v) {
    const free = v.disk ? Math.floor(v.disk.free / 1024 ** 3) : 0;
    const max = Math.max(2, free + v.storage.gb);
    const s = slider('Buffer', 1, max, Math.min(v.storage.gb, max), [5, 10, 20, 30, 50, 100, 200], (n) => `${n} GB`);
    const del = sw(v.storage.removeOnClose);
    return {
      node: [group(
        row('', `${v.disk ? `${bytes(v.disk.free)} is free on this disk.` : ''} A 4K film needs about 20 GB to play from start to end.`, s, { stack: true }),
        row('Clear when a film closes', 'Frees the space right away. Off keeps it, so a film you reopen starts instantly.', del),
      )],
      values: () => ({ gb: Number(s.input.value), removeOnClose: del.on }),
      stops: true,
    };
  },

  network(v) {
    const mbps = (n) => (n ? `${n} Mbps` : 'No limit');
    const c = stepper([25, 50, 100, 150, 200, 300, 500, 1000], v.network.connections, String, 'Connections');
    const d = stepper([0, 10, 25, 50, 100, 200, 500, 1000], v.network.down, mbps, 'Download limit');
    const u = stepper([0, 2, 5, 10, 25, 50, 100], v.network.up, mbps, 'Upload limit');
    const share = sw(v.network.share);
    return {
      node: [group(
        row('Connections', 'People it talks to at once. 150 suits most homes.', c),
        row('Download limit', 'Leave room for the rest of the house.', d),
        row('Upload limit', 'What it sends back to others.', u),
        row('Share while downloading', 'Torrents stay fast because people share.', share),
      )],
      values: () => ({ connections: c.value(), down: d.value(), up: u.value(), share: share.on }),
      stops: true,
    };
  },

  devices(v) {
    if (!v.devices.length) return { node: [note('A device shows up here after it plays something.')] };
    const fields = v.devices.map((d) => [d, field('text', d.name, { placeholder: d.kind || 'Name it', attrs: { maxlength: 40 } })]);
    return {
      node: [group(...fields.map(([d, f]) => row(d.kind || 'Device', `${d.ip}${d.at ? ` · played ${lower(when(d.at, Date.now()))}` : ''}`, f)))],
      values: () => ({ devices: Object.fromEntries(fields.map(([d, f]) => [d.ip, f.input.value.trim()])) }),
    };
  },

  security(v) {
    const home = sw(v.panel.homeOnly);
    const cur = field('password', '', { placeholder: 'Current password', attrs: { autocomplete: 'current-password' } });
    const next = field('password', '', { placeholder: 'New password', attrs: { autocomplete: 'new-password' }, check: (x) => (x.length < 8 ? 'At least 8 characters.' : '') });
    const pw = el('div', 'pair');
    pw.append(cur, next, action('Change', '', async () => {
      if (!next.valid()) throw new Error('Use at least 8 characters.');
      await api('password', { current: cur.input.value, next: next.input.value });
      cur.input.value = next.input.value = '';
      toast('Password changed. Other browsers are signed out.');
    }, { busy: 'Changing', ok: 'Changed' }));
    return {
      node: [
        group(row('Only at home', v.fromHome ? 'From the internet the panel answers as if nothing were there.' : 'You are away now. Turning this on closes the panel for you until you are home.', home)),
        group(row('Password', '', pw, { stack: true })),
        group(
          row('New addon address', 'If someone else got it. Install the addon again after.', button('Make new', '', async () => {
            if (!(await ask('Make a new addon address?', 'Stremio stops working with the old one until you install the addon again.', 'Make new'))) return;
            settings = await api('secret', {});
            toast('New address made. Install the addon again.');
            location.hash = '#settings/install';
          })),
          row('This browser', '', button('Sign out', '', async () => {
            await api('logout', {});
            showLogin();
          })),
        ),
      ],
      values: () => ({ homeOnly: home.on }),
    };
  },

  history(v) {
    const keep = seg([[0, 'Forever'], [365, 'A year'], [90, '90 days'], [30, '30 days']], v.history.keepDays, () => {});
    const exp = el('a', 'btn', 'Download');
    exp.href = '/api/history/export';
    exp.download = '';
    return {
      node: [
        group(row('Keep viewings', 'Older ones go, with their charts.', keep, { stack: true })),
        group(
          row('Export', 'Everything it remembers, as a JSON file.', exp),
          row('Clear', 'Forgets every viewing and problem. Download totals stay.', button('Clear', 'danger', async () => {
            if (!(await ask('Clear the history?', 'Every viewing and problem is forgotten. This cannot be undone.', 'Clear'))) return;
            await api('history/clear', {});
            history = null;
            listKey = '';
            toast('History cleared.');
          })),
        ),
      ],
      values: () => ({ keepDays: keep.value() }),
    };
  },

  system(v) {
    const zones = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [v.timezone];
    const tz = choose((zones.includes(v.timezone) ? zones : [v.timezone, ...zones]).map((z) => [z, z.replace(/_/g, ' ')]), v.timezone);
    const y = state ? state.system : null;
    const tag = (tone, text) => el('span', `tag tag--${tone}`, text);
    const problems = (state ? state.usage.days.flatMap((d) => d.problems) : []).sort((a, b) => b.at - a.at).slice(0, 8);
    const list = el('ol', 'problems');
    for (const p of problems) {
      const li = el('li');
      li.append(el('span', 'num', `${day.format(p.at)}, ${hour.format(p.at)}`), el('span', '', `${p.title ? `${p.title}: ` : ''}${p.text}`));
      list.append(li);
    }
    return {
      node: [
        group(
          row('Version', v.update ? `${v.update.version} is out. Run the install command again to update.` : '', v.update ? tag('blue', 'Update') : el('span', 'val num', v.version)),
          y && row('TorrServer', y.torrserver.version || '', tag(y.torrserver.up ? 'green' : 'red', y.torrserver.up ? 'Running' : 'Not answering')),
          y && row('Torrentio', y.torrentio.ms ? `Answered in ${y.torrentio.ms} ms` : '', tag(y.torrentio.up === false ? 'red' : y.torrentio.up ? 'green' : 'neutral', y.torrentio.up === null ? 'Checking' : y.torrentio.up ? 'Answering' : 'Not answering')),
          row('Time zone', 'Days in the history start at midnight here.', tz),
          row('Restart', 'Playback goes on, the video comes from TorrServer.', button('Restart', '', async () => {
            if (!(await ask('Restart the app?', 'The panel is gone for a few seconds.', 'Restart'))) return;
            await api('restart', {});
            toast('Restarting.');
          })),
        ),
        el('h2', 'sub', 'Recent problems'),
        problems.length ? group(list) : note('None in the last 30 days.', 'quiet'),
      ],
      values: () => ({ timezone: tz.value }),
    };
  },
};

// ---------- the settings popup ----------

function drawSnav(key) {
  const nav = $('snav');
  if (!nav.children.length) {
    nav.append(el('p', 'snav__t', 'Settings'), ...SECTIONS.map(([k, t]) => {
      const a = el('a', 'snav__a', t);
      a.href = `#settings/${k}`;
      a.dataset.k = k;
      return a;
    }));
  }
  for (const a of nav.querySelectorAll('[data-k]')) current(a, a.dataset.k === key);
}

let shown = '';
let closing = 0;
// Plays the exit, then closes; reopening halfway through cancels it.
function closeSheet() {
  const sheet = $('sheet');
  if (!sheet.open || closing) return;
  sheet.classList.add('closing');
  const done = () => {
    clearTimeout(closing);
    closing = 0;
    sheet.removeEventListener('animationend', done);
    if (!sheet.classList.contains('closing')) return;
    sheet.classList.remove('closing');
    sheet.close();
  };
  sheet.addEventListener('animationend', done);
  closing = setTimeout(done, 400); // in case no animation runs
}
async function showSettings(key) {
  const sec = SECTIONS.find(([k]) => k === key) || SECTIONS[0];
  key = sec[0];
  shown = key;
  const sheet = $('sheet');
  if (!sheet.onclose) { // closing it in any way (Esc, the cross, a click outside) goes back to the live view
    sheet.onclose = () => { if (location.hash.startsWith('#settings')) location.hash = ''; };
    sheet.oncancel = (e) => { e.preventDefault(); closeSheet(); }; // Esc
    sheet.onclick = (e) => { if (e.target === sheet) closeSheet(); };
    $('sheet-x').onclick = closeSheet;
  }
  sheet.classList.remove('closing');
  if (!sheet.open) {
    sheet.showModal();
    $('sheet-body').focus({ preventScroll: true }); // not the first link, so no focus ring shows on open
  }
  drawSnav(key);
  $('sheet-body').scrollTo({ top: 0 });
  try {
    settings = await api('settings');
  } catch (e) {
    return toast(e.message, true);
  }
  if (shown === key) mount(sec);
}
function hideSettings() {
  shown = '';
  closeSheet();
}

// Which way in, and is it working: the tag beside the section title.
function accessTag(v) {
  if (v.access.mode === 'cloudflare') {
    const t = v.tunnel.state;
    return el('span', `tag tag--${t === 'connected' ? 'green' : t === 'starting' ? 'blue' : 'red'}`, t === 'connected' ? 'Tunnel connected' : t === 'starting' ? 'Connecting' : 'Tunnel down');
  }
  if (v.access.mode === 'home') return el('span', `tag tag--${v.cert.until ? 'green' : 'red'}`, v.cert.until ? 'Certificate valid' : 'No certificate');
  return null;
}

function mount([key, title, text]) {
  const b = BUILD[key](settings);
  const host = $('settings');
  const head = el('header', 'settings__head');
  const h = el('div', 'settings__h');
  h.append(el('h1', '', title));
  if (key === 'connection') { const t = accessTag(settings); if (t) h.append(t); }
  head.append(h, el('p', '', text));
  const out = [head, ...b.node];
  host.oninput = host.onchange = null;
  if (b.values) {
    const bar = el('div', 'bar');
    const msg = el('p', 'bar__msg');
    const save = faced('btn btn--primary', [['idle', b.test ? 'Save and test' : 'Save'], ['busy', 'Saving', spinner], ['ok', 'Saved', () => icon('check', 12)], ['bad', 'Not saved', () => icon('bang', 12)]]);
    let start = JSON.stringify(b.values());
    const tell = (t, isBad = false) => {
      msg.className = `bar__msg${isBad ? ' bad' : ''}`;
      msg.textContent = t;
    };
    const check = () => {
      const dirty = JSON.stringify(b.values()) !== start;
      save.disabled = !dirty && save.dataset.face === 'idle';
      if (!msg.classList.contains('bad')) tell(dirty && b.stops && settings.playing ? 'Saving stops what is playing.' : '');
    };
    host.oninput = host.onchange = () => {
      msg.classList.remove('bad');
      check();
    };
    save.onclick = async () => {
      if (save.dataset.face !== 'idle' || (b.valid && !b.valid())) return;
      save.face('busy');
      tell('');
      try {
        settings = await api('settings', { section: key, values: b.values() });
        start = JSON.stringify(b.values());
        save.face('ok');
        if (b.test) await b.test();
      } catch (e) {
        save.face('bad');
        tell(e.message, true);
      }
      setTimeout(() => { save.face('idle'); check(); }, 1400);
    };
    if (b.test) bar.append(msg, action('Test', '', async () => { if (!(await b.test())) throw new Error('One step failed, see above.'); }, { busy: 'Testing', ok: 'Works' }), save);
    else bar.append(msg, save);
    out.push(bar);
    host.replaceChildren(...out);
    check();
  } else host.replaceChildren(...out);
}

// ---------- sign-in and first-run setup: the server asks, you answer ----------
// One question card at a time. Each answer folds into a capsule above it, and the last card offers the install.

function lockup(size = 20) {
  const b = el('div', 'gate__brand');
  b.append(mark(size), el('span', '', NAME));
  return b;
}
function gate(kind, ...nodes) {
  document.body.dataset.gate = kind;
  const col = el('div', `gate__col gate__col--${kind}`);
  col.append(...nodes);
  $('gate').replaceChildren(col);
  col.querySelector('input:not([readonly])')?.focus();
  return col;
}
function iconButton(name, label) {
  const b = el('button', 'qnav__b');
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.append(icon(name, 14));
  return b;
}
function shake(n) {
  if (calm()) return;
  n.animate([{ transform: 'none' }, { transform: 'translateX(-6px)', offset: 0.2 }, { transform: 'translateX(5px)', offset: 0.5 }, { transform: 'translateX(-2px)', offset: 0.8 }, { transform: 'none' }], { duration: 320, easing: EASE });
}

function showLogin() {
  const f = el('form', 'qcard qcard--login');
  const pw = el('input', 'in');
  pw.type = 'password';
  pw.autocomplete = 'current-password';
  pw.placeholder = 'Password';
  pw.setAttribute('aria-label', 'Password');
  const go = faced('btn btn--primary', [['idle', 'Sign in'], ['busy', 'Signing in', spinner]]);
  go.type = 'submit';
  const msg = el('p', 'qcard__msg');
  msg.setAttribute('role', 'alert');
  const foot = el('div', 'qcard__foot');
  foot.append(el('span', 'qcard__meta num', location.host), go);
  const inner = el('div', 'qcard__in');
  inner.append(el('h1', 'qcard__t', 'Sign in'), el('p', 'qcard__p', 'The password you set for this panel.'), pw, msg, foot);
  f.append(inner);
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (go.dataset.face !== 'idle') return;
    go.face('busy');
    msg.textContent = '';
    try {
      await api('login', { password: pw.value });
      return boot();
    } catch (err) {
      msg.textContent = err.message;
      shake(f);
      pw.select();
    }
    go.face('idle');
  };
  gate('login', lockup(28), f);
}

// Radio rows; an option can carry fields that unfold under it when picked.
function radios(options, value) {
  const w = el('div', 'opts');
  w.setAttribute('role', 'radiogroup');
  let at = value;
  const items = options.map((o) => {
    const box = el('div', 'opt__box');
    const b = el('button', 'opt');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.disabled = !!o.off;
    b.append(el('i', 'opt__r'), el('span', 'opt__t', o.t));
    if (o.d) b.append(el('span', 'opt__d', o.d));
    b.onclick = () => set(o.v, true);
    box.append(b);
    if (o.x) {
      const x = el('div', 'opt__x');
      const clip = el('div');
      const pad = el('div', 'opt__pad');
      pad.append(...o.x);
      clip.append(pad);
      x.append(clip);
      box.append(x);
    }
    w.append(box);
    return { v: o.v, b, box };
  });
  function set(v, user) {
    at = v;
    for (const it of items) {
      const on = it.v === v;
      it.b.setAttribute('aria-checked', String(on));
      it.b.tabIndex = on ? 0 : -1;
      it.box.classList.toggle('on', on);
    }
    if (user) {
      w.dispatchEvent(new Event('input', { bubbles: true }));
      items.find((it) => it.v === v).box.querySelector('.opt__x input')?.focus({ preventScroll: true });
    }
  }
  w.onkeydown = (e) => {
    const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const live = items.filter((it) => !it.b.disabled);
    const i = live.findIndex((it) => it.v === at);
    const next = live[(i + d + live.length) % live.length];
    set(next.v, true);
    next.b.focus();
  };
  set(value, false);
  w.value = () => at;
  return w;
}
function check(label, on) {
  const b = el('button', 'chk');
  b.type = 'button';
  b.setAttribute('role', 'checkbox');
  b.setAttribute('aria-checked', String(!!on));
  const box = el('i', 'chk__b');
  box.append(icon('check', 10, 2.2));
  b.append(box, el('span', '', label));
  b.onclick = () => b.setAttribute('aria-checked', String(!b.on));
  Object.defineProperty(b, 'on', { get: () => b.getAttribute('aria-checked') === 'true' });
  return b;
}

const ASK = [
  ['password', 'Password', 'Pick a password for this panel'],
  ['sources', 'Sources', 'Where should it look for films?'],
  ['storage', 'Storage', 'How much disk can a film use?'],
  ['connection', 'Connection', 'How should Stremio reach it?'],
];
const MODES = { home: 'Home network', cloudflare: 'Cloudflare Tunnel', custom: 'Own address' };

// Each question: what it shows, what Continue does (it returns the answer for the capsule), and Skip if it has one.
const QUESTION = {
  password() {
    const a = field('password', '', { placeholder: 'At least 8 characters', attrs: { autocomplete: 'new-password', 'aria-label': 'Password' }, check: (x) => (x.length < 8 ? 'At least 8 characters.' : '') });
    const b = field('password', '', { placeholder: 'Once more', attrs: { autocomplete: 'new-password', 'aria-label': 'Password again' }, check: (x) => (x !== a.input.value ? 'Not the same as above.' : '') });
    return {
      text: 'The panel shows what you watch, so keep it to yourself.',
      nodes: [a, strength(a.input), b],
      run: async () => {
        if (!a.valid() | !b.valid()) throw new Error('');
        settings = await api('setup', { password: a.input.value, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
        return 'Set';
      },
    };
  },

  sources() {
    const f = field('text', settings.torrentio, { placeholder: 'Paste the install link' });
    const r = radios([
      { v: '', t: 'Torrentio defaults', d: 'Every language and quality' },
      { v: 'mine', t: 'My Torrentio settings', d: 'Languages you pick', x: [f, link('Open Torrentio settings', 'https://torrentio.strem.fun/configure')] },
    ], settings.torrentio ? 'mine' : '');
    const save = async (torrentio) => {
      settings = await api('settings', { section: 'sources', values: { torrentio } });
      return settings.torrentio ? 'Your settings' : 'Defaults';
    };
    return {
      text: 'The list comes from Torrentio, in its own order. Debrid keys are left out.',
      nodes: [r],
      run: () => {
        if (r.value() === 'mine' && !f.input.value.trim()) throw new Error('Paste the install link, or pick the defaults.');
        return save(r.value() === 'mine' ? f.input.value.trim() : '');
      },
      skip: () => save(''),
    };
  },

  storage() {
    const room = Math.floor((settings.disk ? settings.disk.free : 0) / 1024 ** 3) + settings.storage.gb;
    const sizes = [[10, 'Films in HD'], [20, 'Films in 4K'], [40, 'Long films and series in 4K']];
    const other = el('input', 'in in--n num');
    other.type = 'number';
    other.min = 1;
    other.max = room;
    other.value = settings.storage.gb;
    other.setAttribute('aria-label', 'Gigabytes');
    const unit = el('label', 'unit');
    unit.append(other, el('span', '', `GB, ${room} GB is free`));
    const pick = sizes.some(([g]) => g === settings.storage.gb) ? settings.storage.gb : 20 <= room ? 20 : 'other';
    const r = radios([
      ...sizes.map(([g, d]) => ({ v: g, t: `${g} GB`, d: g > room ? `Only ${room} GB free` : d, off: g > room })),
      { v: 'other', t: 'Something else', x: [unit] },
    ], pick);
    const clear = check('Clear a film from the disk when it closes', settings.storage.removeOnClose);
    return {
      text: 'Only the part being played is kept, and it clears itself.',
      nodes: [r, clear],
      run: async () => {
        const gb = r.value() === 'other' ? Math.floor(Number(other.value)) : r.value();
        if (!(gb >= 1 && gb <= room)) throw new Error(`Pick between 1 and ${room} GB.`);
        settings = await api('settings', { section: 'storage', values: { gb, removeOnClose: clear.on } });
        return `${gb} GB`;
      },
    };
  },

  connection(card) {
    const a = settings.access;
    const host = field('text', settings.host || settings.detectedHost, { placeholder: '192.168.1.50', attrs: { inputmode: 'decimal', 'aria-label': 'Server address' }, check: (x) => (isIp(x) ? '' : 'Like 192.168.1.50') });
    const token = field('password', '', { placeholder: a.tokenSet ? 'Saved. Paste a new one to replace it.' : 'Tunnel token', attrs: { 'aria-label': 'Tunnel token' }, check: (x) => (!x && a.tokenSet ? '' : x.length < 40 ? 'Copy the whole token, it is long.' : '') });
    const cfUrl = field('url', a.mode === 'cloudflare' ? a.url : '', { placeholder: 'https://tv.example.com', attrs: { 'aria-label': 'Public address' }, check: httpsCheck });
    const ownUrl = field('url', a.mode === 'custom' ? a.url : '', { placeholder: 'https://tv.example.com', attrs: { 'aria-label': 'Your address' }, check: httpsCheck });
    const r = radios([
      { v: 'home', t: 'Home network', d: 'Nothing to set up' },
      { v: 'cloudflare', t: 'Cloudflare Tunnel', d: 'From anywhere', x: [token, cfUrl, note('Give the tunnel a public hostname with the service http://localhost:7000.', 'quiet'), link('Open Cloudflare', 'https://one.dash.cloudflare.com/')] },
      { v: 'custom', t: 'My own address', d: 'Your reverse proxy', x: [ownUrl, note(`Point it at port ${settings.ports.app} on this server.`, 'quiet')] },
    ], a.mode);
    const line = el('div', 'qline');
    line.append(el('span', 'qline__l', 'Server address'), host);
    const steps = el('ol', 'tasks');
    steps.hidden = true;
    return {
      text: 'Stremio only adds addons from a secure address. The video still comes over your home network.',
      nodes: [r, line, steps],
      test: true,
      label: () => MODES[r.value()],
      run: async () => {
        const mode = r.value();
        const url = mode === 'cloudflare' ? cfUrl : ownUrl;
        if (!host.valid() | (mode !== 'home' && !url.valid()) | (mode === 'cloudflare' && !token.valid())) throw new Error('');
        settings = await api('settings', { section: 'connection', values: { host: host.input.value.trim(), mode, url: url.input.value.trim(), token: token.input.value.trim() } });
        if (!(await card.grow(() => runTest(steps)))) {
          card.failed = true;
          throw new Error('A step failed. Fix it, or continue and finish this later in Settings.');
        }
        card.tested = true;
        return MODES[mode];
      },
    };
  },
};

function setup(start) {
  const done = start > 0 ? { password: 'Set' } : {};
  const caps = el('ol', 'caps');
  caps.setAttribute('aria-label', 'Answered');
  const card = el('div', 'qcard');
  const inner = el('div', 'qcard__in');
  card.append(inner);
  const msg = el('p', 'qcard__msg');
  msg.setAttribute('role', 'alert');
  const prev = iconButton('back', 'Previous question');
  const next = iconButton('fwd', 'Next question');
  const count = el('span', 'qnav__n num');
  const setCount = reels(count);
  const nav = el('div', 'qnav');
  nav.append(prev, count, next);
  const skip = button('Skip', '');
  const go = faced('btn btn--primary', [['idle', 'Continue'], ['busy', 'Saving', spinner], ['test', 'Testing', spinner], ['anyway', 'Continue anyway']]);
  const foot = el('div', 'qcard__foot');
  foot.append(nav, skip, go);
  const live = el('p', 'visually-hidden');
  live.setAttribute('aria-live', 'polite');
  gate('setup', lockup(), el('h1', '', `Set up ${NAME}`), el('p', 'gate__p', 'Four questions, then it is ready. You can change every answer later in Settings.'), caps, card, live);
  for (const [i] of ASK.entries()) if (done[ASK[i][0]]) capsule(i, false);

  let at = -1;
  let q = null;

  // The card grows or shrinks to its new content instead of jumping.
  card.grow = async (change) => {
    const h0 = card.offsetHeight;
    const p = change();
    if (calm()) return p;
    requestAnimationFrame(() => {
      const h1 = card.offsetHeight;
      if (h0 && h1 !== h0) card.animate([{ height: `${h0}px` }, { height: `${h1}px` }], { duration: 420, easing: 'cubic-bezier(.32,.72,0,1)' });
    });
    return p;
  };
  function swap(nodes) {
    const h0 = card.offsetHeight;
    inner.replaceChildren(...nodes);
    if (calm() || !h0) return;
    const h1 = card.offsetHeight;
    card.animate([{ height: `${h0}px` }, { height: `${h1}px` }], { duration: 420, easing: 'cubic-bezier(.32,.72,0,1)' });
    inner.animate([{ opacity: 0, filter: 'blur(4px)', transform: 'translateY(6px)' }, { opacity: 1, filter: 'none', transform: 'none' }], { duration: 500, easing: EASE });
  }

  function capsule(i, animate = true) {
    const [key, name] = ASK[i];
    let li = caps.querySelector(`[data-k=${key}]`);
    const fresh = !li;
    if (fresh) {
      li = el('li', 'cap');
      li.dataset.k = key;
      const after = [...caps.children].find((c) => ASK.findIndex(([k]) => k === c.dataset.k) > i);
      caps.insertBefore(li, after || null);
    }
    const b = el(i ? 'button' : 'div', 'cap__b');
    if (i) {
      b.type = 'button';
      b.setAttribute('aria-label', `${name}: ${done[key]}. Change it`);
      b.onclick = () => show(i);
    }
    const tick = el('span', 'cap__i');
    tick.append(icon('check', 10, 2.4));
    const later = /not tested/.test(done[key]); // answered, but Stremio may not reach it yet
    tick.classList.toggle('cap__i--later', later);
    b.append(tick, el('span', 'cap__t', name), el('span', 'cap__m', done[key]), el('span', `tag tag--${later ? 'amber' : 'green'}`, later ? 'Check later' : 'Done'));
    li.replaceChildren(b);
    if (fresh && animate && !calm()) li.animate([{ opacity: 0, transform: 'translateY(10px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 600, easing: 'cubic-bezier(.32,.72,0,1)' });
  }

  function show(n) {
    at = n;
    card.failed = false;
    q = QUESTION[ASK[n][0]](card);
    msg.textContent = '';
    skip.classList.toggle('gone', !q.skip);
    go.face('idle');
    setCount(`${n + 1}/${ASK.length}`);
    prev.disabled = n < 2; // the password is set once, from here it changes in Settings
    next.disabled = !(n + 1 < ASK.length && done[ASK[n + 1][0]]);
    live.textContent = `Question ${n + 1} of ${ASK.length}: ${ASK[n][2]}`;
    swap([el('h2', 'qcard__t', ASK[n][2]), el('p', 'qcard__p', q.text), el('div', 'qcard__c'), msg, foot]);
    inner.querySelector('.qcard__c').append(...q.nodes);
    inner.querySelector('.qcard__c input:not([readonly])')?.focus({ preventScroll: true });
  }

  async function answer(fn) {
    if (!['idle', 'anyway'].includes(go.dataset.face)) return;
    const anyway = go.dataset.face === 'anyway';
    go.face(q.test && !anyway ? 'test' : 'busy');
    msg.textContent = '';
    try {
      done[ASK[at][0]] = anyway ? `${q.label()}, not tested` : await fn();
    } catch (e) {
      msg.textContent = e.message;
      if (e.message) shake(card);
      go.face(card.failed ? 'anyway' : 'idle');
      return;
    }
    capsule(at);
    const todo = ASK.findIndex(([k], i) => i > at && !done[k]);
    if (todo > 0) show(todo);
    else finale();
  }
  go.onclick = () => answer(() => q.run());
  skip.onclick = () => q.skip && answer(() => q.skip());
  prev.onclick = () => show(at - 1);
  next.onclick = () => show(at + 1);

  // The last card: an offer to install, with how sure it is that Stremio can reach it.
  function finale() {
    const v = settings;
    const where = el('span', 'chip num', v.addon.replace(/^https:\/\//, '').replace(/\/.*$/, ''));
    const p = el('p', 'qcard__p');
    p.append('Installs the addon from ', where, ' on your Stremio account. Your TV gets it too.');
    const conf = el('span', `conf conf--${card.tested ? 'ok' : 'no'}`);
    const bars = el('span', 'conf__bars');
    for (let i = 0; i < 3; i++) bars.append(el('i'));
    conf.append(bars, el('span', '', card.tested ? 'Connection works' : 'Not tested yet'));
    const install = el('a', 'btn btn--primary', 'Install');
    install.href = v.install;
    const f = el('div', 'qcard__foot');
    f.append(conf, copyButton(v.addon, 'Copy address'), install);
    swap([el('h2', 'qcard__t', 'Add it to Stremio?'), p, f]);
    const open = action('Open the panel', 'ghost', async () => {
      await api('done', {});
      boot();
    }, { busy: 'Opening', ok: 'Ready' });
    const web = link('No Stremio app here? Use Stremio Web', `https://web.stremio.com/#/addons?addon=${encodeURIComponent(v.addon)}`);
    const after = el('div', 'gate__after');
    after.append(web, open);
    card.after(after);
    if (!calm()) after.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 200, easing: EASE, fill: 'backwards' });
    live.textContent = 'All questions answered. Add it to Stremio.';
  }

  const first = ASK.findIndex(([k]) => !done[k]);
  if (first >= 0) show(first);
  else finale();
}

async function boot() {
  let s;
  try {
    s = await api('session');
  } catch {
    const c = el('div', 'qcard');
    const i = el('div', 'qcard__in');
    i.append(el('h1', 'qcard__t', 'The server is not answering'), el('p', 'qcard__p', 'Trying again in a moment.'));
    c.append(i);
    gate('down', lockup(28), c);
    return setTimeout(boot, 3000);
  }
  NAME = s.name;
  put($('brand-name'), NAME);
  document.title = NAME;
  if (s.needsSetup) return setup(0);
  if (!s.signedIn) return showLogin();
  settings = await api('settings');
  if (!s.setupDone) return setup(1);
  delete document.body.dataset.gate;
  $('gate').replaceChildren();
  startLive();
}
boot();
