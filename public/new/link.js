// The line to the server, which knows what the lights are doing. This page shows what it is told and
// asks for changes; it never decides by itself what the lights show. Any number of pages may be open.
//
//   link.now      what is going on (see nowForPhones in server.js), or null before the first word
//   link.home     favourites, colours, drawings, timers (home.js)
//   link.layout   where the lights are: { key, n, pos, ok, sure, strings, flat, guess, map, ... }
//   link.frame    what the lights show at this moment, 3 bytes a light
//   link.on(what, fn)      what: 'now', 'home', 'layout', 'reach' (whether the server answers)
//   link.do(what, body)    ask for something (ACTS in server.js); resolves to the answer
//   link.soon(what, body)  the same for something under a moving finger: the parts are gathered and
//                          sent ten times a second at most

const device = (() => {
  // The same name this phone has in the older app.
  let id = localStorage.getItem('device');
  if (!id) localStorage.setItem('device', (id = crypto.getRandomValues(new Uint32Array(2)).join('-')));
  return id;
})();
const page = `${device}:new-${Math.random().toString(36).slice(2, 8)}`;
const headers = { 'X-Client': device, 'X-Key': page };

const ears = { now: new Set(), home: new Set(), layout: new Set(), reach: new Set(), trouble: new Set() };
const tell = (what, ...more) => ears[what].forEach((fn) => fn(...more));
const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const link = {
  device, page, headers,
  now: null, home: null, layout: null, frame: null, reach: true,
  skew: 0, // how far the server's clock is ahead of this page's
  on(what, fn) {
    ears[what].add(fn);
    return () => ears[what].delete(fn);
  },
  async do(what, body = {}, { quiet = false } = {}) {
    // What a finger last did to the pattern that was playing is not for the next one.
    if (['play', 'back', 'next'].includes(what) && waiting.has('tweak')) {
      const { brightness } = waiting.get('tweak');
      waiting.delete('tweak');
      if (brightness !== undefined) waiting.set('tweak', { brightness });
    }
    let res;
    try {
      res = await fetch(`/api/home/${what}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      reachable(false);
      if (!quiet) tell('trouble', 'The lights\' computer does not answer. Is this phone on the home Wi-Fi?');
      throw new Error('no answer');
    }
    const said = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (!quiet) tell('trouble', said.error || 'That did not work.');
      throw new Error(said.error || String(res.status));
    }
    if (said.now) hear(said.now);
    return said;
  },
  soon(what, body) {
    waiting.set(what, { ...waiting.get(what), ...body });
    flush();
  },
  // Colours straight to the lights, for a scan or to tell sides apart: nothing else gets through meanwhile.
  async show(rgb) {
    const res = await fetch('/api/frame', { method: 'POST', headers: { ...headers, 'X-Take': '1' }, body: rgb });
    if (res.status === 423) throw new Error('Another phone is scanning the lights.');
    if (!res.ok) throw new Error('The number of lights has changed. Start again.');
  },
  bytes,
};

const waiting = new Map();
let sending = false;
async function flush() {
  if (sending) return;
  sending = true;
  while (waiting.size) {
    const [what, body] = waiting.entries().next().value;
    waiting.delete(what);
    const began = performance.now();
    await link.do(what, body).catch(() => {});
    await new Promise((r) => setTimeout(r, Math.max(0, 80 - (performance.now() - began))));
  }
  sending = false;
}
export const settled = async () => {
  while (sending || waiting.size) await new Promise((r) => setTimeout(r, 20));
};

function reachable(yes) {
  if (link.reach === yes) return;
  link.reach = yes;
  tell('reach', yes);
}

let wantHome = -1;
let wantLayout = null;
function hear(now) {
  if (link.now && now.rev < link.now.rev && now.clock < link.now.clock) return; // (an answer overtaken by later news)
  link.now = now;
  link.skew = now.clock - Date.now();
  if (now.home !== wantHome) {
    wantHome = now.home;
    get('/api/home').then((home) => {
      if (home.rev < (link.home?.rev ?? 0)) return;
      link.home = home;
      tell('home', home);
    }).catch(() => (wantHome = -1));
  }
  if (now.layout !== wantLayout) {
    wantLayout = now.layout;
    get('/api/layout').then((l) => {
      const pos = new Float32Array(bytes(l.pos).buffer);
      link.layout = { ...l, n: l.count, pos, ok: bytes(l.ok), sure: l.sure && bytes(l.sure) };
      tell('layout', link.layout);
    }).catch(() => (wantLayout = null));
  }
  tell('now', now);
}

export const get = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
};

let source = null;
let lost = 0;
function open() {
  source?.close();
  source = new EventSource('/api/events');
  source.addEventListener('frame', (e) => {
    link.frame = bytes(JSON.parse(e.data));
  });
  source.addEventListener('now', (e) => {
    clearTimeout(lost);
    lost = 0;
    reachable(true);
    hear(JSON.parse(e.data));
  });
  source.onerror = () => {
    lost ||= setTimeout(() => reachable(false), 2500);
    // (A browser tries again by itself, unless it has given up for good.)
    if (source.readyState === EventSource.CLOSED) setTimeout(open, 2000);
  };
}
open();
// A phone that slept has a line that looks open and is dead.
let left = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) left = Date.now();
  else if (Date.now() - left > 4000 || source.readyState !== EventSource.OPEN) open();
});
