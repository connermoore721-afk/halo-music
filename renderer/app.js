/* Halo Music — renderer */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (ms) => { ms = Math.max(0, ms | 0); const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const img = (images, want = 300) => {
  if (!images || !images.length) return '';
  const sorted = [...images].sort((a, b) => (a.width || 0) - (b.width || 0));
  return (sorted.find((i) => (i.width || 640) >= want) || sorted[sorted.length - 1]).url;
};
// Make a non-button element behave like a button: focusable, Enter/Space activate it.
function activatable(el, fn, label) {
  el.tabIndex = 0; el.setAttribute('role', 'button'); if (label) el.setAttribute('aria-label', label);
  el.onclick = fn;
  el.onkeydown = (e) => {
    if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault(); e.stopPropagation(); fn(e);
  };
  return el;
}
const artists = (t) => (t?.artists || []).map((a) => a.name).join(', ') || t?.show?.name || '';

// ---------------------------------------------------------------- settings
// Bumped whenever the app's Widevine signing changes, so a PC that was refused before tries again.
const SIGN_REV = 2;
const PLAY_IN_HALO_BLOCKED = 'Spotify refused to stream inside Halo on this PC. Turn off Play in Halo in Settings to use the Spotify app, or pick another device with the Spotify button.';
const DEFAULTS = {
  skipIntro: false, light: false, artColors: true, colorCount: '3',
  primary: '#8b5cf6', secondary: '#22d3ee', tertiary: '#f472b6',
  showClock: true, clock24: false, showFlow: true, showList: true, artWallpaper: true,
  blur: 70, glass: 10, lyricStyle: 'word', lyricFont: 'serif', ambientLyrics: true, musicVideo: true, videoBright: 70, builtinPlayer: true, coverSize: 100, listTab: 'recent', edgeGlow: true, edgeVideoColors: true, edgeBeat: true
};
let S = { ...DEFAULTS };

function saveSettings() { window.halo.setSettings(S); }

function applySettings() {
  const b = document.body;
  b.classList.toggle('light', S.light);
  b.classList.toggle('no-clock', !S.showClock);
  b.classList.toggle('no-flow', !S.showFlow);
  b.classList.toggle('no-list', !S.showList);
  b.classList.toggle('art-wallpaper', S.artWallpaper);
  b.classList.toggle('ly-sans', S.lyricFont === 'sans');
  b.classList.toggle('no-ambient', !S.ambientLyrics);
  b.classList.toggle('no-edge', !S.edgeGlow); edgeWave.start();
  if (S.edgeGlow && S.edgeBeat) beat.start(); else beat.stop();
  syncLyricMode();
  b.classList.remove('colors-1', 'colors-2', 'colors-3');
  b.classList.add(`colors-${S.colorCount}`);
  document.documentElement.style.setProperty('--blur', `${S.blur}px`);
  document.documentElement.style.setProperty('--cover-scale', (S.coverSize / 100).toFixed(2));
  document.documentElement.style.setProperty('--video-bright', (S.videoBright / 100).toFixed(2));
  document.documentElement.style.setProperty('--glass-a', (S.glass / 100).toFixed(2));
  $('#wheels').classList.toggle('dim', S.artColors && !!artPalette);
  $$('[data-set]').forEach((el) => {
    const k = el.dataset.set;
    if (el.type === 'checkbox') el.checked = !!S[k]; else { el.value = S[k]; drawRange(el); }
  });
  $$('[data-seg]').forEach((seg) => $$('button', seg).forEach((b2) => {
    const on = b2.dataset.v === String(S[seg.dataset.seg]);
    b2.classList.toggle('on', on); b2.setAttribute('aria-pressed', String(on));
  }));
  // Options that only matter while another one is on are shown as unavailable (not hidden).
  const dep = { edgeVideoColors: S.edgeGlow && S.musicVideo, edgeBeat: S.edgeGlow, clock24: S.showClock, coverSize: S.showFlow, videoBright: S.musicVideo, blur: S.artWallpaper };
  Object.entries(dep).forEach(([k, on]) => {
    const el = $(`[data-set="${k}"]`); if (!el) return;
    el.disabled = !on; el.closest('.st-row')?.classList.toggle('off', !on);
  });
  const wheelsLocked = S.artColors && !!artPalette;
  $('#wheelHint').textContent = wheelsLocked ? 'Using colors from the artwork. Pick a color to use your own.' : S.artColors ? 'Colors come from the artwork once a song plays.' : 'Drag on a wheel, or focus it and use the arrow keys.';
  applyColors();
  updateClock();
}

// Plain (unsynced) lyrics can only be shown as lines, whatever the style setting says.
function syncLyricMode() {
  const plainOnly = !lyricState.lines.length && !!lyricState.plain;
  const fx = !plainOnly && FX_STYLES.includes(S.lyricStyle);
  document.body.classList.toggle('ly-lines-mode', plainOnly || S.lyricStyle === 'lines');
  document.body.classList.toggle('ly-fx', fx);
  FX_STYLES.forEach((n) => document.body.classList.toggle(`ly-fx-${n}`, fx && S.lyricStyle === n));
}
// Range sliders show their value and fill up to the thumb.
const RANGE_FMT = { coverSize: (v) => `${v}%`, videoBright: (v) => `${v}%`, blur: (v) => `${v}px`, glass: (v) => `${v}%` };
function drawRange(el) {
  const min = Number(el.min), max = Number(el.max), v = Number(el.value);
  el.style.setProperty('--val', `${((v - min) / (max - min)) * 100}%`);
  const out = el.closest('.st-row')?.querySelector('.st-val');
  const text = (RANGE_FMT[el.dataset.set] || String)(v);
  if (out) out.textContent = text;
  el.setAttribute('aria-valuetext', text);
}

let artPalette = null;
function applyColors() {
  const pal = S.artColors && artPalette ? artPalette : [S.primary, S.secondary, S.tertiary];
  const root = document.documentElement.style;
  root.setProperty('--c1', pal[0]); root.setProperty('--c2', pal[1]); root.setProperty('--c3', pal[2]);
  positionWheels();
}

function bindSettings() {
  $$('[data-set]').forEach((el) => {
    el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
      const k = el.dataset.set;
      S[k] = el.type === 'checkbox' ? el.checked : Number(el.value);
      applySettings(); saveSettings();
      if (k === 'showFlow' || k === 'showList') renderAll();
      if (k === 'coverSize') layoutFlow();
      if (k === 'builtinPlayer') { if (S.builtinPlayer) { S.builtinUnsupported = false; builtin.givingUp = false; deadDevices.clear(); saveSettings(); startBuiltin(); } else { builtin.player?.disconnect(); builtin.player = null; builtin.ready = builtin.active = false; setBuiltinStatus('off'); } }
      if (k === 'musicVideo') { if (S.musicVideo) loadVideo(st.playback?.item); else stopVideo(); }
    });
  });
  $$('[data-seg]').forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const was = S[seg.dataset.seg];
    S[seg.dataset.seg] = b.dataset.v; applySettings(); saveSettings();
    if (seg.dataset.seg === 'lyricStyle' && was !== b.dataset.v) { if (videoAllowed()) { if (!vid.forId) loadVideo(st.playback?.item); } else stopVideo(); nowPlayingLayout(); }
    if (seg.dataset.seg === 'lyricStyle') { lyricState.lineIdx = -2; lyricState.wordKey = ''; lyricState.fxBuilt = null; $('#lyFx').innerHTML = ''; renderLyricLines(); }
  }));
  // Color wheels
  $$('.wheel').forEach((w) => {
    const key = w.dataset.wheel;
    const pick = (e) => {
      const r = w.getBoundingClientRect();
      let x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
      const rad = r.width / 2, d = Math.min(Math.hypot(x, y), rad);
      const ang = Math.atan2(y, x);
      const hue = ((ang * 180) / Math.PI + 360) % 360; // matches conic from 90deg w/ reversed direction below
      const sat = d / rad;
      S[key] = hslToHex(wheelHue(hue), 0.35 + sat * 0.65, 0.62 - sat * 0.1);
      S.artColors = false;
      applySettings();
    };
    w.addEventListener('keydown', (e) => {
      const keys = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, .08], ArrowDown: [0, -.08] };
      const d = keys[e.key]; if (!d) return;
      e.preventDefault(); e.stopPropagation();
      const cur = getComputedStyle(document.documentElement).getPropertyValue(`--c${{ primary: 1, secondary: 2, tertiary: 3 }[key]}`).trim();
      const [h, s0] = hexToHsl(cur || S[key]);
      const sat = clamp((s0 - 0.35) / 0.65 + d[1], 0, 1);
      S[key] = hslToHex((h + d[0] + 360) % 360, 0.35 + sat * 0.65, 0.62 - sat * 0.1);
      S.artColors = false; applySettings();
      clearTimeout(w.saveT); w.saveT = setTimeout(saveSettings, 400);
    });
    w.addEventListener('pointerdown', (e) => {
      w.setPointerCapture(e.pointerId); w.classList.add('drag'); pick(e);
      const mv = (ev) => pick(ev);
      const up = () => { w.classList.remove('drag'); w.removeEventListener('pointermove', mv); w.removeEventListener('pointerup', up); saveSettings(); };
      w.addEventListener('pointermove', mv); w.addEventListener('pointerup', up);
    });
  });
}
// conic-gradient(from 90deg, red, magenta, blue, cyan, green, yellow, red) → angle 0 (right, 3 o'clock... measured from top) mapping
function wheelHue(screenAngle) {
  // screenAngle: 0 = right, 90 = down. Conic starts at 90deg (pointing right) going clockwise with hue decreasing.
  return (360 - screenAngle) % 360;
}
function positionWheels() {
  const cs = getComputedStyle(document.documentElement);
  $$('.wheel').forEach((w) => {
    const keyIdx = { primary: 1, secondary: 2, tertiary: 3 }[w.dataset.wheel];
    const hex = cs.getPropertyValue(`--c${keyIdx}`).trim() || '#fff';
    const [h, s] = hexToHsl(hex);
    const ang = ((360 - h) % 360) * Math.PI / 180;
    const sat = clamp((s - 0.35) / 0.65, 0, 1);
    const k = $('.wheel-knob', w);
    k.style.left = `${50 + Math.cos(ang) * sat * 50}%`;
    k.style.top = `${50 + Math.sin(ang) * sat * 50}%`;
    k.style.background = hex;
    w.setAttribute('aria-valuetext', `${hex} (hue ${Math.round(h)}°, ${Math.round(sat * 100)}% saturation)`);
  });
}
function hslToHex(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => { const k = (n + h / 30) % 12; const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(c * 255).toString(16).padStart(2, '0'); };
  return `#${f(0)}${f(8)}${f(4)}`;
}
function hexToHsl(hex) {
  const m = hex.replace('#', '').match(/.{2}/g); if (!m) return [0, 0, 0];
  let [r, g, b] = m.map((x) => parseInt(x, 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60;
  }
  return [h, s, l];
}

// Extract a 3-colour palette from album artwork
function extractPalette(url) {
  return new Promise((resolve) => {
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 32;
        const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(im, 0, 0, 32, 32);
        const d = ctx.getImageData(0, 0, 32, 32).data;
        const buckets = new Map();
        for (let i = 0; i < d.length; i += 4) {
          const [h, s, l] = hexToHsl('#' + [d[i], d[i + 1], d[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join(''));
          if (l < .08 || l > .95) continue;
          const key = Math.round(h / 24);
          const w = (s + .05) * (1 - Math.abs(l - .5));
          const b = buckets.get(key) || { w: 0, h: 0, s: 0, l: 0 };
          b.w += w; b.h += h * w; b.s += s * w; b.l += l * w; buckets.set(key, b);
        }
        const top = [...buckets.values()].filter((b) => b.w > 0).sort((a, b) => b.w - a.w)
          .map((b) => hslToHex(b.h / b.w, clamp(b.s / b.w * 1.25, .45, .95), clamp(b.l / b.w, .5, .66)));
        while (top.length < 3) top.push(top[0] ? hslToHex((hexToHsl(top[0])[0] + 40 * top.length) % 360, .7, .6) : DEFAULTS.primary);
        resolve(top.slice(0, 3));
      } catch { resolve(null); }
    };
    im.onerror = () => resolve(null);
    im.src = url;
  });
}

// ---------------------------------------------------------------- Spotify API
class ApiError extends Error { constructor(status, body) { super(body?.error?.message || `Spotify error ${status}`); this.status = status; this.reason = body?.error?.reason; } }

async function api(path, { method = 'GET', body, query } = {}, attempt = 0) {
  const token = await window.halo.token().catch(() => null);
  if (!token) { showConnect(); throw new ApiError(401, { error: { message: 'Not logged in' } }); }
  const url = new URL(path.startsWith('http') ? path : `https://api.spotify.com/v1${path}`);
  if (query) Object.entries(query).forEach(([k, v]) => v !== undefined && v !== null && url.searchParams.set(k, v));
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  if (res.status === 429 && attempt < 3) {
    const wait = Number(res.headers.get('Retry-After') || 1) * 1000;
    await sleep(Math.min(wait, 8000)); return api(path, { method, body, query }, attempt + 1);
  }
  if (res.status === 204 || res.status === 202) return null;
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

// Make sure some Spotify device is active. Spotify parks an idle player as "inactive" and then
// refuses play/next/previous until playback is transferred to a device again.
// Devices can also be listed but unreachable ("Device not found"): a sleeping Spotify app, a phone
// that went offline, or Halo's own player when Spotify won't stream to it. Those are skipped and
// the next device is tried; if none answers, the Spotify app is woken up in the background.
const deadDevices = new Map(); // device id -> when it last failed
const isDead = (id) => Date.now() - (deadDevices.get(id) || 0) < 90000;
const listDevices = async () => (await api('/me/player/devices').catch(() => null))?.devices || [];
const isHaloDevice = (d) => d.id === builtin.deviceId || d.name === 'Halo Music';
// Halo's own player only counts once Spotify itself lists it (otherwise it isn't really registered).
const usableDevice = (d, exclude) => d && !d.is_restricted && d.id !== exclude && !isDead(d.id) && (!isHaloDevice(d) || (builtin.ready && d.id === builtin.deviceId));
const isGone = (e) => e?.status === 404 || e?.status === 502 || e?.status === 503 || /device not found/i.test(e?.message || '');

async function transferTo(id, play, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try { await api('/me/player', { method: 'PUT', body: { device_ids: [id], play } }); return true; }
    catch (e) { if (!isGone(e)) throw e; if (i < tries - 1) await sleep(600 * (i + 1)); }
  }
  markDead(id);
  return false;
}
function markDead(id) {
  if (!id) return;
  deadDevices.set(id, Date.now());
  if (S.lastDeviceId === id) { S.lastDeviceId = null; saveSettings(); }
  if (id === builtin.deviceId && builtin.player) disableBuiltin('Spotify can’t reach the player inside Halo on this PC');
}

async function ensureDevice({ play = false, exclude, launch } = {}) {
  // Start the Spotify app only for something you just did (not for automatic steps like
  // "song ended, play the next one"), and never while you've asked for Play in Halo.
  const userAsked = Date.now() - (st.userActAt || 0) < 5000;
  const mayLaunch = (launch ?? userAsked) && !S.builtinPlayer;
  let devices = await listDevices();
  const usable = () => devices.filter((d) => usableDevice(d, exclude));
  const active = usable().find((d) => d.is_active);
  if (active && !play) return active.id;
  // Order: the active one, Halo's own player, the device you used last, this PC, anything else.
  const order = (list) => {
    const pick = [list.find((d) => d.is_active), builtin.ready && list.find((d) => d.id === builtin.deviceId),
      list.find((d) => d.id === S.lastDeviceId), ...list.filter((d) => d.type === 'Computer'), ...list];
    return [...new Set(pick.filter(Boolean).map((d) => d.id))];
  };
  for (const id of order(usable())) {
    if (await transferTo(id, play)) { rememberDevice(id); await waitForDevice(id); return id; }
  }
  const fail = () => { const e = new ApiError(404, { error: { message: 'No device', reason: 'NO_ACTIVE_DEVICE' } }); e.handled = true; return e; };
  if (!mayLaunch) {
    if (S.builtinPlayer && userAsked) toast(S.builtinUnsupported ? PLAY_IN_HALO_BLOCKED : builtin.status === 'failed' ? `Play in Halo isn\u2019t working (${builtin.error}). Turn it off in Settings to use the Spotify app.` : 'Play in Halo is still starting. Try again in a moment.');
    throw fail();
  }
  // Nothing reachable: start (or wake) the Spotify app hidden in the background and wait for it.
  toast('Starting Spotify in the background…');
  const how = await window.halo.launchSpotify().catch(() => 'missing');
  if (how !== 'missing') {
    [...deadDevices.keys()].forEach((id) => { if (id !== builtin.deviceId) deadDevices.delete(id); }); // it may answer now
    for (let i = 0; i < 20; i++) {
      await sleep(1000);
      devices = await listDevices();
      const cand = order(usable().filter((d) => !isHaloDevice(d) || builtin.ready));
      for (const id of cand) {
        if (await transferTo(id, play, 2)) { rememberDevice(id); await waitForDevice(id); return id; }
      }
    }
  }
  toast('Couldn’t reach Spotify on any device. Open the Spotify app on this PC (or your phone), play anything once, then try again.');
  openDeviceMenu();
  throw fail();
}
// Wait (up to ~2.5s) until Spotify reports the device as the active one, instead of a fixed pause.
async function waitForDevice(id) {
  for (let i = 0; i < 12; i++) {
    if (id === builtin.deviceId && builtin.active) return;
    const p = await api('/me/player').catch(() => null);
    if (p?.device?.id === id) return;
    await sleep(200);
  }
}
function rememberDevice(id) { if (id && S.lastDeviceId !== id) { S.lastDeviceId = id; saveSettings(); } }

function friendly(e) {
  if (e.reason === 'PREMIUM_REQUIRED') return 'Controlling playback needs Spotify Premium.';
  if (isGone(e) || e.reason === 'NO_ACTIVE_DEVICE') return 'Spotify couldn’t reach that device. Open the Spotify app on this PC or pick another device with the Spotify button.';
  if (e.status === 429) return 'Spotify is busy (too many requests). Try again in a few seconds.';
  return e.message || 'Spotify refused that action.';
}

// Player command: if no device is active, wake one up and retry. quiet403 lets the caller
// handle "restriction" errors (e.g. no previous track) with its own fallback.
async function cmd(path, opts = {}, { quiet403 = false } = {}) {
  if (path === '/me/player/play' && opts.body) st.lastPlayRequest = { body: opts.body, at: Date.now() };
  try {
    return await api(path, opts);
  } catch (e) {
    let err = e;
    if (isGone(e) || e.reason === 'NO_ACTIVE_DEVICE') {
      try {
        const run = (id) => api(path, { ...opts, query: { ...(opts.query || {}), device_id: id } });
        let id = await ensureDevice();
        try { return await run(id); }
        catch (e2) {
          if (!isGone(e2)) throw e2;
          await sleep(900); // the device can take a moment to wake up
          try { return await run(id); }
          catch (e4) {
            if (!isGone(e4)) throw e4;
            markDead(id); // listed but unreachable: use another device
            id = await ensureDevice({ exclude: id });
            return await run(id);
          }
        }
      } catch (e3) { err = e3; }
    }
    if (!err.handled && !(quiet403 && (err.status === 403 || err.status === 400))) { toast(friendly(err)); err.handled = true; }
    throw err;
  }
}

// ---------------------------------------------------------------- state
const st = {
  me: null,
  playback: null,      // /me/player response
  fetchedAt: 0,
  trackId: null,
  queue: [],
  recent: [],
  playlists: null,
  liked: false,
  volume: 50,
  volSetAt: 0,
  lastVolume: 50,
  seeking: false,
  volDragging: false,
  browse: 0,           // cover flow browse offset
  lastItem: null,      // last track seen, kept while Spotify is idle
  trackSeq: 0,
  introApplied: new Set()
};

function progressNow() {
  const p = st.playback; if (!p || !p.item) return 0;
  if (!p.item.duration_ms) return p.progress_ms || 0;
  const base = p.progress_ms || 0;
  return clamp(base + (p.is_playing ? Date.now() - st.fetchedAt : 0), 0, p.item.duration_ms);
}

let pollTimer = null;
async function poll() {
  clearTimeout(pollTimer);
  try {
    const askedAt = Date.now();
    let p = await api('/me/player', { query: { additional_types: 'track,episode' } });
    // Just picked a song: Spotify may still report the old one for a moment. Keep the new one on screen.
    if (st.optimisticUntil > Date.now() && st.playback?.item && p?.item && (p.item.id || p.item.uri) !== (st.playback.item.id || st.playback.item.uri)) {
      pollTimer = setTimeout(poll, 400); return;
    }
    const wasOptimistic = st.playback?.optimistic;
    if (!p || !p.item) {
      // Spotify went idle (no active device) or is between tracks: keep showing the last song, paused.
      const last = st.playback?.item || st.lastItem;
      p = last ? { ...(st.playback || {}), ...(p || {}), item: last, is_playing: false, progress_ms: st.playback?.progress_ms ?? 0, idle: true } : p;
    }
    // The device that was playing vanished (e.g. you closed the Spotify app): say so once, calmly.
    if (p?.idle && !st.playback?.idle && st.playback?.is_playing && !st.lastWasBuiltin && Date.now() - (st.userActAt || 0) > 3000) toast('Spotify stopped (the app was closed). Press play to carry on.');
    if (p && !p.idle) st.lastWasBuiltin = !!(builtin.deviceId && p.device?.id === builtin.deviceId);
    // Spotify measured the position somewhere during the request: use the middle of it, not the end.
    let at = p && !p.idle ? Math.round((askedAt + Date.now()) / 2) : Date.now();
    const same = p?.item && st.playback?.item && (p.item.id || p.item.uri) === (st.playback.item.id || st.playback.item.uri);
    if (same && p.is_playing && st.playback.is_playing && !p.idle) {
      // Playing in Halo: the player itself knows the exact position, the web API can lag behind.
      if (p.device?.id && p.device.id === builtin.deviceId && builtin.player) {
        const bs = await builtin.player.getCurrentState().catch(() => null);
        if (bs && !bs.paused) { p.progress_ms = bs.position; at = Date.now(); }
      } else {
        // Spotify sometimes answers with a stale position, a little behind. One such answer is
        // ignored (that's what made lyrics lag now and then); if the next one agrees, it's real.
        const was = progressNow(), now = p.progress_ms + (Date.now() - at);
        const behind = was - now;
        if (behind > 200 && behind < 2500 && !st.staleOnce) { st.staleOnce = true; p.progress_ms = was; at = Date.now(); }
        else st.staleOnce = false;
      }
    } else st.staleOnce = false;
    st.playback = p; st.fetchedAt = at;
    if (p?.item) st.lastItem = p.item;
    if (p?.device?.id && !p.idle) rememberDevice(p.device.id);
    onPlayback();
    if (wasOptimistic && p?.item && (p.item.id || p.item.uri) === st.trackId) refreshLists(); // confirmed: get the real queue
  } catch (e) { if (e.status === 401) return; }
  const fast = st.fastUntil > Date.now();
  pollTimer = setTimeout(poll, document.hidden ? 6000 : fast ? 500 : builtin.active ? 3000 : 2000);
}
const refreshSoon = (ms = 250) => { st.fastUntil = Date.now() + 3000; clearTimeout(pollTimer); pollTimer = setTimeout(poll, Math.min(ms, 300)); };
async function refreshLists() {
  const seq = st.trackSeq;
  await Promise.all([loadQueue(), loadRecent()]);
  if (seq === st.trackSeq) renderAll();
}

// Show a song the moment you pick it, before Spotify confirms (that takes up to a second).
function showNow(track, upcoming) {
  if (!track) return;
  const prev = st.playback?.item;
  if (upcoming) st.queue = upcoming;
  else {
    const qi = st.queue.findIndex((t) => t.uri === track.uri);
    if (qi >= 0) st.queue = st.queue.slice(qi + 1);
  }
  if (prev && prev.uri !== track.uri) st.recent = [prev, ...st.recent.filter((t) => t.uri !== prev.uri && t.uri !== track.uri)];
  st.playback = { ...(st.playback || {}), item: track, progress_ms: 0, is_playing: true, idle: false, optimistic: true };
  st.fetchedAt = Date.now(); st.lastItem = track;
  st.optimisticUntil = Date.now() + 3000;
  onPlayback();
}

function onPlayback() {
  const p = st.playback, item = p?.item;
  document.body.classList.toggle('paused', !p?.is_playing);
  $('#icoPlay').innerHTML = p?.is_playing ? '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/>' : '<path d="M8 5.5v13l11-6.5z"/>';
  $('#btnPlay').setAttribute('aria-label', p?.is_playing ? 'Pause' : 'Play'); $('#btnPlay').title = p?.is_playing ? 'Pause (Space)' : 'Play (Space)';
  const sh = $('#btnShuffle'); sh.classList.toggle('active', !!p?.shuffle_state); sh.setAttribute('aria-pressed', String(!!p?.shuffle_state));
  const rep = $('#btnRepeat'), rs = p?.repeat_state || 'off';
  rep.classList.toggle('active', rs !== 'off'); rep.classList.toggle('one', rs === 'track'); rep.setAttribute('aria-pressed', String(rs !== 'off'));
  rep.title = rep.ariaLabel = { off: 'Repeat: off', context: 'Repeat: all', track: 'Repeat: this song' }[rs];
  if (p?.device && !st.volDragging && Date.now() - st.volSetAt > 2500) {
    const v = p.device.volume_percent, known = S.deviceVolumes?.[p.device.id];
    // Some devices (often the Windows desktop app) report 0 or nothing even while playing at
    // a normal volume. In that case show the level last set from Halo for this device.
    if (v != null && v > 0) st.volume = v;
    else if (known != null) st.volume = known;
    else if (v != null) st.volume = v;
    drawVolume();
  }

  const id = item ? (item.id || item.uri) : null;
  if (id !== st.trackId) { st.trackId = id; onTrackChange(item); }
  $('#tDur').textContent = fmt(item?.duration_ms || 0);
  syncVideo();

  if (p?.is_playing && !p.idle) st.playedHere = true;
  watchForSongEnd(p, item);
  if (!!p?.is_playing !== st.wasPlaying) { st.wasPlaying = !!p?.is_playing; if (st.wasPlaying) scheduleFocus(); else { clearTimeout(focusTimer); document.body.classList.remove('np-focus'); } }

  // "Start songs at 0:15"
  if (S.skipIntro && item && p.is_playing && !st.introApplied.has(id) && item.duration_ms > 60000) {
    st.introApplied.add(id);
    if ((p.progress_ms || 0) < 8000) cmd('/me/player/seek', { method: 'PUT', query: { position_ms: 15000 } }).then(() => refreshSoon()).catch(() => {});
  }
}

async function onTrackChange(item) {
  const art = item ? img(item.album?.images || item.images || item.show?.images, 640) : '';
  // Player bar
  $('#pbTitle').textContent = item?.name || 'Not Playing';
  $('#pbArtist').textContent = item ? artists(item) : 'Play something in Spotify';
  const pa = $('#pbArt'); pa.style.backgroundImage = art ? `url("${art}")` : ''; pa.classList.toggle('has', !!art);
  // The glowing border flares up when the song changes
  if (item) edgeWave.kick();
  if (item) { document.body.classList.remove('edge-kick'); void document.body.offsetWidth; document.body.classList.add('edge-kick'); clearTimeout(onTrackChange.kick); onTrackChange.kick = setTimeout(() => document.body.classList.remove('edge-kick'), 1200); }
  // Backdrop crossfade
  setBackdrop(art);
  // Palette
  if (art) extractPalette(img(item.album?.images || item.images, 64) || art).then((pal) => { artPalette = pal; applySettings(); });
  else { artPalette = null; applySettings(); }
  // Lyrics overlay meta
  $('#lyArt').src = art || ''; $('#lyTitle').textContent = item?.name || ''; $('#lyArtist').textContent = item ? artists(item) : '';
  st.browse = 0; clearTimeout(dwellTimer); $$('.card.arming').forEach((c) => c.classList.remove('arming'));
  // Liked?
  st.liked = false; drawLike();
  if (item?.type === 'track' && item.id) api('/me/tracks/contains', { query: { ids: item.id } })
    .catch(() => api('/me/library/contains', { query: { uris: item.uri } }))
    .then((r) => { st.liked = !!r?.[0]; drawLike(); }).catch(() => {});
  // Queue + recent (ignore the result if another track change happened meanwhile)
  const seq = ++st.trackSeq;
  renderAll(); // draw right away with what we know
  preloadArt();
  if (!st.playback?.optimistic) {
    await Promise.all([loadQueue(), loadRecent()]);
    if (seq !== st.trackSeq) return;
    renderAll();
    preloadArt();
  }
  loadLyrics(item);
  loadVideo(item);
}

// Warm the image cache for the next few covers so they appear instantly.
function preloadArt() {
  st.queue.slice(0, 4).forEach((t) => {
    [640, 300].forEach((w) => { const u = img(t.album?.images || t.images, w); if (u) { const im = new Image(); im.src = u; } });
  });
}

let bdFlip = false;
function setBackdrop(url) {
  const a = $('#bdArtA'), b = $('#bdArtB');
  const [show, hide] = bdFlip ? [a, b] : [b, a]; bdFlip = !bdFlip;
  if (!url) { a.classList.remove('on'); b.classList.remove('on'); return; }
  const pre = new Image(); pre.onload = () => { show.style.backgroundImage = `url("${url}")`; show.classList.add('on'); hide.classList.remove('on'); }; pre.src = url;
}

async function loadQueue() {
  try { const q = await api('/me/player/queue'); st.queue = (q?.queue || []).filter(Boolean); } catch { st.queue = []; }
}
async function loadRecent() {
  try {
    const r = await api('/me/player/recently-played', { query: { limit: 20 } });
    const seen = new Set([st.trackId]);
    st.recent = (r?.items || []).map((x) => x.track).filter((t) => t && !seen.has(t.id) && seen.add(t.id));
  } catch { st.recent = []; }
}
const LIKED_ART = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b2bd9"/><stop offset="1" stop-color="#9ec5f8"/></linearGradient></defs><rect width="128" height="128" fill="url(#g)"/><path d="M64 98S30 78 30 53a17 17 0 0 1 34-6 17 17 0 0 1 34 6c0 25-34 45-34 45z" fill="#fff"/></svg>');
async function loadPlaylists() {
  if (st.playlists) return st.playlists;
  let lists = [], likedTotal = null;
  await Promise.all([
    api('/me/playlists', { query: { limit: 50 } }).then((r) => { lists = (r?.items || []).filter(Boolean); }).catch(() => {}),
    api('/me/tracks', { query: { limit: 1 } }).then((r) => { likedTotal = r?.total ?? null; }).catch(() => {})
  ]);
  const liked = { type: 'playlist', liked: true, name: 'Liked Songs', uri: st.me?.id ? `spotify:user:${st.me.id}:collection` : '', images: [{ url: LIKED_ART }], items: likedTotal != null ? { total: likedTotal } : undefined, owner: { display_name: st.me?.display_name || '' } };
  st.playlists = [liked, ...lists.filter((p) => !/:collection$/.test(p.uri || ''))];
  return st.playlists;
}
// Play Liked Songs as a whole (so it keeps going). If Spotify won't take that, play them as a list.
async function playLiked() {
  toast('Playing Liked Songs');
  const ctx = st.playlists?.[0]?.uri;
  if (ctx) {
    try { await cmd('/me/player/play', { method: 'PUT', body: { context_uri: ctx } }, { quiet403: true }); return refreshSoon(); }
    catch (e) { if (e.handled) return refreshSoon(); }
  }
  try {
    const r = await api('/me/tracks', { query: { limit: 50 } });
    const uris = (r?.items || []).map((x) => x.track?.uri).filter(Boolean);
    if (uris.length) await cmd('/me/player/play', { method: 'PUT', body: { uris } });
    else toast('No liked songs yet');
  } catch {}
  refreshSoon();
}

// ---------------------------------------------------------------- cover flow
// The cover flow holds every song of the playlist / album / Liked Songs you're playing, in order,
// each song once. Only 7 covers are visible at a time (3 each side), and only the covers near the
// centre exist on the page, so huge playlists stay smooth.
const FLOW_SIDE = 3;
const ctxCache = new Map(); // context uri -> { tracks: [], done: bool }
const sameTrack = (a, b) => !!(a && b) && (a.uri === b.uri || (!!a.id && (a.id === b.id || a.id === b.linked_from?.id || a.linked_from?.id === b.id)));

async function fetchPages(path, map, onPage, max = 2000) {
  let url = path, query = { limit: 50 }; const out = [];
  while (url && out.length < max) {
    const r = await api(url, { query }); query = undefined;
    out.push(...(r?.items || []).map(map).filter((t) => t?.uri));
    onPage(out);
    url = r?.next || null;
  }
  return out;
}
async function loadContextTracks(uri) {
  if (!uri || ctxCache.has(uri)) return;
  const entry = { tracks: [], done: false }; ctxCache.set(uri, entry);
  const show = (list) => { entry.tracks = list.slice(); if (st.playback?.context?.uri === uri) renderFlow(); };
  const [, kind, id] = uri.match(/^spotify:(?:user:[^:]+:)?(playlist|album|collection)(?::([^:]+))?$/) || [];
  try {
    if (kind === 'playlist') {
      const map = (x) => x?.item || x?.track;
      try { await fetchPages(`/playlists/${id}/items`, map, show); }
      catch (e) { if (![403, 404].includes(e.status)) throw e; await fetchPages(`/playlists/${id}/tracks`, map, show); }
    } else if (kind === 'album') {
      const al = await api(`/albums/${id}`);
      const withArt = (t) => t && { ...t, album: { name: al?.name, uri: al?.uri, images: al?.images || [] } };
      show((al?.tracks?.items || []).map(withArt).filter(Boolean));
      if (al?.tracks?.next) await fetchPages(al.tracks.next, withArt, (more) => show([...(al.tracks.items || []).map(withArt), ...more]));
    } else if (kind === 'collection') {
      await fetchPages('/me/tracks', (x) => x?.track, show);
    }
  } catch { /* not readable (e.g. a Spotify-made playlist): fall back to recent + queue */ }
  entry.done = true;
}

function flowItems() {
  const cur = st.playback?.item || st.lastItem;
  if (!cur) return [];
  const ctxUri = st.playback?.context?.uri;
  if (ctxUri && !ctxCache.has(ctxUri)) loadContextTracks(ctxUri);
  const ctx = ctxCache.get(ctxUri)?.tracks || [];
  const at = ctx.findIndex((t) => sameTrack(t, cur));
  const R = (t) => ({ t, kind: 'recent' }), Q = (t) => ({ t, kind: 'queue' });
  let list;
  if (at >= 0 && !st.playback?.shuffle_state) {
    // Songs you queued yourself play before the rest of the playlist.
    const manual = []; for (const t of st.queue) { if (ctx.some((c) => sameTrack(c, t))) break; manual.push(t); }
    list = [...ctx.slice(0, at).map(R), { t: cur, kind: 'current' }, ...manual.map(Q), ...ctx.slice(at + 1).map(Q)];
  } else if (at >= 0) {
    // Shuffled: what Spotify will actually play next first, then the rest of the playlist.
    const played = st.recent.filter((t) => ctx.some((c) => sameTrack(c, t))).reverse();
    list = [...played.map(R), { t: cur, kind: 'current' }, ...st.queue.map(Q), ...ctx.map(Q)];
  } else {
    list = [...st.recent.slice(0, 20).reverse().map(R), { t: cur, kind: 'current' }, ...st.queue.map(Q)];
  }
  // Each song only once (the queue repeats songs when a playlist is short). Upcoming songs win
  // over played ones, and nearer copies over farther ones.
  const seen = new Set([cur.uri, cur.id, cur.linked_from?.id].filter(Boolean));
  const fresh = (x) => {
    const keys = [x.t?.uri, x.t?.id, x.t?.linked_from?.id].filter(Boolean);
    if (!x.t?.uri || keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k)); return true;
  };
  const ci = list.findIndex((x) => x.kind === 'current');
  const after = list.slice(ci + 1).filter(fresh);
  const before = list.slice(0, ci).reverse().filter(fresh).reverse();
  return [...before, list[ci], ...after];
}

function renderFlow() {
  st.flow = flowItems();
  st.flowCur = st.flow.findIndex((x) => x.kind === 'current');
  $('#flowEmpty').classList.toggle('hidden', st.flow.length > 0);
  layoutFlow();
}

const coverPx = () => Math.min(window.innerHeight * 0.30, 300) * (S.coverSize || 100) / 100 + 18; // + card frame
const flowPos = (o, size) => {
  const a = Math.abs(o), s = Math.sign(o);
  return { x: o === 0 ? 0 : s * (size * 0.72 + (a - 1) * size * 0.36), z: o === 0 ? 60 : -140 - a * 50, ry: o === 0 ? 0 : -s * 52 };
};
// Put the covers around the current browse position on the page and lay them out in 3D.
function layoutFlow() {
  const flow = $('#flow'), items = st.flow || [], cur = st.flowCur ?? -1, size = coverPx();
  if (cur < 0) { st.browse = 0; $$('.card', flow).forEach((el) => el.remove()); return; }
  st.browse = clamp(st.browse, -cur, items.length - 1 - cur);
  const mid = cur + st.browse;
  const lo = Math.max(0, mid - FLOW_SIDE - 2), hi = Math.min(items.length - 1, mid + FLOW_SIDE + 2);
  const byKey = new Map($$('.card', flow).filter((c) => c.dataset.key !== 'dead').map((c) => [c.dataset.key, c]));
  const keep = new Set(); const cards = [];
  for (let i = lo; i <= hi; i++) {
    const it = items[i], key = it.t.uri, off = i - cur;
    keep.add(key);
    let el = byKey.get(key);
    if (!el) {
      el = document.createElement('div'); el.className = 'card'; el.dataset.key = key;
      el.innerHTML = `<div class="card-art"></div><div class="card-reflect"></div><div class="card-cap"><div class="t"></div><div class="a"></div></div>`;
      // Fade in from just outside the visible covers.
      const p = flowPos(Math.sign(off - st.browse || 1) * (FLOW_SIDE + 2), size);
      el.style.transform = `translateX(${p.x}px) translateZ(${p.z}px) rotateY(${p.ry}deg)`;
      el.style.opacity = '0';
      // Arrow keys on a focused cover browse the flow, like the scroll wheel.
      el.addEventListener('keydown', (e) => {
        const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!d || e.shiftKey) return;
        e.preventDefault(); e.stopPropagation(); browseBy(d);
        requestAnimationFrame(() => $$('.card', flow).find((c) => c.dataset.key !== 'dead' && c._offset === st.browse)?.focus({ preventScroll: true }));
      });
      flow.appendChild(el);
    }
    if (el._art !== it.t) {
      el._art = it.t;
      const art = img(it.t.album?.images || it.t.images, 300);
      $('.card-art', el).style.backgroundImage = art ? `url("${art}")` : '';
      $('.card-reflect', el).style.backgroundImage = art ? `url("${art}")` : '';
      $('.t', el).textContent = it.t.name; $('.a', el).textContent = artists(it.t);
    }
    activatable(el, () => onCardClick(it, off), `${it.t.name}, ${artists(it.t)}${it.kind === 'current' ? ' (now playing)' : it.kind === 'recent' ? ' (played before)' : ' (up next)'}`);
    el._offset = off; el._current = it.kind === 'current';
    cards.push(el);
  }
  byKey.forEach((el, key) => {
    if (keep.has(key)) return;
    el.dataset.key = 'dead'; el.style.opacity = '0'; el.style.pointerEvents = 'none'; el.tabIndex = -1;
    setTimeout(() => el.remove(), 600);
  });
  requestAnimationFrame(() => cards.forEach((el) => {
    const o = el._offset - st.browse, a = Math.abs(o), p = flowPos(o, size);
    el.style.transform = `translateX(${p.x}px) translateZ(${p.z}px) rotateY(${p.ry}deg)`;
    el.style.opacity = a > FLOW_SIDE ? '0' : a === FLOW_SIDE ? '.7' : '1';
    el.style.zIndex = String(100 - a);
    el.style.filter = o === 0 ? 'none' : `brightness(${1 - Math.min(a, 4) * 0.12})`;
    el.classList.toggle('center', o === 0);
    el.style.pointerEvents = a > FLOW_SIDE ? 'none' : '';
    el.tabIndex = o === 0 && S.showFlow ? 0 : -1; // one tab stop; arrows move between covers
    const badge = el.querySelector('.badge');
    if (el._current && st.browse !== 0) { if (!badge) $('.card-art', el).insertAdjacentHTML('afterbegin', '<span class="badge">Now playing</span>'); }
    else if (badge) badge.remove();
  }));
}

// Scrolling the cover flow: whichever card you stay on for 2 seconds starts playing.
const DWELL_MS = 2000;
let dwellTimer;
function focusCard(offset) {
  st.browse = offset; layoutFlow();
  clearTimeout(dwellTimer);
  $$('.card.arming').forEach((c) => c.classList.remove('arming'));
  if (st.browse === 0) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const el = $$('.card', $('#flow')).find((c) => c.dataset.key !== 'dead' && c._offset === st.browse);
    if (el) { el.classList.remove('arming'); void el.offsetWidth; el.classList.add('arming'); }
  }));
  dwellTimer = setTimeout(() => {
    const items = st.flow || [], idx = (st.flowCur ?? -1) + st.browse;
    $$('.card.arming').forEach((c) => c.classList.remove('arming'));
    if (items[idx] && st.browse !== 0) playFlowItem(items, idx);
  }, DWELL_MS);
}
function browseBy(d) { wakeFlow(); focusCard(st.browse + d); }

// ---------------------------------------------------------------- showcase mode
// A 30-second tour for screen recordings, on whatever song is playing: the cover flow, then
// every lyric style beside the cover for a few seconds each, then back to how it was.
// Ctrl+Shift+D or Settings → Lyrics → Showcase mode; Esc (or the same keys) stops it.
const Showcase = (() => {
  const STYLES = [['word', 'Word'], ['lines', 'Lines'], ['highlight', 'Highlight'], ['pop', 'Pop'], ['page', 'Page'], ['boxed', 'Boxed'], ['messages', 'Messages']];
  const STEP = 3.4, LEAD = 0.8;
  let timers = [], saved = null, tag = null;
  const at = (sec, fn) => timers.push(setTimeout(() => { if (saved) fn(); }, sec * 1000));
  const pickStyle = (k) => $(`[data-seg="lyricStyle"] button[data-v="${k}"]`)?.click(); // same path as clicking it in Settings
  function label(txt) {
    if (!tag) return;
    tag.classList.remove('show');
    setTimeout(() => { if (!tag) return; tag.textContent = txt; tag.classList.toggle('show', !!txt); }, 180);
  }
  function stop() {
    timers.forEach(clearTimeout); timers = [];
    tag?.remove(); tag = null;
    document.body.classList.remove('showcase');
    if (!saved) return;
    const back = saved; saved = null;
    if (S.lyricStyle !== back.lyricStyle) pickStyle(back.lyricStyle);
    if (S.ambientLyrics !== back.ambientLyrics || S.showFlow !== back.showFlow) { S.ambientLyrics = back.ambientLyrics; S.showFlow = back.showFlow; applySettings(); saveSettings(); }
    scheduleFocus();
  }
  function start() {
    if (saved) return stop();
    if (!st.playback?.item || !st.playback.is_playing) { toast('Play a song first, then start the showcase.'); return; }
    toggleSettings(false); closePops(); if (lyricState.open) toggleLyrics(false);
    saved = { lyricStyle: S.lyricStyle || 'word', ambientLyrics: S.ambientLyrics, showFlow: S.showFlow };
    if (!S.ambientLyrics || !S.showFlow) { S.ambientLyrics = true; S.showFlow = true; applySettings(); }
    document.body.classList.add('showcase');
    tag = document.createElement('div'); tag.className = 'showcase-tag'; document.body.appendChild(tag);
    // 1. the cover flow: glide a few covers along and back to the song that's playing
    at(LEAD, () => { label('Halo Music'); focusCard(0); });
    [[0.5, 1], [0.85, 1], [1.2, 1], [1.9, -1], [2.25, -1], [2.6, -1]].forEach(([t, d]) => at(LEAD + t, () => browseBy(d)));
    // 2. every lyric style beside the cover
    STYLES.forEach(([k, name], n) => at(LEAD + STEP * (n + 1), () => {
      if (st.browse !== 0) focusCard(0);
      pickStyle(k); label(`Lyric style · ${name}`);
      enterFocus();
    }));
    at(LEAD + STEP * 8, () => label('Halo Music'));
    at(LEAD + STEP * 8 + 2.5, stop);
  }
  return { start, stop, get on() { return !!saved; } };
})();

// ---------------------------------------------------------------- now-playing layout
// While a song plays, 3 seconds after you stop scrolling the cover flow tidies up: only the
// playing cover stays, moved to the left, and the lyrics (or the chosen lyric style) take the
// right side. Scrolling (or the arrow keys) brings the whole cover flow back.
const FOCUS_DELAY = 3000;
let focusTimer;
function wakeFlow() {
  document.body.classList.remove('np-focus');
  scheduleFocus();
}
function scheduleFocus() {
  clearTimeout(focusTimer);
  focusTimer = setTimeout(enterFocus, FOCUS_DELAY);
}
function enterFocus() {
  const playing = !!st.playback?.is_playing && !!st.playback?.item;
  if (!playing || !S.showFlow || st.browse !== 0 || lyricState.open) { document.body.classList.remove('np-focus'); return; }
  nowPlayingLayout();
  document.body.classList.add('np-focus');
  requestAnimationFrame(() => requestAnimationFrame(fitScene));
  setTimeout(fitScene, 900); // again once the panel has finished sliding in
}
// Where the playing cover goes, and where the right-side lyrics area starts.
function nowPlayingLayout() {
  const wrap = $('#flowWrap'); if (!wrap) return;
  const r = wrap.getBoundingClientRect(), size = coverPx();
  const list = $('#leftList'), lr = list && getComputedStyle(list).display !== 'none' && !document.body.classList.contains('no-list') ? list.getBoundingClientRect().right : 0;
  const center = Math.max(lr + size / 2 + 36, r.width * 0.3);
  const root = document.body.style;
  root.setProperty('--np-shift', `${Math.round(center - r.width / 2)}px`);
  root.setProperty('--np-left', `${Math.round(r.left + center + size / 2 + 40)}px`);
  root.setProperty('--np-top', `${Math.round(r.top)}px`);
  const pl = $('#player')?.getBoundingClientRect();
  root.setProperty('--np-bottom', `${Math.round(pl ? innerHeight - pl.top + 14 : 120)}px`);
  fitScene();
}
// Scale the lyric scene to fill the right side.
function fitScene() {
  const el = $('#ambientLyric'), fit = el?.querySelector('.sc-fit'); if (!fit) return;
  if (KX_SCENES.includes(el.dataset.scene)) return; // Boxed and Highlight fill the whole window instead
  if (!document.body.classList.contains('np-focus')) { fit.style.transform = ''; return; }
  const box = el.getBoundingClientRect(), w = fit.offsetWidth, h = fit.offsetHeight;
  if (!w || !h) return;
  const k = Math.min((box.width * 0.86) / w, (box.height * 0.86) / h, 2.4);
  fit.style.transform = `scale(${k.toFixed(3)})`;
}

function onCardClick(it, offset) {
  if (offset !== st.browse) return focusCard(offset);   // bring it to the middle (plays after 2s)
  clearTimeout(dwellTimer);
  if (it.kind === 'current') return togglePlay();
  playFlowItem(st.flow || [], (st.flowCur ?? -1) + offset);
}

// Play a cover-flow card. Prefer jumping inside the current playlist/album so the rest of it
// keeps playing; otherwise play the cards from this one onward, in cover-flow order.
async function playFlowItem(items, idx) {
  const it = items[idx]; if (!it) return;
  const rest = items.slice(idx, idx + 100).filter((x) => x.t.uri && !x.t.uri.startsWith('spotify:local'));
  showNow(it.t, rest.slice(1).map((x) => x.t));
  await playTrackSmart(it.t.uri, rest.map((x) => x.t.uri));
}
async function playTrackSmart(uri, fallbackUris) {
  const ctx = st.playback?.context?.uri;
  if (ctx && /:(playlist|album|collection)/.test(ctx)) {
    try { await cmd('/me/player/play', { method: 'PUT', body: { context_uri: ctx, offset: { uri } } }, { quiet403: true }); refreshSoon(600); return; }
    catch (e) { if (e.handled) { refreshSoon(600); return; } } // otherwise: song isn't in that playlist, fall through
  }
  try { await cmd('/me/player/play', { method: 'PUT', body: { uris: fallbackUris?.length ? fallbackUris : [uri] } }); } catch {}
  refreshSoon(600);
}

// ---------------------------------------------------------------- built-in player
// Spotify's Web Playback SDK turns Halo itself into a Spotify Connect device called "Halo Music",
// so music plays without the Spotify app. Needs Premium, the 'streaming' permission and Widevine.
const builtin = { player: null, deviceId: null, ready: false, active: false, status: 'off', error: '' };
function setBuiltinStatus(status, error = '') {
  builtin.status = status; builtin.error = error;
  const el = $('#builtinStatus'); if (!el) return;
  el.textContent = S.builtinUnsupported ? 'Spotify refused to stream inside Halo. Turn this off to play through the Spotify app instead.'
    : !S.builtinPlayer ? 'Off: uses the Spotify app'
    : status === 'ready' ? (builtin.active ? 'Playing here' : 'Ready, no Spotify app needed')
    : status === 'starting' ? 'Starting…'
    : status === 'needs-login' ? 'Needs reconnect (see banner)'
    : status === 'failed' ? `Unavailable (${error}). Using the Spotify app instead.`
    : 'No Spotify app needed';
}
async function startBuiltin() {
  if (S.builtinUnsupported) return setBuiltinStatus('failed', 'Spotify won\u2019t play inside Halo on this PC');
  if (!S.builtinPlayer || builtin.player || builtin.status === 'starting') return;
  const info = await window.halo.authInfo();
  if (!/\bstreaming\b/.test(info.scope || '')) {
    setBuiltinStatus('needs-login');
    return showBanner('Reconnect Spotify once so Halo can play music by itself, without the Spotify app.', async () => {
      try { await window.halo.login(info.clientId); location.reload(); } catch (e) { toast(e.message); }
    });
  }
  if (info.drm === 'unsupported' || info.drm === 'unavailable') return setBuiltinStatus('failed', info.drm === 'unsupported' ? 'this build can\u2019t play protected audio' : 'audio module didn\u2019t load');
  setBuiltinStatus('starting');
  window.onSpotifyWebPlaybackSDKReady = initBuiltin;
  if (window.Spotify?.Player) return initBuiltin();
  const sc = document.createElement('script'); sc.src = 'https://sdk.scdn.co/spotify-player.js';
  sc.onerror = () => setBuiltinStatus('failed', 'couldn\u2019t reach Spotify');
  document.head.appendChild(sc);
}
function initBuiltin() {
  const player = new window.Spotify.Player({
    name: 'Halo Music',
    getOAuthToken: (cb) => window.halo.token().then(cb),
    volume: (S.deviceVolumes?.builtin ?? 70) / 100
  });
  builtin.player = player;
  const fail = (why) => { builtin.ready = false; setBuiltinStatus('failed', why); };
  player.addListener('ready', ({ device_id }) => { builtin.deviceId = device_id; builtin.ready = true; setBuiltinStatus('ready'); });
  player.addListener('not_ready', () => { builtin.ready = false; builtin.active = false; setBuiltinStatus('starting'); });
  player.addListener('initialization_error', ({ message }) => fail(message || 'couldn\u2019t start'));
  player.addListener('authentication_error', () => { fail('login expired'); });
  player.addListener('account_error', () => fail('needs Spotify Premium'));
  player.addListener('playback_error', ({ message }) => onBuiltinPlaybackError(message));
  player.addListener('player_state_changed', onBuiltinState);
  player.connect().then((ok) => { if (!ok) fail('couldn\u2019t connect'); });
  // Browsers only allow audio after a click; unlock it on the first one.
  document.addEventListener('pointerdown', () => player.activateElement?.(), { once: true });
}
// Spotify can refuse to play inside apps without a paid security signature. The SDK then reports
// "Playback error" and skips song after song. If that happens before anything has ever played here,
// stop the built-in player for good on this PC and play the same thing through the Spotify app.
// A single error after real playback is treated as one bad song (Spotify skips it). A second error
// within 90s, or any error before a song has really played, means Spotify won't stream here at all:
// stop right away (otherwise it keeps skipping song after song) and use the Spotify app instead.
async function onBuiltinPlaybackError(message) {
  const now = Date.now();
  builtin.lastErrorAt = now;
  builtin.errors = [...(builtin.errors || []).filter((t) => now - t < 90000), now];
  if (builtin.givingUp) return;
  if (builtin.everPlayed && builtin.errors.length < 2) return toast(`Couldn\u2019t play this song (${message || 'playback error'}). Skipping it.`);
  disableBuiltin('Spotify won\u2019t stream inside Halo on this PC');
  // Carry on only if another Spotify device is already open (your phone, or the app if you opened
  // it yourself). Halo doesn't start the Spotify app on its own while Play in Halo is switched on.
  const req = st.lastPlayRequest && Date.now() - st.lastPlayRequest.at < 120000 ? st.lastPlayRequest.body : null;
  const body = req || (st.playback?.item?.uri ? { uris: [st.playback.item.uri] } : null);
  try {
    const id = await ensureDevice({ launch: false });
    if (body) await api('/me/player/play', { method: 'PUT', body, query: { device_id: id } });
  } catch (e) { if (!e.handled) toast(friendly(e)); }
  refreshSoon();
}

function disableBuiltin(why) {
  if (builtin.givingUp) return;
  builtin.givingUp = true;
  const player = builtin.player;
  player?.pause().catch(() => {});
  try { player?.disconnect(); } catch {}
  if (builtin.deviceId) deadDevices.set(builtin.deviceId, Date.now());
  builtin.player = null; builtin.ready = false; builtin.active = false;
  S.builtinUnsupported = true; S.builtinUnsupportedRev = SIGN_REV; saveSettings(); applySettings();
  setBuiltinStatus('failed', why);
  toast(PLAY_IN_HALO_BLOCKED, 9000);
}

// While Halo itself is playing, check the exact position every second, so lyrics and the
// music video stay on the beat even when the audio buffers for a moment.
setInterval(async () => {
  if (!builtin.player || !builtin.active || !st.playback?.is_playing || document.hidden) return;
  if (st.playback.device?.id !== builtin.deviceId) return;
  const bs = await builtin.player.getCurrentState().catch(() => null);
  if (!bs || bs.paused || !st.playback?.item) return;
  const id = bs.track_window?.current_track?.id, cur = st.playback.item.id;
  if (id && cur && id !== cur) return;
  if (Math.abs(bs.position - progressNow()) > 120) { st.playback.progress_ms = bs.position; st.fetchedAt = Date.now(); }
}, 1000);

// The SDK reports changes instantly, so the screen updates without waiting for the next poll.
function onBuiltinState(state) {
  if (builtin.givingUp) return;
  if (!state) { builtin.active = false; setBuiltinStatus(builtin.ready ? 'ready' : builtin.status); return refreshSoon(); }
  builtin.active = true; setBuiltinStatus('ready');
  // Only count it as working after 8s of real playback with no error in between.
  if (!state.paused && state.position > 8000 && Date.now() - (builtin.lastErrorAt || 0) > 15000) builtin.everPlayed = true;
  const tw = state.track_window || {}, t = tw.current_track;
  const norm = (x) => x && { ...x, type: x.type || 'track', id: x.id || x.uri?.split(':').pop() };
  const item = norm(t);
  if (!item) return;
  st.playback = {
    ...(st.playback || {}), item, idle: false, optimistic: false,
    is_playing: !state.paused, progress_ms: state.position,
    shuffle_state: state.shuffle, repeat_state: ['off', 'context', 'track'][state.repeat_mode] || 'off',
    context: state.context?.uri ? { uri: state.context.uri } : st.playback?.context || null,
    device: { ...(st.playback?.device || {}), id: builtin.deviceId, name: 'Halo Music', type: 'Computer', is_active: true }
  };
  st.fetchedAt = Date.now(); st.lastItem = item; st.optimisticUntil = 0;
  const changed = (item.id || item.uri) !== st.trackId;
  if (changed && tw.next_tracks?.length) { // instant queue until the full one loads
    const next = tw.next_tracks.map(norm);
    const known = st.queue.findIndex((q) => q.uri === item.uri);
    st.queue = known >= 0 ? st.queue.slice(known + 1) : next;
  }
  onPlayback();
  if (changed) refreshLists();
}

let bannerAction = null;
function showBanner(text, action) {
  if (S.bannerDismissed === text) return;
  $('#bannerText').textContent = text; bannerAction = action; $('#banner').classList.remove('hidden');
  $('#bannerBtn').onclick = () => bannerAction?.();
  $('#bannerX').onclick = () => { $('#banner').classList.add('hidden'); S.bannerDismissed = text; saveSettings(); };
}

// ---------------------------------------------------------------- keep playing when a song ends
// Spotify continues on its own inside a playlist or album. When a song was started on its own
// (or a list ran out), it just stops. Detect that and keep the music going.
const endWatch = { id: null, nearEnd: false, handled: null };
function watchForSongEnd(p, item) {
  if (!item?.duration_ms) return;
  const id = item.id || item.uri;
  if (endWatch.id !== id) { endWatch.id = id; endWatch.nearEnd = false; }
  const pos = progressNow();
  if (p.is_playing && pos >= item.duration_ms - 3000) endWatch.nearEnd = true;
  if (p.is_playing && pos < item.duration_ms - 5000) endWatch.nearEnd = false;
  const at = p.progress_ms || 0;
  // "Idle" (no device at all) usually means the Spotify app was closed, not that the song ended,
  // so it only counts for Halo's own player.
  const stoppedAtEnd = !p.is_playing && endWatch.nearEnd && (at === 0 || at >= item.duration_ms - 1500 || (p.idle && st.lastWasBuiltin));
  const pausedByYou = Date.now() - (st.userPausedAt || 0) < 5000;
  if (stoppedAtEnd && !pausedByYou && endWatch.handled !== id && p.repeat_state !== 'track') {
    endWatch.handled = id; endWatch.nearEnd = false;
    autoNext(item);
  }
}
async function autoNext(item) {
  if (st.queue.length) {
    const q = st.queue.filter((t) => t.uri && !t.uri.startsWith('spotify:local'));
    showNow(q[0], q.slice(1));
    return playUris(q.map((t) => t.uri));
  }
  const artist = item.artists?.[0];
  const artistUri = artist?.uri || (artist?.id && `spotify:artist:${artist.id}`);
  if (artistUri) { toast(`Up next: more from ${artist.name}`); return playContext(artistUri); }
  if (item.album?.uri) return playContext(item.album.uri);
}

// ---------------------------------------------------------------- left list
let llTab = 'recent';
function trackRow(t, { current = false, onClick, delay = 0 } = {}) {
  const el = document.createElement('div');
  el.className = `ll-item${current ? ' current' : ''}`;
  el.style.animationDelay = `${delay}ms`;
  const art = img(t.album?.images || t.images, 64);
  el.innerHTML = `${art ? `<img src="${esc(art)}" alt="">` : '<div class="ll-ph"></div>'}
    <div class="ll-txt"><div class="ll-t">${esc(t.name)}</div><div class="ll-a">${esc(t.type === 'playlist' ? playlistSub(t) : artists(t))}</div></div>
    ${current ? '<div class="eq"><i></i><i></i><i></i></div>' : ''}`;
  activatable(el, onClick, `${t.name}, ${t.type === 'playlist' ? playlistSub(t) : artists(t)}${current ? ' (playing)' : ''}`);
  return el;
}

async function renderList() {
  const box = $('#llItems'); const frag = document.createDocumentFragment();
  $$('.ll-tab').forEach((b) => { b.classList.toggle('active', b.dataset.tab === llTab); b.setAttribute('aria-selected', String(b.dataset.tab === llTab)); });
  const cur = st.playback?.item || st.lastItem;
  if (llTab === 'recent') {
    frag.append(headEl('Recently played'));
    // Include the song on screen at the top, then your history (each song once).
    const list = [cur, ...st.recent].filter((t, i, a) => t && a.findIndex((x) => x?.uri === t.uri) === i);
    list.forEach((t, i) => frag.append(trackRow(t, { current: !!cur && t.uri === cur.uri && !!st.playback?.is_playing, delay: i * 18,
      onClick: () => { if (cur && t.uri === cur.uri) return togglePlay(); const rest = list.slice(i); showNow(t, []); playUris(rest.map((x) => x.uri)); } })));
    if (!list.length) frag.append(headEl('Nothing played yet'));
  } else {
    frag.append(headEl('Your playlists'));
    const pls = await loadPlaylists();
    pls.forEach((p, i) => frag.append(trackRow(p, { delay: i * 15, onClick: () => { if (p.liked) return playLiked(); toast(`Playing ${p.name}`); playContext(p.uri); } })));
    if (!pls.length) frag.append(headEl('No playlists found'));
  }
  box.replaceChildren(frag);
}
function playlistSub(p) {
  const n = p.items?.total ?? p.tracks?.total;
  return [n != null ? `${n} song${n === 1 ? '' : 's'}` : 'Playlist', p.owner?.display_name].filter(Boolean).join(' · ');
}
const headEl = (t) => Object.assign(document.createElement('div'), { className: 'll-head', textContent: t });

function renderAll() { renderFlow(); if (S.showList) renderList(); }

// ---------------------------------------------------------------- playback controls
async function togglePlay() {
  const p = st.playback;
  if (!p?.item) {
    // Nothing loaded at all: wake the last-used device and start its song from the top
    // (not from wherever it was left last time).
    try { await ensureDevice({ play: true }); st.playedHere = true; await cmd('/me/player/seek', { method: 'PUT', query: { position_ms: 0 } }).catch(() => {}); toast('Starting Spotify'); } catch (e) { if (!e.handled) toast(friendly(e)); }
    return refreshSoon(800);
  }
  const playing = p.is_playing;
  // The song still loaded from last time starts from 0:00, not where it was left off.
  // (Pausing and playing again while you listen still carries on where you paused.)
  const fresh = !playing && !st.playedHere;
  if (fresh) { st.playedHere = true; p.progress_ms = 0; st.fetchedAt = Date.now(); }
  if (playing) st.userPausedAt = Date.now(); // so a pause near the end isn't mistaken for the song finishing
  p.progress_ms = progressNow(); st.fetchedAt = Date.now(); p.is_playing = !playing; onPlayback();
  if (builtinActive()) { if (fresh) await builtin.player.seek(0).catch(() => {}); await builtin.player.togglePlay(); return; }
  try {
    if (playing) await cmd('/me/player/pause', { method: 'PUT' });
    else {
      if (fresh) await cmd('/me/player/seek', { method: 'PUT', query: { position_ms: 0 } }).catch(() => {});
      try { await cmd('/me/player/play', { method: 'PUT' }, { quiet403: true }); }
      catch (e) {
        if (e.handled || !p.item?.uri) throw e;
        // Spotify lost the session: start the same song again at the same spot.
        await cmd('/me/player/play', { method: 'PUT', body: { uris: [p.item.uri], position_ms: Math.round(p.progress_ms || 0) } });
      }
    }
  } catch { p.is_playing = playing; onPlayback(); }
  refreshSoon(700);
}

const builtinActive = () => builtin.ready && builtin.active && st.playback?.device?.id === builtin.deviceId;
async function nextTrack() {
  if (st.queue[0]) showNow(st.queue[0]);
  if (builtinActive()) { await builtin.player.nextTrack(); return refreshSoon(); }
  try { await cmd('/me/player/next', { method: 'POST' }, { quiet403: true }); }
  catch (e) {
    if (e.handled) return refreshSoon(500);
    // Spotify won't skip here (e.g. a single song played from search): play the queue ourselves.
    if (st.queue.length) { toast(`Playing ${st.queue[0].name}`); await playUris(st.queue.map((t) => t.uri)); return; }
    toast('Nothing up next. Search or pick a playlist to keep listening.');
  }
  refreshSoon(500);
}
async function prevTrack() {
  if (builtinActive()) { await builtin.player.previousTrack(); return refreshSoon(); } // SDK applies the same 'restart first' rule
  if (progressNow() > 4000) { // same as Spotify: first press restarts the song
    try { await cmd('/me/player/seek', { method: 'PUT', query: { position_ms: 0 } }); st.playback.progress_ms = 0; st.fetchedAt = Date.now(); } catch {}
    return refreshSoon(500);
  }
  try { await cmd('/me/player/previous', { method: 'POST' }, { quiet403: true }); }
  catch (e) {
    if (e.handled) return refreshSoon(500);
    // No previous song in Spotify's session: play the last song from your history instead.
    const last = st.recent[0];
    if (last) { showNow(last); await playUris([last.uri]); return; }
    try { await cmd('/me/player/seek', { method: 'PUT', query: { position_ms: 0 } }); } catch {}
  }
  refreshSoon(500);
}

// Seek the current song (Spotify Connect device or the built-in player) and update the screen at once.
function seekTo(ms) {
  const dur = st.playback?.item?.duration_ms; if (!dur) return;
  const pos = Math.round(clamp(ms, 0, dur));
  st.playback.progress_ms = pos; st.fetchedAt = Date.now(); lyricState.lineIdx = -2; lyricState.wordKey = '';
  drawProgress(pos);
  (builtinActive() ? builtin.player.seek(pos) : cmd('/me/player/seek', { method: 'PUT', query: { position_ms: pos } })).catch(() => {}).finally(() => refreshSoon(500));
}

async function playUris(uris) { try { await cmd('/me/player/play', { method: 'PUT', body: { uris } }); } catch {} refreshSoon(600); }
async function playContext(context_uri, offsetUri) {
  const body = { context_uri }; if (offsetUri) body.offset = { uri: offsetUri };
  try { await cmd('/me/player/play', { method: 'PUT', body }); } catch {} refreshSoon(600);
}
async function addToQueue(uri, name) {
  try { await cmd('/me/player/queue', { method: 'POST', query: { uri } }); toast(`Added “${name}” to queue`); await loadQueue(); renderAll(); } catch {}
}

function bindPlayer() {
  $('#btnPlay').onclick = togglePlay;
  $('#btnNext').onclick = nextTrack;
  $('#btnPrev').onclick = prevTrack;
  $('#stShowcase').onclick = () => Showcase.start();
  $('#btnBack10').onclick = () => seekTo(progressNow() - 10000);
  $('#btnFwd10').onclick = () => seekTo(progressNow() + 10000);
  $('#btnShuffle').onclick = async () => { const v = !st.playback?.shuffle_state; try { await cmd('/me/player/shuffle', { method: 'PUT', query: { state: v } }); if (st.playback) st.playback.shuffle_state = v; onPlayback(); } catch {} refreshSoon(800); };
  $('#btnRepeat').onclick = async () => {
    const order = ['off', 'context', 'track']; const next = order[(order.indexOf(st.playback?.repeat_state || 'off') + 1) % 3];
    try { await cmd('/me/player/repeat', { method: 'PUT', query: { state: next } }); if (st.playback) st.playback.repeat_state = next; onPlayback(); } catch {}
  };
  $('#btnLike').onclick = async () => {
    const it = st.playback?.item; if (!it?.id || it.type !== 'track') return;
    const v = !st.liked; st.liked = v; drawLike(); $('#btnLike').classList.add('pop'); setTimeout(() => $('#btnLike').classList.remove('pop'), 500);
    try {
      try { await api('/me/tracks', { method: v ? 'PUT' : 'DELETE', query: { ids: it.id } }); }
      catch (e) { if (![403, 404, 410].includes(e.status)) throw e; await api('/me/library', { method: v ? 'PUT' : 'DELETE', query: { uris: it.uri } }); }
      toast(v ? 'Saved to Liked Songs' : 'Removed from Liked Songs');
    }
    catch (e) { st.liked = !v; drawLike(); toast(e.message); }
  };
  $('#btnMute').onclick = () => {
    if (st.volume > 0) { st.lastVolume = st.volume; setVolume(0); } else setVolume(st.lastVolume || 50);
  };
  $('#btnDevices').onclick = (e) => { e.stopPropagation(); $('#deviceMenu').classList.contains('hidden') ? openDeviceMenu() : closePops(); };
  $('#btnEmptySearch').onclick = openSearch;

  // Seek slider
  dragSlider($('#seek'), (f, done) => {
    const dur = st.playback?.item?.duration_ms || 0; st.seeking = !done;
    if (!dur) { st.seeking = false; return; }
    drawProgress(f * dur);
    if (done) seekTo(f * dur);
  }, (dir, big) => seekTo(progressNow() + dir * (big ? 30000 : 5000)));
  // Volume slider
  dragSlider($('#vol'), (f, done) => { st.volDragging = !done; st.volume = Math.round(f * 100); drawVolume(); if (done) setVolume(st.volume); else volDebounced(); },
    (dir, big) => { st.volume = clamp(st.volume + dir * (big ? 20 : 5), 0, 100); drawVolume(); volDebounced(); });
}
let volT; const volDebounced = () => { clearTimeout(volT); volT = setTimeout(() => setVolume(st.volume, true), 160); };
async function setVolume(v, quiet) {
  st.volume = clamp(Math.round(v), 0, 100); drawVolume(); st.volSetAt = Date.now();
  const devId = builtinActive() ? 'builtin' : st.playback?.device?.id;
  if (devId) { S.deviceVolumes = { ...(S.deviceVolumes || {}), [devId]: st.volume }; clearTimeout(setVolume.t); setVolume.t = setTimeout(saveSettings, 800); }
  if (builtinActive()) { builtin.player.setVolume(st.volume / 100); return; }
  try { await cmd('/me/player/volume', { method: 'PUT', query: { volume_percent: st.volume } }); }
  catch (e) { if (!quiet && e.status === 403) toast('This device does not allow volume control.'); }
}
// Pointer dragging plus keyboard (arrows, Page Up/Down, Home/End) for the seek and volume bars.
function dragSlider(el, cb, step) {
  el.addEventListener('keydown', (e) => {
    if (el.getAttribute('aria-disabled') === 'true') return;
    const dir = { ArrowRight: 1, ArrowUp: 1, PageUp: 1, ArrowLeft: -1, ArrowDown: -1, PageDown: -1 }[e.key];
    if (dir) { e.preventDefault(); e.stopPropagation(); step(dir, e.key.startsWith('Page') || e.shiftKey); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); e.stopPropagation(); cb(e.key === 'Home' ? 0 : 1, true); }
  });
  el.addEventListener('pointerdown', (e) => {
    if (el.getAttribute('aria-disabled') === 'true') return;
    el.setPointerCapture(e.pointerId); el.classList.add('drag');
    const f = (ev) => { const r = el.getBoundingClientRect(); return clamp((ev.clientX - r.left) / r.width, 0, 1); };
    cb(f(e), false);
    const mv = (ev) => cb(f(ev), false);
    const up = (ev) => { el.classList.remove('drag'); cb(f(ev), true); el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  });
}
function drawProgress(ms) {
  const dur = st.playback?.item?.duration_ms || 0; const f = dur ? ms / dur : 0;
  $('#seekFill').style.width = `${f * 100}%`; $('#seekKnob').style.left = `${f * 100}%`;
  const t = fmt(ms);
  if ($('#tCur').textContent !== t) {
    $('#tCur').textContent = t;
    const seek = $('#seek'); seek.setAttribute('aria-valuenow', String(Math.round(f * 100)));
    seek.setAttribute('aria-valuetext', `${t} of ${fmt(dur)}`); seek.setAttribute('aria-disabled', String(!dur));
  }
}
function drawVolume() {
  $('#volFill').style.width = `${st.volume}%`; $('#volKnob').style.left = `${st.volume}%`;
  const vol = $('#vol'); vol.setAttribute('aria-valuenow', String(st.volume)); vol.setAttribute('aria-valuetext', `${st.volume}%`);
  const m = $('#btnMute'); m.classList.toggle('muted', st.volume === 0);
  m.setAttribute('aria-label', st.volume === 0 ? 'Unmute' : 'Mute'); m.title = st.volume === 0 ? 'Unmute (M)' : 'Mute (M)';
}
function drawLike() {
  const b = $('#btnLike'), it = st.playback?.item, can = !!(it?.id && it.type === 'track');
  b.classList.toggle('liked', st.liked); b.disabled = !can; b.setAttribute('aria-pressed', String(!!st.liked));
  b.title = !can ? 'Nothing to save' : st.liked ? 'Remove from Liked Songs' : 'Save to Liked Songs';
}

// ---------------------------------------------------------------- devices
async function openDeviceMenu() {
  closePops(); const m = $('#deviceMenu'); m.classList.remove('hidden'); $('#btnDevices').setAttribute('aria-expanded', 'true');
  m.innerHTML = '<div class="menu-head">Play on</div><div class="menu-empty">Looking for devices…</div>';
  let devices = [];
  try { devices = (await api('/me/player/devices'))?.devices || []; } catch {}
  const icon = (t) => ({
    Computer: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2.5"/><path d="M8 20h8M12 16v4"/></svg>',
    Smartphone: '<svg viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="3"/><path d="M11 18h2"/></svg>',
    Speaker: '<svg viewBox="0 0 24 24"><rect x="5" y="2.5" width="14" height="19" rx="3"/><circle cx="12" cy="14" r="3.5"/><circle cx="12" cy="7" r="1"/></svg>'
  }[t] || '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/></svg>');
  m.innerHTML = '<div class="menu-head">Play on</div>' + (devices.length ? devices.map((d) => `
    <button class="menu-item ${d.is_active ? 'on' : ''}" role="menuitemradio" aria-checked="${d.is_active}" data-id="${esc(d.id)}">
      <span class="mi-ico">${icon(d.type)}</span>
      <span><div>${esc(d.name)}</div><div class="mi-sub">${esc(d.type)}${d.is_active ? ' · Playing' : ''}</div></span>
      ${d.is_active ? '<span class="check"><svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg></span>' : ''}
    </button>`).join('') : '<div class="menu-empty">No devices found. Open the Spotify app on this PC, your phone or a speaker, then reopen this menu.</div>');
  $$('.menu-item', m).forEach((b) => b.onclick = async () => {
    try {
      if (await transferTo(b.dataset.id, true)) { rememberDevice(b.dataset.id); toast('Switched device'); }
      else toast(`Spotify couldn’t reach “${b.querySelector('div')?.textContent || 'that device'}”. Open Spotify on it and try again.`);
    } catch (e) { toast(friendly(e)); }
    closePops(); refreshSoon(800);
  });
  if (m.contains(document.activeElement) || document.activeElement?.matches('#btnDevices, #stDevBtn')) $('.menu-item', m)?.focus({ preventScroll: true });
  renderSettingsDevices(devices);
}
function renderSettingsDevices(devices) {
  const box = $('#stDevices'); if (!box) return;
  const active = devices?.find((d) => d.is_active);
  box.innerHTML = `<button class="st-row btnrow" id="stDevBtn"><span class="st-ico"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2.5"/><path d="M8 20h8M12 16v4"/></svg></span>
    <span style="flex:1">Device<div class="mi-sub muted" style="font-size:12px;font-weight:400">${esc(active ? active.name : st.playback?.device?.name || 'None active')}</div></span>
    <svg viewBox="0 0 24 24" style="width:16px;height:16px;opacity:.5"><path d="m9 6 6 6-6 6"/></svg></button>`;
  $('#stDevBtn').onclick = (e) => { e.stopPropagation(); openDeviceMenu(); };
}

// ---------------------------------------------------------------- search
let searchT, searchSeq = 0;
function openSearch() {
  closePops(); $('#search').classList.remove('hidden'); $('#btnSearchTop').classList.add('on'); $('#btnSearch').classList.add('active');
  const i = $('#searchInput'); i.focus(); i.select();
}
function closePops() {
  $('#search').classList.add('hidden'); $('#deviceMenu').classList.add('hidden'); $('#btnSearchTop').classList.remove('on'); $('#btnSearch').classList.remove('active');
  $('#btnDevices').setAttribute('aria-expanded', 'false');
}
async function runSearch(q) {
  const seq = ++searchSeq; const box = $('#searchResults');
  if (!q.trim()) { searchSeq++; box.innerHTML = '<div class="search-hint muted">Search songs, artists, albums and playlists</div>'; return; }
  box.innerHTML = `<div class="sr-section"><div class="sr-title">Top Results</div><div class="sr-loading">${'<div class="sk"></div>'.repeat(6)}</div></div>`;
  let r;
  try { r = await api('/search', { query: { q, type: 'track,artist,album,playlist', limit: 10 } }); } catch (e) { if (seq === searchSeq) box.innerHTML = `<div class="search-hint muted">${esc(e.message)}</div>`; return; }
  if (seq !== searchSeq) return;
  const tracks = (r.tracks?.items || []).filter(Boolean);
  const arts = (r.artists?.items || []).filter(Boolean);
  const albums = (r.albums?.items || []).filter(Boolean);
  const pls = (r.playlists?.items || []).filter(Boolean);
  const playIco = '<svg viewBox="0 0 24 24" class="fill"><path d="M8 5.5v13l11-6.5z"/></svg>';
  const qIco = '<svg viewBox="0 0 24 24"><path d="M4 7h12M4 12h12M4 17h7M18 14v6M15 17h6"/></svg>';
  const card = (o, { round = false, sub = '', idx, kind }) => `
    <div class="sr-card ${round ? 'round' : ''}" data-kind="${kind}" data-i="${idx}">
      ${img(o.album?.images || o.images, 200) ? `<img src="${esc(img(o.album?.images || o.images, 200))}" alt="" loading="lazy">` : '<div class="ph"></div>'}
      <div class="play-fab">${playIco}</div>
      ${kind === 'track' ? `<button class="add-q" title="Add to queue" aria-label="Add ${esc(o.name)} to queue">${qIco}</button>` : ''}
      <div class="t">${esc(o.name)}</div><div class="a">${esc(sub)}</div>
    </div>`;
  const section = (title, html, delay) => html ? `<div class="sr-section" style="animation-delay:${delay}ms"><div class="sr-title">${title}</div><div class="sr-row">${html}</div></div>` : '';
  box.innerHTML =
    section('Top Results', tracks.map((t, i) => card(t, { sub: `Song · ${artists(t)}`, idx: i, kind: 'track' })).join(''), 0) +
    section('Artists', arts.map((a, i) => card(a, { round: true, sub: 'Artist', idx: i, kind: 'artist' })).join(''), 60) +
    section('Albums', albums.map((a, i) => card(a, { sub: `${(a.release_date || '').slice(0, 4)} · ${artists(a)}`, idx: i, kind: 'album' })).join(''), 120) +
    section('Playlists', pls.map((p, i) => card(p, { sub: p.owner?.display_name || 'Playlist', idx: i, kind: 'playlist' })).join(''), 180) ||
    '<div class="search-hint muted">No results</div>';
  const lists = { track: tracks, artist: arts, album: albums, playlist: pls };
  $$('.sr-card', box).forEach((c) => {
    const o = lists[c.dataset.kind][Number(c.dataset.i)];
    const kind = c.dataset.kind;
    activatable(c, (e) => {
      if (e.target.closest?.('.add-q')) { e.stopPropagation(); return addToQueue(o.uri, o.name); }
      if (kind === 'artist') return openArtist(o, q);
      if (kind === 'track') { showNow(o, []); o.album?.uri ? playContext(o.album.uri, o.uri) : playUris([o.uri]); }
      else playContext(o.uri);
      toast(`Playing ${o.name}`);
    }, kind === 'artist' ? `Open artist ${o.name}` : `Play ${kind} ${o.name}`);
  });
}

// ---------------------------------------------------------------- lyrics
const lyricState = { lines: [], plain: null, lineIdx: -2, wordKey: '', open: false, forId: null };
async function loadLyrics(item) {
  lyricState.lines = []; lyricState.plain = null; lyricState.lineIdx = -2; lyricState.wordKey = ''; lyricState.forId = item?.id; lyricState.fxBuilt = null;
  $('#lyWord').innerHTML = ''; $('#lyFx').innerHTML = ''; renderLyricLines();
  if (!item || item.type !== 'track') return;
  const res = await window.halo.lyrics({ title: item.name, artist: item.artists?.[0]?.name || '', album: item.album?.name, duration: item.duration_ms }).catch(() => null);
  if (lyricState.forId !== item.id) return;
  if (res?.synced) {
    lyricState.lines = res.synced.split('\n').map((ln) => {
      const m = ln.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/); if (!m) return null;
      return parseWordTags((Number(m[1]) * 60 + Number(m[2])) * 1000, m[3]);
    }).filter(Boolean);
  } else if (res?.plain) lyricState.plain = res.plain.split('\n');
  renderLyricLines();
}
function renderLyricLines() {
  const box = $('#lyLines');
  const src = lyricState.lines.length ? lyricState.lines.map((l) => l.text) : (lyricState.plain || []);
  box.innerHTML = `<div class="ly-lines-inner">${src.map((t, i) => `<div class="ly-line" data-i="${i}">${esc(t) || '♪'}</div>`).join('')}</div>`;
  if (lyricState.lines.length) $$('.ly-line', box).forEach((el) => activatable(el, () => {
    const l = lyricState.lines[Number(el.dataset.i)]; if (l) seekTo(l.t);
  }));
  const none = !src.length;
  const plainOnly = !lyricState.lines.length && !!lyricState.plain;
  $('#lyNote').classList.toggle('hidden', !(plainOnly && S.lyricStyle !== 'lines'));
  $('#lyEmpty').classList.toggle('hidden', !none);
  syncLyricMode();
}
function tickLyrics(ms) {
  if (!lyricState.open || !lyricState.lines.length) return;
  const L = lyricState.lines;
  let i = -1; for (let k = 0; k < L.length; k++) { if (L[k].t <= ms) i = k; else break; }
  // Lines mode
  if (i !== lyricState.lineIdx) {
    lyricState.lineIdx = i;
    const inner = $('.ly-lines-inner');
    if (inner) {
      $$('.ly-line', inner).forEach((el, k) => { el.classList.toggle('on', k === i); el.classList.toggle('near', Math.abs(k - i) === 1); });
      const on = inner.children[Math.max(i, 0)];
      if (on) inner.style.transform = `translateY(${-(on.offsetTop + on.offsetHeight / 2)}px)`;
    }
  }
  if (document.body.classList.contains('ly-fx')) return tickFx(i, ms);
  // Word mode: spread the words of the current line across its duration
  if (document.body.classList.contains('ly-lines-mode')) return;
  const line = L[i]; const stage = $('#lyWord');
  if (!line || !line.text) {
    if (lyricState.wordKey !== `gap${i}`) { lyricState.wordKey = `gap${i}`; outAll(stage); showPrevWords(stage, i, [], -1); dotWord(stage); }
    return;
  }
  const words = line.text.split(/\s+/).filter(Boolean);
  const w = wordAt(L, i, ms);
  const key = `${i}:${w}`;
  if (key === lyricState.wordKey) return;
  lyricState.wordKey = key;
  outAll(stage);
  const el = document.createElement('div'); el.className = 'ly-w main'; el.textContent = words[w]; el.dataset.t = words[w];
  el.style.translate = `${(((i * 7 + w * 13) % 9) - 4) * 0.9}vw 0`; // drift a little left/right like the reference
  stage.appendChild(el);
  showPrevWords(stage, i, words, w);
}
// The last three words float above the big one, smaller and fainter the older they are.
function showPrevWords(stage, i, words, w) {
  let box = $('.ly-prevs', stage);
  if (!box) { box = document.createElement('div'); box.className = 'ly-prevs'; stage.appendChild(box); }
  const want = new Map();
  for (let d = 1; d <= 3 && w - d >= 0; d++) want.set(`${i}:${w - d}`, d);
  $$('.ly-pw', box).forEach((el) => { if (!want.has(el.dataset.k)) { el.classList.add('gone'); setTimeout(() => el.remove(), 500); el.dataset.k = 'x'; } });
  want.forEach((d, k) => {
    let el = box.querySelector(`[data-k="${k}"]`);
    if (!el) { el = document.createElement('span'); el.className = 'ly-pw'; el.dataset.k = k; el.textContent = words[Number(k.split(':')[1])]; box.appendChild(el); }
    const side = (Number(k.split(':')[1]) % 2 ? 1 : -1);
    el.style.transform = `translate(${side * (2 + d * 3)}vw, ${-d * 2.6}vw) scale(${1 - d * 0.18})`;
    el.style.opacity = String(1 - d * 0.26);
  });
}
function outAll(stage) { $$('.ly-w.main', stage).forEach((o) => { o.classList.remove('main'); o.classList.add('out'); setTimeout(() => o.remove(), 700); }); }
function dotWord(stage) { const el = document.createElement('div'); el.className = 'ly-w main'; el.textContent = '• • •'; el.dataset.t = ''; el.style.opacity = '.4'; stage.appendChild(el); }
function toggleLyrics(force) {
  const open = force ?? !lyricState.open; lyricState.open = open;
  $('#lyrics').classList.toggle('hidden', !open);
  $('#btnLyrics').classList.toggle('active', open); $('#btnLyricsTop').classList.toggle('on', open);
  $('#btnLyrics').setAttribute('aria-pressed', String(open)); $('#btnLyricsTop').setAttribute('aria-pressed', String(open));
  if (open) { toggleLyrics.from = document.activeElement; requestAnimationFrame(() => $('#lyClose').focus({ preventScroll: true })); }
  else if (toggleLyrics.from?.isConnected) toggleLyrics.from.focus({ preventScroll: true });
  lyricState.lineIdx = -2; lyricState.wordKey = '';
  if (open) { $('#lyWord').innerHTML = ''; $('#lyFx').innerHTML = ''; lyricState.fxBuilt = null; renderLyricLines(); }
}

// ---------------------------------------------------------------- extra lyric styles
// Highlight, Pop, Page, Boxed and Messages (picked in Settings → Lyrics → Style).
const FX_STYLES = ['highlight', 'pop', 'page', 'boxed', 'messages'];
// --- Word timing: how long each word of a line takes ---------------------------------------
// Some lyrics carry a time for every word ("<00:12.34>word"): those are used exactly. Otherwise
// each word gets time in proportion to its syllables, at the pace this song is actually sung
// (learned from its own line timings), so fast lines run fast and slow, held lines wait.
function parseWordTags(t, raw) {
  const tag = /<(\d+):(\d+(?:\.\d+)?)>/g;
  if (!tag.test(raw)) return { t, text: raw.trim() };
  const words = [], wt = []; let cur = null;
  for (const part of raw.split(/(<\d+:\d+(?:\.\d+)?>)/)) {
    const m = part.match(/^<(\d+):(\d+(?:\.\d+)?)>$/);
    if (m) { cur = (Number(m[1]) * 60 + Number(m[2])) * 1000; continue; }
    part.split(/\s+/).filter(Boolean).forEach((x, k) => { words.push(x); wt.push(k === 0 && cur != null ? cur : null); });
    cur = null;
  }
  return { t, text: words.join(' '), wt };
}
function syllables(word) {
  const w = word.toLowerCase().replace(/[^a-z\u00c0-\u024f\u0400-\u04ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af']/g, '');
  const cjk = (w.match(/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/g) || []).length;
  if (cjk) return cjk;
  if (!w) return 1;
  let n = (w.match(/[aeiouyàáâãäåèéêëìíîïòóôõöùúûüаеёиоуыэюя]+/g) || []).length;
  if (n > 1 && /[^aeiouy]e$/.test(w) && !/le$/.test(w)) n--; // silent e: "love", "time"
  return Math.max(1, n);
}
const wordWeight = (x) => syllables(x) + (/[,.;:!?…]$/.test(x) ? 0.7 : 0); // a little breath after punctuation
function songPace(L) {
  if (L._pace) return L._pace;
  const rates = [];
  for (let k = 0; k + 1 < L.length; k++) {
    const gap = L[k + 1].t - L[k].t, words = (L[k].text || '').split(/\s+/).filter(Boolean);
    if (words.length < 2 || gap < 700 || gap > 9000) continue;
    rates.push(words.reduce((a, x) => a + wordWeight(x), 0) / (gap / 1000));
  }
  rates.sort((a, b) => a - b);
  // lines that fill their gap show the real pace; the faster-than-median ones are those
  const pace = rates.length ? rates[Math.floor(rates.length * 0.7)] : 4;
  return (L._pace = clamp(pace, 2, 9)); // syllables a second
}
function wordStarts(L, i) {
  const line = L[i];
  if (line._ws) return line._ws;
  const words = line.text.split(/\s+/).filter(Boolean);
  const end = L[i + 1] ? L[i + 1].t : line.t + 5000;
  const gap = Math.max(200, end - line.t);
  const weights = words.map(wordWeight), total = weights.reduce((a, b) => a + b, 0) || 1;
  // how long the singing takes: this song's pace, but never past the next line
  const sung = Math.min(gap * 0.95, Math.max(total / songPace(L) * 1000, words.length * 120));
  let acc = 0;
  const ws = weights.map((x) => { const s0 = (acc / total) * sung; acc += x; return s0; });
  // exact word times from the lyrics win; fill gaps between them from the estimate
  if (line.wt) line.wt.forEach((t, k) => { if (t != null && k < ws.length) ws[k] = Math.max(0, t - line.t); });
  for (let k = 1; k < ws.length; k++) ws[k] = Math.max(ws[k], ws[k - 1]);
  return (line._ws = ws);
}
function wordAt(L, i, ms) {
  const ws = wordStarts(L, i), d = ms - L[i].t;
  let w = 0; while (w + 1 < ws.length && ws[w + 1] <= d) w++;
  return w;
}
function wordInLine(L, i, ms) {
  const line = L[i]; if (!line?.text) return { words: [], w: -1 };
  const words = line.text.split(/\s+/).filter(Boolean);
  const at = (t) => wordAt(L, i, t);
  // w: the word at the lyric clock (LYRIC_LEAD_MS ahead of the music; 0 = in sync).
  // hw: the word being sung right now, for highlighters; -1 until the line really starts.
  const real = ms - LYRIC_LEAD_MS;
  return { words, w: at(ms), hw: real < line.t ? -1 : at(real) };
}
function tickFx(i, ms) {
  const L = lyricState.lines, { words, w, hw } = wordInLine(L, i, ms);
  const style = S.lyricStyle, box = $('#lyFx');
  const built = `${style}|${lyricState.forId}`;
  if (lyricState.fxBuilt !== built || !box.firstElementChild) {
    lyricState.fxBuilt = built; lyricState.wordKey = ''; box.innerHTML = '';
    FX[style]?.build(box, L);
  }
  const key = `${style}:${i}:${w}:${hw}`;
  if (key === lyricState.wordKey) return;
  const lineChanged = !lyricState.wordKey.startsWith(`${style}:${i}:`);
  lyricState.wordKey = key;
  FX[style]?.update(box, { L, i, w, hw, words, lineChanged });
}
const later = (fn, ms) => setTimeout(fn, ms);
const splitWords = (t) => (t || '').split(/\s+/).filter(Boolean);
const FX = {
  // Highlight, after its reference clip: a growing row of words with a box on the one being sung,
  // a spinning ring, letters that close up, a popping disc; the next line waits underneath.
  highlight: {
    build(box) { Kinetic.mount(box, 'highlight'); },
    update(box, ctx) { Kinetic.update(box, { ...ctx, set: 'highlight' }); }
  },
  // Big chunky words in groups of three; each new word bounces in with a burst of sparkles.
  pop: {
    build(box) {
      box.innerHTML = `<div class="fx-pop-stage"><i class="pop-blob a"></i><i class="pop-blob b"></i><i class="pop-blob c"></i><div class="pop-chunks"></div></div>`;
    },
    update(box, { i, w, words }) {
      const host = $('.pop-chunks', box);
      if (w < 0) { $$('.pop-chunk', host).forEach(leave); if (!$('.pop-wait', host)) host.insertAdjacentHTML('beforeend', '<div class="pop-chunk pop-wait"><span class="on">• • •</span></div>'); return; }
      const cs = Math.floor(w / 3) * 3, key = `${i}:${cs}`;
      let chunk = host.querySelector(`.pop-chunk[data-k="${key}"]`);
      if (!chunk) {
        $$('.pop-chunk', host).forEach(leave);
        chunk = document.createElement('div'); chunk.className = 'pop-chunk'; chunk.dataset.k = key;
        chunk.style.setProperty('--tilt', `${((i + cs) % 3 - 1) * 4}deg`);
        const part = words.slice(cs, cs + 3), endOfLine = cs + 3 >= words.length;
        chunk.innerHTML = part.map((x, n) => `<span class="pw s${(n + i) % 3}" data-n="${cs + n}">${esc(x)}</span>`).join(' ') + (endOfLine && (i % 2) ? ' <span class="pw emoji" data-n="end">✨</span>' : '');
        host.appendChild(chunk);
      }
      $$('.pw', chunk).forEach((sp) => {
        const n = sp.dataset.n === 'end' ? words.length - 1 : Number(sp.dataset.n);
        if (n <= w && !sp.classList.contains('on')) { sp.classList.add('on'); burst(sp); }
      });
      function leave(el) { if (el.classList.contains('leave')) return; el.classList.add('leave'); later(() => el.remove(), 320); }
    }
  },
  // The whole song as a book page; a highlighter sweeps over each word, the sung text inks in.
  page: {
    build(box, L) {
      box.innerHTML = `<div class="fx-page-wrap"><div class="fx-page"><div class="page-text">${L.map((l, k) => splitWords(l.text).map((x, n) => `<span data-l="${k}" data-w="${n}">${esc(x)}</span>`).join(' ')).filter(Boolean).join(' <span class="pg-sep">·</span> ')}</div></div></div>`;
    },
    update(box, { i, hw: w }) {
      const page = $('.fx-page', box);
      $$('.cur-line, .mark', page).forEach((el) => el.classList.remove('cur-line', 'mark'));
      $$('[data-l]', page).forEach((el) => el.classList.toggle('read', Number(el.dataset.l) < i || (Number(el.dataset.l) === i && Number(el.dataset.w) < w)));
      $$(`[data-l="${i}"]`, page).forEach((el) => el.classList.add('cur-line'));
      const mark = page.querySelector(`[data-l="${i}"][data-w="${w}"]`);
      if (mark) { mark.classList.add('mark'); page.scrollTo({ top: Math.max(0, mark.offsetTop - page.clientHeight * 0.38), behavior: 'smooth' }); }
    }
  },
  // Kinetic type, like the reference edits: every line gets its own look (see Kinetic below).
  boxed: {
    build(box) { Kinetic.mount(box, 'boxed'); },
    update(box, ctx) { Kinetic.update(box, { ...ctx, set: 'boxed' }); }
  },
  // A phone flies in and sways; the lyrics arrive as chat bubbles two words at a time.
  messages: {
    build(box) {
      box.innerHTML = `<div class="fx-msg"><div class="fx-phone"><div class="ph-notch"></div><div class="ph-chat"></div>
        <div class="ph-input"><span></span><i></i></div></div></div>`;
    },
    update(box, { L, i, w, words }) {
      const chat = $('.ph-chat', box), phone = $('.fx-phone', box);
      // after a seek (going back, or jumping ahead) start a fresh conversation
      if (box._lastI != null && (i < box._lastI || i > box._lastI + 1)) chat.innerHTML = '';
      box._lastI = i;
      $$('.bubble[data-k]', chat).forEach((x) => { const [li, c] = x.dataset.k.split(':').map(Number); if (li === i && c > w) x.remove(); });
      const typing = $('.bubble.typing', chat);
      if (w < 0) { if (!typing) chat.insertAdjacentHTML('beforeend', '<div class="bubble typing them"><i></i><i></i><i></i></div>'); }
      else {
        typing?.remove();
        const cs = Math.floor(w / 2) * 2, key = `${i}:${cs}`;
        let b = chat.querySelector(`.bubble[data-k="${key}"]`);
        if (!b) {
          b = document.createElement('div'); b.className = `bubble ${i % 2 ? 'me' : 'them'} new`; b.dataset.k = key; chat.appendChild(b);
          phone.classList.remove('bump'); void phone.offsetWidth; phone.classList.add('bump');
          const all = $$('.bubble', chat); if (all.length > 14) all.slice(0, all.length - 14).forEach((x) => x.remove());
        }
        b.textContent = words.slice(cs, w + 1).join(' ').toUpperCase();
      }
      $('.ph-input span', box).textContent = (L[i + 1]?.text || '').toUpperCase();
    }
  }
};
// Little sparkle burst around a word (Pop style).
function burst(el) {
  const b = document.createElement('i'); b.className = 'burst';
  b.innerHTML = Array.from({ length: 8 }, (_, n) => `<i style="--a:${n * 45 + 20}deg"></i>`).join('');
  el.appendChild(b); later(() => b.remove(), 800);
}

let ambKey = null;
// The lyric beside the cover follows the chosen style (a compact version of it).
const AMB_SCENES = ['highlight', 'pop', 'page', 'boxed', 'messages'];
function tickAmbient(ms) {
  const L = lyricState.lines, el = $('#ambientLyric');
  let i = -1; for (let k = 0; k < L.length; k++) { if (L[k].t <= ms) i = k; else break; }
  const style = S.lyricStyle, scene = AMB_SCENES.includes(style);
  const { words, w, hw } = wordInLine(L, i, ms);
  const prefix = `${lyricState.forId}|${style}|${i}|`;
  const key = prefix + (scene ? `${w}|${hw}` : '');
  if (key === ambKey) return;
  const lineChanged = !ambKey?.startsWith(prefix);
  ambKey = key; el.dataset.style = style;
  // The styles with a little scene (phone, page, card...) keep it on screen and update inside it.
  if (scene) { el.classList.remove('leave'); return renderScene(el, style, { L, i, w, hw, words, lineChanged }); }
  if (el.dataset.scene) { delete el.dataset.scene; el.innerHTML = ''; }
  if (!lineChanged) return renderAmb(el, words, false);
  el.classList.add('leave');
  setTimeout(() => {
    if (!ambKey.startsWith(prefix)) return;
    el.classList.remove('leave');
    renderAmb(el, words, true);
  }, 300);
}
function renderAmb(el, words, fresh) {
  const text = words.join(' ');
  el.classList.toggle('long', text.length > 34); el.classList.toggle('xlong', text.length > 64);
  el.classList.toggle('fresh', fresh);
  el.innerHTML = words.map((x, n) => `<span style="animation-delay:${Math.min(n, 14) * 45}ms">${esc(x)}</span>`).join('');
}
// ---------------------------------------------------------------- kinetic type (Boxed)
// Each lyric line gets one of eight "shots" from the reference edits, and the background changes
// with a wipe (growing circle, sweeping bar, diagonal slice, opening split) before the line is sung:
//   cursor  - a caret types through the words, boxes slam in behind them, then the letters split
//   stack   - words pile up in rows of different sizes while the camera tilts; the stack flies off
//   scatter - words land all over at angles with jumbled letters; a giant blurred ghost behind
//   ring    - the line's letters ride a spinning disc; the sung word pops in the middle
//   ticker  - a sideways ticker of words in mixed fonts; the current one is boxed and tilted
//   bracket - one word at a time spins in between I-beam brackets, with a mirrored reflection
//   band    - a band slides across with waving letters, over crossing bands and a spinning star
//   grid    - a moving 3D grid floor with album covers zooming through it
// Words appear when they're actually sung (hw), so the look changes just before the line starts.
const KX_SETS = {
  boxed: ['cursor', 'scatter', 'wave', 'bracket', 'stack'],                  // clip 2
  highlight: ['ticker', 'ring', 'spaced', 'disc', 'band', 'grid']            // clip 3 and what follows it
};
const KX_LAYOUTS = [...KX_SETS.boxed, ...KX_SETS.highlight];
const KX_SCENES = ['boxed', 'highlight'];
const KX_TONES = ['light', 'lav', 'mid', 'white', 'dark'];
const KX_CALM_TONES = ['lav', 'mid', 'dark', 'deep']; // darker set when the clock and list sit on top
const kxRnd = (seed) => { const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
const kxLetters = (word, style) => [...word].map((ch, k) => `<b style="--k:${k};${style ? style(k) : ''}">${ch === ' ' ? '&nbsp;' : esc(ch)}</b>`).join('');
const Kinetic = {
  mount(host, set = 'boxed', calm = false) {
    host.innerHTML = `<div class="kx" data-tone="${calm ? 'mid' : 'light'}" data-set="${set}">
      <div class="kx-bg"></div><div class="kx-wipe"></div>
      <div class="kx-grid"><div class="kx-plane"></div></div>
      <div class="kx-rain">${Array.from({ length: 12 }, (_, n) => `<i style="--x:${(n * 29 + 7) % 100}%;--d:${((n * 0.37) % 1.8).toFixed(2)}s;--h:${40 + (n * 17) % 70}px"></i>`).join('')}</div>
      <div class="kx-deco"></div>
      <div class="kx-area"><div class="kx-stage"></div>${set === 'highlight' ? '<div class="kx-next"></div>' : ''}</div>
    </div>`;
    host._kx = { i: null, tone: -1, layout: '', set };
  },
  update(host, { L, i, hw, words, calm, set = 'boxed' }) {
    if (!host.querySelector('.kx') || host._kx?.set !== set) this.mount(host, set, calm);
    const s = host._kx, root = host.querySelector('.kx');
    // a line never flicks back to the one before for a moment (that stacked two shots up)
    if (s.i != null && i === s.i - 1 && performance.now() - (s.at || 0) < 1500) return;
    if (s.i !== i) { s.at = performance.now(); this.newLine(root, s, L, i, words, calm); }
    if (s.shown !== hw) { s.shown = hw; this.reveal(root, s, hw); }
  },
  newLine(root, s, L, i, words, calm) {
    s.i = i; s.shown = -2; s.words = words;
    // Every song walks through all of this style's shots in its own shuffled order, so no two
    // lines in a row look the same and every look turns up.
    const list = KX_SETS[s.set] || KX_SETS.boxed, N = list.length;
    const song = String(lyricState.forId || '') + s.set;
    if (s.song !== song) { s.song = song; let h = 7; for (const ch of song) h = (h * 31 + ch.charCodeAt(0)) % 100003; s.perm = list.map((_, k) => k).sort((x, y) => kxRnd(h + x * 3) - kxRnd(h + y * 3)); }
    const force = window.__kxForce;
    let layout = list[s.perm[((i % N) + N) % N]];
    if (layout === s.layout) layout = list[s.perm[(((i + 1) % N) + N) % N]];
    if (typeof force === 'string' && list.includes(force)) layout = force;
    else if (typeof force === 'number' && list[force]) layout = list[force];
    if (!words.length) layout = list[0];
    s.layout = layout;
    const next = root.querySelector('.kx-next');
    if (next) { next.textContent = L[i + 1]?.text || ''; next.classList.remove('in'); void next.offsetWidth; next.classList.add('in'); }
    // new background: a different tone, brought in by a wipe
    const tones = calm ? KX_CALM_TONES : KX_TONES;
    let t = Math.floor(kxRnd(i + 7) * tones.length); if (tones[t] === root.dataset.tone) t = (t + 1) % tones.length;
    let tone = tones[t];
    if (layout === 'wave') tone = calm ? 'deep' : 'dark'; // the giant word sits on a dark slab
    if (tone === root.dataset.tone && layout === 'wave') tone = calm ? 'dark' : 'deep';
    this.wipe(root, tone, i, s.set === 'highlight' ? (kxRnd(i + 3) < 0.6 ? 'circle' : 'bars') : null);
    root.dataset.layout = layout;
    // the old line leaves the way its shot ends; old sparkles go too
    const stage = root.querySelector('.kx-stage');
    // only one shot may be leaving at a time, so lines never pile up on top of each other
    stage.querySelectorAll('.kx-shot.out').forEach((o) => o.remove());
    stage.querySelectorAll('.kx-shot:not(.out)').forEach((o) => { o.classList.add('out'); setTimeout(() => o.remove(), 450); });
    root.querySelectorAll('.kx-deco > *:not(.gone)').forEach((o) => { o.classList.add('gone'); setTimeout(() => o.remove(), 700); });
    // decoration for this shot
    const deco = root.querySelector('.kx-deco');
    const spark = (n) => `<i class="kx-spark" style="left:${8 + kxRnd(i * 5 + n) * 80}%;top:${10 + kxRnd(i * 7 + n) * 70}%;--s:${0.7 + kxRnd(i + n) * 0.8};--dl:${n * 0.25}s">✦</i>`;
    deco.insertAdjacentHTML('beforeend', spark(1) + spark(2) + (layout === 'band' ? '<i class="kx-x a"></i><i class="kx-x b"></i><i class="kx-bigstar">✦</i>' : '')
      + (layout === 'cursor' || layout === 'ticker' || layout === 'spaced' ? '<i class="kx-vbar"></i>' : ''));
    // the shot itself
    const chars = Math.max(6, words.join(' ').length);
    const shot = document.createElement('div');
    shot.className = `kx-shot cam-${layout}`;
    // the band wraps long lines onto two rows, so it can use bigger type than one long row
    const perRow = layout === 'band' && chars > 26 ? chars / 2 : chars;
    shot.style.setProperty('--fs', `${Math.min(13, 150 / Math.max(6, perRow)).toFixed(2)}cqw`);
    const kw = (x, n, inner) => `<span class="kw" data-n="${n}">${inner ?? kxLetters(x)}</span>`;
    let html = '';
    if (!words.length) html = '<div class="kx-line L-cursor"><div class="kx-row"><span class="kw on cur">• • •</span></div></div>';
    else if (layout === 'cursor') html = `<div class="kx-line L-cursor"><i class="kx-brk l"></i><div class="kx-row">${words.map((x, n) => kw(x, n)).join(' ')}<i class="kx-caret"></i></div><i class="kx-brk r"></i></div>`;
    else if (layout === 'stack') {
      const sizes = [2, 3, 2, 1, 3]; const rows = []; let k = 0, r = 0;
      while (k < words.length) { const c = sizes[(r + i) % sizes.length]; rows.push(words.slice(k, k + c).map((x, n) => kw(x, k + n)).join(' ')); k += c; r++; }
      html = `<div class="kx-line L-stack">${rows.map((x, n) => `<div class="kx-srow s${(n + i) % 3}">${x}<i class="u"></i></div>`).join('')}</div>`;
    } else if (layout === 'scatter') {
      html = `<div class="kx-line L-scatter"><div class="kx-ghost"></div>${words.map((x, n) => {
        const y = 10 + (n + 0.5) * (72 / words.length) + (kxRnd(i * 13 + n) - 0.5) * 8, xx = 6 + kxRnd(i * 31 + n) * 52;
        return `<span class="kw" data-n="${n}" style="left:${xx}%;top:${y}%;--r:${((kxRnd(i * 3 + n) - 0.5) * 26).toFixed(1)}deg">${kxLetters(x, (k) => `--lr:${((kxRnd(n * 7 + k + i) - 0.5) * 30).toFixed(0)}deg;--ly:${((kxRnd(n * 5 + k) - 0.5) * 0.3).toFixed(2)}em`)}</span>`;
      }).join('')}</div>`;
    } else if (layout === 'ring') {
      const text = words.join(' ').toUpperCase(); const N = text.length + 3; let wi = 0;
      const ring = [...text].map((ch, j) => { const b = `<b data-n="${wi}" style="--a:${(360 * j / N).toFixed(2)}deg">${ch === ' ' ? '&nbsp;' : esc(ch)}</b>`; if (ch === ' ') wi++; return b; }).join('');
      html = `<div class="kx-line L-ring" style="--rf:${Math.min(6, 170 / N).toFixed(2)}cqmin"><div class="kx-disc"><div class="kx-ringtxt">${ring}</div><i class="kx-arc"></i></div><div class="kx-center"></div></div>`;
    } else if (layout === 'ticker') {
      html = `<div class="kx-line L-ticker"><div class="kx-track">${words.map((x, n) => `<span class="kw f${(n + i) % 3}" data-n="${n}" style="--dy:${[-0.35, 0, 0.3][(n * 2 + i) % 3]}em">${kxLetters(x)}</span>`).join('')}</div></div>`;
    } else if (layout === 'bracket') {
      html = '<div class="kx-line L-bracket"><div class="kx-bk"><i class="kx-ib"></i><div class="kx-bwrap"></div></div></div>';
    } else if (layout === 'band') {
      html = `<div class="kx-line L-band"><div class="kx-bandbar">${words.map((x, n) => kw(x, n, kxLetters(x.toUpperCase()))).join('<i class="sp"></i>')}</div></div>`;
    } else if (layout === 'wave') {
      // one giant word at a time, its letters bobbing at different heights
      const longest = Math.max(3, ...words.map((x) => x.length));
      html = `<div class="kx-line L-wave" style="--ws:${Math.min(30, 120 / longest).toFixed(2)}cqw">${words.map((x, n) => kw(x, n, kxLetters(x.toUpperCase(), (k) => `--wy:${((kxRnd(n * 11 + k + i) - 0.5) * 0.45).toFixed(2)}em`))).join('')}</div>`;
    } else if (layout === 'spaced') {
      // widely spaced letters that pull together as the line is sung
      html = `<div class="kx-line L-spaced"><div class="kx-sp">${words.map((x, n) => kw(x, n)).join(' ')}</div></div>`;
    } else if (layout === 'disc') {
      html = '<div class="kx-line L-disc"><div class="kx-dsc"><div class="kx-dw"></div><i class="kx-dots"><b></b><b></b><b></b></i></div></div>';
    } else if (layout === 'grid') {
      html = `<div class="kx-line L-grid"><div class="kx-gwords">${words.map((x, n) => kw(x, n, kxLetters(x.toUpperCase(), (k) => `--wy:${(Math.sin(k * 1.3 + n) * 0.25).toFixed(2)}em`))).join(' ')}</div></div>`;
    }
    shot.innerHTML = html;
    stage.appendChild(shot);
    s.shot = shot;
  },
  wipe(root, tone, i, kind) {
    const wipe = root.querySelector('.kx-wipe');
    wipe.dataset.tone = tone;
    wipe.style.setProperty('--ox', `${20 + kxRnd(i + 5) * 60}%`); wipe.style.setProperty('--oy', `${20 + kxRnd(i + 9) * 60}%`);
    wipe.className = `kx-wipe ${kind || ['circle', 'bars', 'slice', 'split'][Math.floor(kxRnd(i + 3) * 4)]}`;
    void wipe.offsetWidth; wipe.classList.add('go');
    clearTimeout(root._wt);
    root._wt = setTimeout(() => { root.dataset.tone = tone; wipe.className = 'kx-wipe'; }, 700);
  },
  reveal(root, s, hw) {
    const shot = s.shot; if (!shot) return;
    const layout = s.layout, words = s.words;
    shot.querySelectorAll('.kw[data-n]').forEach((el) => {
      const n = Number(el.dataset.n);
      el.classList.toggle('on', n <= hw); el.classList.toggle('cur', n === hw); el.classList.toggle('old', n < hw);
    });
    const cur = shot.querySelector(`.kw[data-n="${hw}"]`);
    if (layout === 'cursor') {
      const caret = shot.querySelector('.kx-caret');
      if (caret && cur) Object.assign(caret.style, { left: `${cur.offsetLeft + cur.offsetWidth + 4}px`, top: `${cur.offsetTop}px`, height: `${cur.offsetHeight}px`, opacity: '1' });
    } else if (layout === 'stack') {
      shot.querySelectorAll('.kx-srow').forEach((r) => r.classList.toggle('done', [...r.querySelectorAll('.kw')].every((x) => x.classList.contains('on'))));
    } else if (layout === 'scatter') {
      const g = shot.querySelector('.kx-ghost');
      if (g && hw >= 0) { g.textContent = words[hw]; g.classList.remove('go'); void g.offsetWidth; g.classList.add('go'); }
    } else if (layout === 'spaced') {
      const sp = shot.querySelector('.kx-sp');
      if (sp) sp.style.letterSpacing = `${(0.05 + 0.85 * (1 - (hw + 1) / words.length)).toFixed(2)}em`;
    } else if (layout === 'disc') {
      const d = shot.querySelector('.kx-dsc'), dw = shot.querySelector('.kx-dw');
      if (d && dw && hw >= 0) {
        dw.innerHTML = `<span class="kx-dpop">${esc(words.slice(Math.max(0, hw - 1), hw + 1).join(' '))}</span>`;
        d.classList.remove('beat'); void d.offsetWidth; d.classList.add('beat');
      }
    } else if (layout === 'ring') {
      shot.querySelectorAll('.kx-ringtxt b').forEach((b) => b.classList.toggle('lit', Number(b.dataset.n) <= hw));
      const c = shot.querySelector('.kx-center');
      if (c && hw >= 0) c.innerHTML = `<span class="kx-pop">${esc(words[hw])}</span>`;
    } else if (layout === 'ticker') {
      const track = shot.querySelector('.kx-track'), line = shot.querySelector('.L-ticker');
      if (track && cur) track.style.transform = `translateX(${(line.offsetWidth * 0.58 - (cur.offsetLeft + cur.offsetWidth / 2)).toFixed(0)}px)`;
    } else if (layout === 'bracket') {
      const wrap = shot.querySelector('.kx-bwrap'), bk = shot.querySelector('.kx-bk');
      if (!wrap || hw < 0) return;
      wrap.querySelectorAll('.kx-bw:not(.out)').forEach((o) => { o.classList.add('out'); setTimeout(() => o.remove(), 600); });
      const word = esc(words[hw].toUpperCase());
      wrap.insertAdjacentHTML('beforeend', `<div class="kx-bw"><span>${word}</span><span class="mir">${word}</span></div>`);
      bk.style.setProperty('--rot', `${[0, -90, 8, -12, 90][hw % 5]}deg`);
    }
  }
};

// Small versions of the full-screen styles, shown beside the cover.
const SCENES = {
  messages: {
    html: '<div class="amb-scene sc-phone"><div class="sc-notch"></div><div class="sc-chat"></div><div class="sc-input"><span></span><i></i></div></div>',
    update(root, { L, i, w, words }) {
      const chat = $('.sc-chat', root);
      if (root._lastI != null && (i < root._lastI || i > root._lastI + 1)) chat.innerHTML = '';
      root._lastI = i;
      const typing = $('.typing', chat);
      if (w < 0) { if (!typing && i >= -1) chat.insertAdjacentHTML('beforeend', '<div class="sc-b them typing"><i></i><i></i><i></i></div>'); }
      else {
        typing?.remove();
        const cs = Math.floor(w / 2) * 2, k = `${i}:${cs}`;
        let b = chat.querySelector(`[data-k="${k}"]`);
        if (!b) {
          b = document.createElement('div'); b.className = `sc-b ${i % 2 ? 'me' : 'them'} new`; b.dataset.k = k; chat.appendChild(b);
          root.classList.remove('bump'); void root.offsetWidth; root.classList.add('bump');
          const all = $$('.sc-b', chat); all.slice(0, Math.max(0, all.length - 7)).forEach((x) => x.remove());
        }
        b.textContent = words.slice(cs, w + 1).join(' ');
      }
      $('.sc-input span', root).textContent = L[i + 1]?.text || '';
    }
  },
  page: {
    html: '<div class="amb-scene sc-paper"><div class="sc-text"></div></div>',
    update(root, { L, i, hw: w, words, lineChanged }) {
      const line = (k, cls) => (L[k] ? `<p class="${cls}">${esc(L[k].text)}</p>` : '');
      $('.sc-text', root).innerHTML = line(i - 1, 'read') +
        `<p class="cur">${words.map((x, n) => `<span class="${n < w ? 'read' : n === w ? 'mark' : ''}">${esc(x)}</span>`).join(' ')}</p>` + line(i + 1, 'next');
      if (lineChanged) { root.classList.remove('turn'); void root.offsetWidth; root.classList.add('turn'); }
    }
  },
  highlight: {
    html: '<div class="amb-scene kx-host"></div>',
    update(root, ctx) { Kinetic.update(root, { ...ctx, calm: true, set: 'highlight' }); }
  },
  boxed: {
    html: '<div class="amb-scene kx-host"></div>',
    update(root, ctx) { Kinetic.update(root, { ...ctx, calm: true, set: 'boxed' }); }
  },
  pop: {
    html: '<div class="amb-scene sc-pop"><i class="sc-blob a"></i><i class="sc-blob b"></i><div class="sc-words"></div></div>',
    update(root, { i, w, words }) {
      const host = $('.sc-words', root);
      if (w < 0) { host.innerHTML = '<span class="on">• • •</span>'; host.dataset.k = ''; return; }
      const cs = Math.floor(w / 3) * 3, k = `${i}:${cs}`;
      if (host.dataset.k !== k) {
        host.dataset.k = k;
        host.style.setProperty('--tilt', `${((i + cs) % 3 - 1) * 5}deg`);
        host.innerHTML = words.slice(cs, cs + 3).map((x, n) => `<span class="s${(n + i) % 3}" data-n="${cs + n}">${esc(x)}</span>`).join(' ');
        // size the chunk so its longest word fits the card (long words used to run off the edge)
        let fs = 46; host.style.fontSize = '46px';
        const fits = () => [...host.children].every((sp) => sp.offsetWidth <= 250) && host.scrollWidth <= 270;
        while (!fits() && fs > 16) { fs -= 3; host.style.fontSize = `${fs}px`; }
      }
      $$('span[data-n]', host).forEach((sp) => { if (Number(sp.dataset.n) <= w && !sp.classList.contains('on')) { sp.classList.add('on'); burst(sp); } });
    }
  }
};
function renderScene(el, style, ctx) {
  if (el.dataset.scene !== style) {
    el.dataset.scene = style; el.classList.remove('long', 'xlong', 'fresh');
    el.innerHTML = `<div class="sc-panel sc-panel-${style}"><div class="sc-fit">${SCENES[style].html}</div></div>`;
    requestAnimationFrame(fitScene);
  }
  SCENES[style].update(el.querySelector('.amb-scene'), ctx);
}

// ---------------------------------------------------------------- artist page
async function openArtist(artist, backQuery) {
  const seq = ++searchSeq; const box = $('#searchResults');
  const photo = img(artist.images, 640);
  const playIco = '<svg viewBox="0 0 24 24" class="fill"><path d="M8 5.5v13l11-6.5z"/></svg>';
  const shufIco = '<svg viewBox="0 0 24 24"><path d="M16 4h4v4M4 20 20 4M20 16v4h-4M15 15l5 5M4 4l5 5"/></svg>';
  const qIco = '<svg viewBox="0 0 24 24"><path d="M4 7h12M4 12h12M4 17h7M18 14v6M15 17h6"/></svg>';
  const followers = artist.followers?.total ? `${Intl.NumberFormat(undefined, { notation: 'compact' }).format(artist.followers.total)} followers` : '';
  const genres = (artist.genres || []).slice(0, 3).join(' · ');
  box.innerHTML = `<button class="av-back" id="avBack"><svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>Back to results</button>
    <div class="artist-view">
      <div>
        <div class="av-photo" style="background-image:url('${esc(photo)}')"></div>
        <div class="av-name">${esc(artist.name)}</div>
        <div class="av-sub">${esc([followers, genres].filter(Boolean).join(' — ') || 'Artist')}</div>
        <div class="av-actions"><button class="av-btn primary" id="avPlay">${playIco}Play</button><button class="av-btn" id="avShuffle">${shufIco}Shuffle</button></div>
      </div>
      <div><div class="av-h">Top Songs</div><div id="avTracks"><div class="sr-loading">${'<div class="sk" style="height:48px;width:100%"></div>'.repeat(1)}</div></div></div>
      <div class="av-albums" id="avAlbums"></div>
    </div>`;
  $('#avBack').onclick = () => { $('#searchInput').value = backQuery; runSearch(backQuery); };
  $('#avPlay').onclick = () => { playContext(artist.uri); toast(`Playing ${artist.name}`); };
  $('#avShuffle').onclick = async () => { try { await cmd('/me/player/shuffle', { method: 'PUT', query: { state: true } }); } catch {} playContext(artist.uri); toast(`Shuffling ${artist.name}`); };

  let tracks = [];
  try { tracks = (await api(`/artists/${artist.id}/top-tracks`, { query: { market: st.me?.country || 'from_token' } }))?.tracks || []; } catch {}
  if (!tracks.length) { // fallback if the endpoint is unavailable for this app
    try { tracks = ((await api('/search', { query: { q: `artist:"${artist.name}"`, type: 'track', limit: 10 } }))?.tracks?.items || []).filter(Boolean); } catch {}
  }
  if (seq !== searchSeq) return;
  const curId = st.playback?.item?.id;
  $('#avTracks').innerHTML = tracks.slice(0, 10).map((t, i) => `
    <div class="av-track ${t.id === curId ? 'on' : ''}" data-i="${i}" style="animation-delay:${i * 30}ms">
      <div class="n">${i + 1}</div><img src="${esc(img(t.album?.images, 64))}" alt="">
      <div style="min-width:0"><div class="t">${esc(t.name)}${t.explicit ? '<span class="explicit">E</span>' : ''}</div><div class="a">${esc(t.album?.name || '')}</div></div>
      <div class="d">${fmt(t.duration_ms)}</div><button class="q" title="Add to queue" aria-label="Add ${esc(t.name)} to queue">${qIco}</button>
    </div>`).join('') || '<div class="muted" style="padding:8px">No songs found</div>';
  $$('.av-track', box).forEach((row) => {
    const t = tracks[Number(row.dataset.i)];
    activatable(row, (e) => {
      if (e.target.closest?.('.q')) return addToQueue(t.uri, t.name);
      showNow(t, tracks.slice(Number(row.dataset.i) + 1));
      playUris(tracks.slice(Number(row.dataset.i)).map((x) => x.uri)); toast(`Playing ${t.name}`);
    }, `Play ${t.name}`);
  });

  try {
    const al = ((await api(`/artists/${artist.id}/albums`, { query: { include_groups: 'album,single', limit: 20 } }))?.items || []).filter(Boolean);
    if (seq !== searchSeq || !al.length) return;
    $('#avAlbums').innerHTML = `<div class="sr-title">Albums & Singles</div><div class="sr-row">${al.map((a, i) => `
      <div class="sr-card" data-i="${i}"><img src="${esc(img(a.images, 200))}" alt="" loading="lazy"><div class="play-fab">${playIco}</div>
      <div class="t">${esc(a.name)}</div><div class="a">${esc((a.release_date || '').slice(0, 4))} · ${esc(a.album_type === 'single' ? 'Single' : 'Album')}</div></div>`).join('')}</div>`;
    $$('#avAlbums .sr-card').forEach((c) => { const a = al[Number(c.dataset.i)]; activatable(c, () => { playContext(a.uri); toast(`Playing ${a.name}`); }, `Play ${a.name}`); });
  } catch {}
}

// ---------------------------------------------------------------- music video background
// The video plays only with the default lyric style; the other styles fill the right side instead.
const videoAllowed = () => S.musicVideo && (S.lyricStyle || 'word') === 'word';
// Plays the song's YouTube video muted behind the UI and keeps it in step with Spotify.
const vid = { ids: [], idx: 0, forId: null, playing: false, time: 0, timeAt: 0, timer: null, lastPlay: null };
const ytFrame = () => $('#ytFrame');
function ytCmd(func, args = []) {
  const w = ytFrame()?.contentWindow; if (!w) return;
  w.postMessage(JSON.stringify({ event: 'command', func, args, id: 1, channel: 'widget' }), '*');
}
function stopVideo() {
  clearTimeout(vid.timer); vid.forId = null; vid.ids = []; vid.playing = false;
  document.body.classList.remove('video-on');
  const f = ytFrame(); if (f && f.src) f.removeAttribute('src');
}
async function loadVideo(item) {
  stopVideo();
  if (!videoAllowed() || !item || item.type !== 'track') return;
  const forId = item.id; vid.forId = forId;
  const found = await window.halo.searchVideo({ title: item.name.replace(/\s*[([](feat|with|ft)\.?[^)\]]*[)\]]/gi, ''), artist: item.artists?.[0]?.name || '' }).catch(() => []);
  if (vid.forId !== forId || !found?.length) return;
  vid.ids = rankVideos(found, (item.duration_ms || 0) / 1000); vid.idx = 0; tryVideo();
}
// Put the videos most likely to line up with the song first: same length as the song (the same
// cut, no skit or intro), official music videos before other uploads, and never sped-up,
// slowed, live or 8D versions.
function rankVideos(found, songSec) {
  const bad = /\b(slowed|sped ?up|speed ?up|reverb|nightcore|8d|live|concert|cover|remix|instrumental|karaoke|1 hour|loop)\b/i;
  const list = found.map((v, k) => (typeof v === 'string' ? { id: v, dur: null, title: '' } : v)).filter((v) => !bad.test(v.title || ''))
    .map((v, k) => {
      const diff = v.dur && songSec ? Math.abs(v.dur - songSec) : 99;
      const mv = /official (music )?video|\bmv\b/i.test(v.title || '');
      // audio, lyric and visualizer uploads are mostly a still picture: only used when no real video lines up
      const still = /\b(official )?(audio|lyrics?|lyric video|visuali[sz]er|topic)\b/i.test(v.title || '') && !mv;
      return { ...v, score: (diff <= 3 ? 0 : diff <= 8 ? 1 : 3) * 10 + (mv ? 0 : 4) + (still ? 15 : 0) + k * 0.1 };
    })
    .sort((a, b) => a.score - b.score);
  return list.map((v) => v.id);
}
function tryVideo() {
  clearTimeout(vid.timer);
  const id = vid.ids[vid.idx];
  if (!id) { document.body.classList.remove('video-on'); return; } // nothing embeddable: keep the artwork background
  vid.playing = false; document.body.classList.remove('video-on');
  vid.rate = 1; vid.seekAt = 0; vid.timeAt = 0;
  const start = Math.max(0, Math.floor(videoWant()));
  const f = ytFrame();
  f.onload = () => { // ask the player to send us state and errors
    f.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
    ytCmd('mute');
  };
  f.src = `https://www.youtube-nocookie.com/embed/${id}?` + new URLSearchParams({
    autoplay: 1, mute: 1, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, rel: 0, playsinline: 1,
    modestbranding: 1, enablejsapi: 1, loop: 1, playlist: id, start
  });
  // If it never starts (blocked, removed, region-locked), move on to the next result.
  vid.timer = setTimeout(() => { if (!vid.playing) nextVideo(); }, 9000);
}
function nextVideo() { vid.idx++; tryVideo(); }
// Colors of the music video, from its still frames: the overall look, then 25%, 50% and 75% in.
async function loadVideoPalettes(id) {
  if (!id || vid.palsFor === id) return;
  vid.palsFor = id; vid.pals = null;
  const frames = await window.halo.videoFrames?.(id).catch(() => []) || [];
  const pals = await Promise.all(frames.map((f) => (f ? extractPalette(f) : null)));
  if (vid.palsFor === id) vid.pals = pals;
}
// The palette for the part of the video that's showing right now (null: use the artwork's).
function videoPalette() {
  if (!S.edgeVideoColors || !videoAllowed() || !vid.playing || !vid.pals || !document.body.classList.contains('video-on')) return null;
  const t = vid.time + (st.playback?.is_playing ? (Date.now() - vid.timeAt) / 1000 : 0);
  const f = vid.duration ? t / vid.duration : 0;
  const pick = f < 0.375 ? 1 : f < 0.625 ? 2 : 3;
  return vid.pals[pick] || vid.pals[0] || vid.pals.find(Boolean) || null;
}

// ---------------------------------------------------------------- glowing wave border
// A thick band of light around the window whose inner edge rolls like a wave. Colors come from the
// music video when one is playing (and that option is on), otherwise from the artwork / your colors.
// Beat detection for the border: listens to the PC's sound output (Windows loopback), looks
// at the bass and fires a pulse when it jumps above its recent average. Only a live level is
// read; nothing is recorded, stored or sent.
const beat = (() => {
  let stream = null, ctx = null, an = null, buf = null, starting = false, failed = false;
  let avg = 0, pulse = 0, lastBeat = 0, lastT = 0, gap = 500;
  async function open() {
    const id = await halo.audioSource?.().catch(() => null);
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { mandatory: { chromeMediaSource: 'desktop' } },
        video: { mandatory: { chromeMediaSource: 'desktop', ...(id ? { chromeMediaSourceId: id } : {}), maxWidth: 16, maxHeight: 16, maxFrameRate: 1 } }
      });
    } catch { return null; }
  }
  return {
    get on() { return !!an; },
    async start() {
      if (an || starting || failed) return;
      starting = true;
      const ms = await open(); starting = false;
      if (!ms || !ms.getAudioTracks().length) { ms?.getTracks().forEach((t) => t.stop()); failed = true; return; }
      if (!(S.edgeGlow && S.edgeBeat)) { ms.getTracks().forEach((t) => t.stop()); return; }
      ms.getVideoTracks().forEach((t) => { t.enabled = false; });
      stream = ms; ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(new MediaStream(ms.getAudioTracks()));
      an = ctx.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0.15;
      src.connect(an); buf = new Uint8Array(an.frequencyBinCount);
    },
    stop() { stream?.getTracks().forEach((t) => t.stop()); ctx?.close().catch(() => {}); stream = ctx = an = null; },
    // 0..1 pulse that jumps on each beat and fades in ~1/3 s
    sample(now) {
      const dt = Math.min(0.1, (now - (lastT || now)) / 1000); lastT = now;
      pulse *= Math.exp(-dt * 7);
      if (!an) return pulse;
      an.getByteFrequencyData(buf);
      const hz = ctx.sampleRate / an.fftSize; // ~47 Hz a bin
      const lo = Math.max(1, Math.round(40 / hz)), hi = Math.max(lo + 1, Math.round(160 / hz));
      let b = 0; for (let k = lo; k <= hi; k++) b += buf[k]; b /= (hi - lo + 1) * 255;
      avg = avg ? avg + (b - avg) * Math.min(1, dt * 2.5) : b;
      if (b > 0.18 && b > avg * 1.18 + 0.03 && now - lastBeat > Math.max(260, gap * 0.55)) {
        if (lastBeat && now - lastBeat < 1500) gap = gap * 0.7 + (now - lastBeat) * 0.3;
        lastBeat = now; pulse = Math.min(1, 0.55 + (b - avg) * 3);
      }
      return pulse;
    }
  };
})();

const edgeWave = (() => {
  let raf = 0, last = 0, t = 0, kickAt = 0, cur = null;
  const SCALE = 0.35; // drawn small and stretched: cheap, and the stretch softens it nicely
  const rgb = (hex) => { const n = parseInt(String(hex).trim().slice(1, 7), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const mixW = (c, k) => c.map((v) => v + (255 - v) * k);
  function target() {
    const vp = videoPalette();
    if (vp) return vp.map(rgb);
    const cs = getComputedStyle(document.documentElement);
    return ['--c1', '--c2', '--c3'].map((k) => rgb(cs.getPropertyValue(k) || '#8b5cf6'));
  }
  // Inward depth of the wave at position u (0..1) along one side.
  function depth(u, side, T, e) {
    const a = Math.PI * 2;
    return T * e * (0.62 + 0.22 * Math.sin(u * a * 1.15 + t * 0.7 + side * 1.9)
      + 0.14 * Math.sin(u * a * 2.7 - t * 1.25 + side * 0.8)
      + 0.07 * Math.sin(u * a * 6.3 + t * 2.1 + side * 2.6));
  }
  function band(ctx, W, H, T, e, side, cols, k, alpha) {
    // side 0 top, 1 right, 2 bottom, 3 left; walk along the side, out at the edge, back along the wave
    const len = side % 2 ? H : W, N = 48, pts = [];
    for (let n = 0; n <= N; n++) { const u = n / N; pts.push([u * len, depth(u, side, T, e) * k]); }
    const map = ([s, d]) => side === 0 ? [s, d] : side === 1 ? [W - d, s] : side === 2 ? [W - s, H - d] : [d, H - s];
    const g = side % 2 ? ctx.createLinearGradient(0, 0, 0, H) : ctx.createLinearGradient(0, 0, W, 0);
    const shift = (t * 0.03 + side * 0.25) % 1;
    for (let n = 0; n <= 6; n++) { const c = cols[(n + side) % 3]; g.addColorStop(((n / 6) + shift) % 1, css(c, alpha)); }
    ctx.fillStyle = g;
    ctx.beginPath();
    const o0 = map([0, 0]), o1 = map([len, 0]);
    ctx.moveTo(...o0);
    ctx.lineTo(...o1);
    for (let n = pts.length - 1; n >= 0; n--) ctx.lineTo(...map(pts[n]));
    ctx.closePath(); ctx.fill();
  }
  function draw(now) {
    raf = 0;
    if (!S.edgeGlow || document.hidden) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const playing = !!st.playback?.is_playing;
    if (!reduce) raf = requestAnimationFrame(draw);
    if (now - last < 33 && !reduce) return; // ~30 fps is plenty for a soft glow
    const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
    t += dt * (playing ? 1 : 0.25);
    const c = $('#edgeCanvas'); if (!c) return;
    const W = Math.round(innerWidth * SCALE), H = Math.round(innerHeight * SCALE);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const ctx = c.getContext('2d');
    // ease toward the wanted colors so a change (new song, new part of the video) blends over ~1s
    const want = target();
    cur = cur ? cur.map((col, i) => col.map((v, j) => v + (want[i][j] - v) * Math.min(1, dt * 3))) : want;
    const kick = Math.max(0, 1 - (now - kickAt) / 1400);
    const bp = S.edgeBeat && playing ? beat.sample(now) : 0;
    const e = (playing ? (beat.on && S.edgeBeat ? 0.95 : 1 + 0.08 * Math.sin(t * 2.6)) : 0.85) + kick * 0.45 + bp * 0.55;
    const T = Math.min(W, H) * 0.12;
    ctx.clearRect(0, 0, W, H);
    // wide soft band in full color, then a thinner, hotter wave on top of it
    ctx.filter = `blur(${Math.max(2, T * 0.32)}px)`;
    for (let s = 0; s < 4; s++) band(ctx, W, H, T, e, s, cur, 1, 0.9);
    ctx.globalCompositeOperation = document.body.classList.contains('light') ? 'source-over' : 'screen';
    ctx.filter = `blur(${Math.max(1, T * 0.1)}px)`;
    const hot = cur.map((col) => mixW(col, 0.12 + kick * 0.35 + bp * 0.3));
    for (let s = 0; s < 4; s++) band(ctx, W, H, T, e, s, hot, 0.45, 0.85);
    ctx.filter = 'none'; ctx.globalCompositeOperation = 'source-over';
  }
  return {
    start() { if (!raf && S.edgeGlow) raf = requestAnimationFrame(draw); },
    kick() { kickAt = performance.now(); this.start(); }
  };
})();
document.addEventListener('visibilitychange', () => edgeWave.start());
window.addEventListener('message', (e) => {
  if (!/youtube(-nocookie)?\.com$/.test(new URL(e.origin || 'http://x').hostname)) return;
  let d; try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
  if (!d) return;
  if (d.event === 'onError') return nextVideo(); // 101/150: owner blocks embedding, 100: removed
  if (d.event === 'infoDelivery' || d.event === 'initialDelivery' || d.event === 'onStateChange') {
    const info = d.info ?? {}; const state = typeof info === 'number' ? info : info.playerState;
    if (typeof info === 'object' && typeof info.currentTime === 'number') { vid.time = info.currentTime; vid.timeAt = Date.now(); if (vid.playing && Date.now() - (vid.checkedAt || 0) > 700) { vid.checkedAt = Date.now(); syncVideo(); } }
    if (typeof info === 'object' && info.duration > 0) vid.duration = info.duration;
    if (state === 1 && !vid.playing) {
      vid.playing = true; clearTimeout(vid.timer);
      document.body.classList.add('video-on');
      loadVideoPalettes(vid.ids[vid.idx]);
      vid.lastPlay = null; syncVideo(true);
    }
  }
});
// Keeps the muted video in step with the song. Small drift (under 1.5s) is fixed smoothly by
// playing the video a little faster or slower; bigger jumps seek, aiming slightly ahead to cover
// the time the video takes to buffer (learned from the last seeks). Each song can also be
// nudged with [ and ] (Shift for bigger steps) if its video has an intro.
function videoWant() { return progressNow() / 1000 + (S.videoOffsets?.[st.trackId] || 0); }
function syncVideo(force) {
  if (!vid.playing || !st.playback?.item) return;
  const playing = !!st.playback.is_playing;
  if (playing !== vid.lastPlay) { ytCmd(playing ? 'playVideo' : 'pauseVideo'); vid.lastPlay = playing; }
  if (!vid.timeAt && !force) return;
  const want = videoWant();
  const have = vid.time + (playing ? (Date.now() - vid.timeAt) / 1000 * (vid.rate || 1) : 0);
  const err = have - want; // + video ahead, - video behind
  const now = Date.now();
  if (vid.seekAt && now - vid.seekAt < 2500) return; // let a seek settle first
  if (vid.seekAt && !vid.lagMeasured && vid.timeAt > vid.seekAt + 1500) { // how late did the last seek land?
    vid.lag = clamp((vid.lag ?? 0.4) - err * 0.6, 0, 2.5); vid.lagMeasured = true; // landed behind: aim further ahead next time
  }
  if (force || Math.abs(err) > 1.5) {
    const to = Math.max(0, want + (playing ? (vid.lag ?? 0.4) : 0));
    ytCmd('seekTo', [to, true]); vid.time = to; vid.timeAt = vid.seekAt = now; vid.lagMeasured = false;
    if (vid.rate !== 1) { ytCmd('setPlaybackRate', [1]); vid.rate = 1; }
    return;
  }
  const rate = !playing || Math.abs(err) < 0.12 ? 1 : err < 0 ? 1.25 : 0.75;
  if (rate !== (vid.rate || 1) && (rate === 1 || Math.abs(err) > 0.25)) { ytCmd('setPlaybackRate', [rate]); vid.rate = rate; }
}
function nudgeVideo(sec) {
  if (!st.trackId) return;
  S.videoOffsets = { ...(S.videoOffsets || {}) };
  const v = Math.round(((S.videoOffsets[st.trackId] || 0) + sec) * 10) / 10;
  if (v) S.videoOffsets[st.trackId] = clamp(v, -120, 120); else delete S.videoOffsets[st.trackId];
  const keys = Object.keys(S.videoOffsets); if (keys.length > 300) delete S.videoOffsets[keys[0]];
  saveSettings(); syncVideo(true);
  toast(vid.playing ? `Video timing for this song: ${v > 0 ? '+' : ''}${v.toFixed(1)}s` : 'No music video is playing for this song');
}

// ---------------------------------------------------------------- misc UI
function updateClock() {
  const d = new Date();
  let h = d.getHours(); const m = String(d.getMinutes()).padStart(2, '0');
  if (!S.clock24) { h = h % 12 || 12; }
  $('#clockTime').textContent = `${S.clock24 ? String(h).padStart(2, '0') : h}:${m}`;
  $('#clockDate').textContent = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
let toastT;
function toast(msg, ms = Math.max(2800, msg.length * 45)) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms); }

const LYRIC_LEAD_MS = 0;
function frame() {
  if (st.playback?.item && !st.seeking) drawProgress(progressNow());
  // Lyrics follow the music exactly: each line and word shows up when it is sung.
  let lyricMs = progressNow() + LYRIC_LEAD_MS;
  // Spotify's position wobbles back a little when it re-syncs; never let the lyrics step back
  // for that (it made lines flicker back and forth and pile up). Real seeks still go through.
  const lc = st.lyricClock;
  if (lc && lc.id === st.trackId && lyricMs < lc.ms && lc.ms - lyricMs < 1500 && performance.now() - lc.at < 1500) lyricMs = lc.ms;
  else st.lyricClock = { id: st.trackId, ms: lyricMs, at: performance.now() };
  if (lyricState.open) tickLyrics(lyricMs); else if (S.ambientLyrics) tickAmbient(lyricMs);
  requestAnimationFrame(frame);
}

function toggleSettings(force) {
  const s = $('#settings'); const open = force ?? s.classList.contains('hidden');
  const was = !s.classList.contains('hidden');
  s.classList.toggle('hidden', !open); $('#btnSettingsTop').classList.toggle('on', open); document.body.classList.toggle('st-open', open);
  $('#btnSettingsTop').setAttribute('aria-expanded', String(open));
  if (open && !was) requestAnimationFrame(() => $('#stClose').focus({ preventScroll: true }));
  if (!open && was && s.contains(document.activeElement)) $('#btnSettingsTop').focus({ preventScroll: true });
  if (open) api('/me/player/devices').then((r) => renderSettingsDevices(r?.devices || [])).catch(() => renderSettingsDevices([]));
}

function bindUI() {
  // Drifting dust/streak particles behind the lyrics.
  $('.ly-dust').innerHTML = Array.from({ length: 36 }, (_, n) => `<i style="--x:${(n * 61) % 100}%;--y:${(n * 37) % 100}%;--d:${(n % 9) * 0.7}s;--t:${5 + (n % 6)}s;--l:${10 + (n * 7) % 26}px"></i>`).join('');
  $('#winMin').onclick = () => window.halo.minimize();
  $('#winMax').onclick = () => window.halo.maximize();
  $('#winClose').onclick = () => window.halo.close();
  $('#titlebar').addEventListener('dblclick', (e) => { if (e.target.classList.contains('tb-drag')) window.halo.maximize(); });
  window.halo.onWinState((s) => { if ('fullscreen' in s) document.body.classList.toggle('fullscreen', s.fullscreen); });

  $('#btnSearchTop').onclick = (e) => { e.stopPropagation(); $('#search').classList.contains('hidden') ? openSearch() : closePops(); };
  $('#btnSearch').onclick = $('#btnSearchTop').onclick;
  $('#btnSettingsTop').onclick = () => toggleSettings();
  $('#stClose').onclick = () => toggleSettings(false);
  $('#btnLyrics').onclick = () => toggleLyrics();
  $('#btnLyricsTop').onclick = () => toggleLyrics();
  $('#lyClose').onclick = () => toggleLyrics(false);
  $('#searchClose').onclick = () => closePops();
  $('#searchInput').addEventListener('input', (e) => { clearTimeout(searchT); searchT = setTimeout(() => runSearch(e.target.value), 280); });
  $('#btnLogout').onclick = async () => { await window.halo.logout(); location.reload(); };
  $$('.ll-tab').forEach((b) => b.onclick = () => { llTab = b.dataset.tab; S.listTab = llTab; saveSettings(); renderList(); });

  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#search, #deviceMenu, #btnSearch, #btnSearchTop, #btnDevices, #stDevBtn')) closePops();
  });
  // Only a real scroll wheel moves the covers: one notch = one cover. Sideways scrolling and the
  // small, smooth deltas that touchpads or mouse software send while the pointer moves are ignored.
  let wheelAcc = 0, wheelAt = 0;
  $('#flowWrap').addEventListener('wheel', (e) => {
    if (!(st.playback?.item || st.lastItem) || !S.showFlow) return;
    e.preventDefault();
    if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; // pinch / sideways
    const now = Date.now();
    if (now - wheelAt > 400) wheelAcc = 0;
    wheelAt = now; wheelAcc += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY;
    // One wheel notch (~100px, or several small smooth-scroll steps adding up to it) = one cover.
    while (Math.abs(wheelAcc) >= 90) { const d = Math.sign(wheelAcc); wheelAcc -= d * 100; browseBy(d); }
  }, { passive: false });

  document.addEventListener('keydown', (e) => {
    const typing = e.target.matches('input:not([type=range]):not([type=checkbox])');
    // Keys a focused control needs for itself (buttons, toggles, sliders, color wheels).
    const activates = e.target.matches('button, [role=button], input, a, select');
    if (activates && (e.key === ' ' || e.key === 'Enter') && !e.target.matches('#btnPlay')) return;
    const usesArrows = e.target.matches('input, [role=slider], select');
    if (usesArrows && (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key.startsWith('Page'))) return;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') { e.preventDefault(); Showcase.start(); return; }
    if (e.key === 'Escape') {
      if (Showcase.on) Showcase.stop();
      else if (lyricState.open) toggleLyrics(false);
      else if (!$('#search').classList.contains('hidden') || !$('#deviceMenu').classList.contains('hidden')) closePops();
      else toggleSettings(false);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); return; }
    // [ and ] shift this song's music video earlier/later (Shift: bigger steps), remembered per song
    if (!typing && ['[', ']', '{', '}'].includes(e.key)) { e.preventDefault(); nudgeVideo((e.key === ']' || e.key === '}' ? 1 : -1) * (e.shiftKey ? 2 : 0.5)); return; }
    if (typing || $('#stage').classList.contains('hidden')) return;
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowRight' && e.shiftKey) nextTrack();
    else if (e.key === 'ArrowLeft' && e.shiftKey) prevTrack();
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') seekTo(progressNow() + (e.key === 'ArrowRight' ? 10000 : -10000));
    else if (e.key === 'ArrowUp') { e.preventDefault(); setVolume(st.volume + 5, true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setVolume(st.volume - 5, true); }
    else if (e.key.toLowerCase() === 'l') toggleLyrics();
    else if (e.key.toLowerCase() === 'f') window.halo.fullscreen();
    else if (e.key === ',') toggleSettings();
    else if (e.key === '/') { e.preventDefault(); openSearch(); }
    else if (e.key.length === 1 && /[a-z0-9]/i.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() !== 'm') {
      // Start typing anywhere to search
      openSearch(); $('#searchInput').value = e.key; e.preventDefault();
      clearTimeout(searchT); searchT = setTimeout(() => runSearch($('#searchInput').value), 280);
    }
    else if (e.key.toLowerCase() === 'm') $('#btnMute').click();
  });
  window.addEventListener('resize', () => { layoutFlow(); nowPlayingLayout(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshSoon(50); });
}

// ---------------------------------------------------------------- connect / boot
async function showConnect() {
  clearTimeout(pollTimer);
  $('#stage').classList.add('hidden'); $('#connect').classList.remove('hidden');
  const info = await window.halo.authInfo();
  $('#clientId').value = info.clientId || ''; $('#redirectUri').textContent = info.redirectUri;
}
function bindConnect() {
  $('#dashLink').onclick = (e) => { e.preventDefault(); window.halo.openExternal('https://developer.spotify.com/dashboard'); };
  $('#copyRedirect').onclick = () => { navigator.clipboard.writeText($('#redirectUri').textContent); $('#copyRedirect').textContent = 'Copied'; setTimeout(() => $('#copyRedirect').textContent = 'Copy', 1500); };
  const go = async () => {
    const btn = $('#btnConnect'); $('#connectErr').textContent = '';
    btn.disabled = true; btn.textContent = 'Waiting for browser…';
    try { await window.halo.login($('#clientId').value); await start(); }
    catch (e) { $('#connectErr').textContent = (e.message || String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
    finally { btn.disabled = false; btn.textContent = 'Connect'; }
  };
  $('#btnConnect').onclick = go;
  $('#clientId').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
}

async function start() {
  $('#connect').classList.add('hidden'); $('#stage').classList.remove('hidden');
  try {
    st.me = await api('/me');
    $('#stUser').textContent = `${st.me.display_name || st.me.id}${st.me.product ? ` · ${st.me.product[0].toUpperCase()}${st.me.product.slice(1)}` : ''}`;
    if (st.me.product && st.me.product !== 'premium') toast('Heads up: Spotify only allows playback control for Premium accounts.');
  } catch (e) { if (e.status === 401) return; }
  llTab = S.listTab === 'playlists' ? 'playlists' : 'recent';
  await loadRecent();
  poll();
  // Nothing playing yet: show your last song (paused) and your history instead of an empty screen.
  setTimeout(() => {
    if (!st.playback?.item && st.recent[0]) {
      const [last, ...rest] = st.recent; st.recent = rest; st.lastItem = last;
      st.playback = { item: last, is_playing: false, progress_ms: 0, idle: true };
      onPlayback();
    } else renderList();
  }, 900);
  setBuiltinStatus('off');
  startBuiltin();
}

(async function boot() {
  S = { ...DEFAULTS, ...(await window.halo.getSettings()) };
  // Older versions turned Play in Halo off after a refusal; a newly signed build gets a fresh try.
  if (S.builtinUnsupported && S.builtinUnsupportedRev !== SIGN_REV) { S.builtinUnsupported = false; delete S.builtinUnsupportedRev; }
  // Remember when you last clicked or pressed a key, so automatic steps never start the Spotify app.
  addEventListener('pointerdown', () => { st.userActAt = Date.now(); }, true);
  addEventListener('keydown', () => { st.userActAt = Date.now(); }, true);
  applySettings(); bindSettings(); bindUI(); bindPlayer(); bindConnect();
  drawVolume();
  setInterval(updateClock, 1000); updateClock();
  requestAnimationFrame(frame);
  const info = await window.halo.authInfo();
  if (info.loggedIn) start(); else showConnect();
})();
