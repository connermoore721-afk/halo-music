// Halo Music — Electron main process
// Handles: window, Spotify OAuth (Authorization Code + PKCE via loopback), token storage/refresh, lyrics lookup.
const electron = require('electron');
const { app, BrowserWindow, ipcMain, shell, session } = electron;
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');

const REDIRECT_PORT = 8888;
const REDIRECT_URI = `http://127.0.0.1:${REDIRECT_PORT}/callback`;
const SCOPES = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'user-read-recently-played',
  'user-library-read',
  'user-library-modify',
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-read-private',
  'user-read-email',
  'streaming' // lets Halo play music itself (Web Playback SDK), no Spotify app needed
].join(' ');

let win;
let drmStatus = electron.components ? 'pending' : 'unsupported';
const storeFile = () => path.join(app.getPath('userData'), 'halo-store.json');

function readStore() {
  try { return JSON.parse(fs.readFileSync(storeFile(), 'utf8')); } catch { return {}; }
}
function writeStore(patch) {
  const next = { ...readStore(), ...patch };
  fs.mkdirSync(path.dirname(storeFile()), { recursive: true });
  fs.writeFileSync(storeFile(), JSON.stringify(next, null, 2));
  return next;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    frame: false,
    backgroundColor: '#07070b',
    show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.on('maximize', () => win.webContents.send('win:state', { maximized: true }));
  win.on('unmaximize', () => win.webContents.send('win:state', { maximized: false }));
  win.on('enter-full-screen', () => win.webContents.send('win:state', { fullscreen: true }));
  win.on('leave-full-screen', () => win.webContents.send('win:state', { fullscreen: false }));
  // Open external links in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

// ---------- OAuth (PKCE) ----------
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

let pendingServer = null;

function loginPage(title, msg) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
  <style>body{margin:0;height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 30% 20%,#3b1d6e,#07070b 60%);color:#fff;font-family:Segoe UI,system-ui,sans-serif}
  .c{padding:40px 56px;border-radius:28px;background:rgba(255,255,255,.08);backdrop-filter:blur(30px);border:1px solid rgba(255,255,255,.12);text-align:center}
  h1{font-weight:600;margin:0 0 8px}p{opacity:.7;margin:0}</style></head>
  <body><div class="c"><h1>${title}</h1><p>${msg}</p></div></body></html>`;
}

async function tokenRequest(params) {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || 'Token request failed');
  return data;
}

function saveTokens(data) {
  const store = readStore();
  return writeStore({
    accessToken: data.access_token,
    refreshToken: data.refresh_token || store.refreshToken,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
    scope: data.scope || store.scope || ''
  });
}

ipcMain.handle('auth:login', async (_e, clientId) => {
  clientId = String(clientId || '').trim();
  if (!/^[a-f0-9]{32}$/i.test(clientId)) throw new Error('That does not look like a Spotify Client ID (32 letters/numbers).');
  writeStore({ clientId });

  const verifier = b64url(crypto.randomBytes(64));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  if (pendingServer) { try { pendingServer.close(); } catch {} pendingServer = null; }

  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, REDIRECT_URI);
      if (url.pathname !== '/callback') { res.writeHead(404); return res.end(); }
      const code = url.searchParams.get('code');
      const err = url.searchParams.get('error');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (err || url.searchParams.get('state') !== state || !code) {
        res.end(loginPage('Login cancelled', 'You can close this tab and try again in Halo Music.'));
        server.close(); pendingServer = null;
        return reject(new Error(err || 'Login failed'));
      }
      try {
        const data = await tokenRequest({
          grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI,
          client_id: clientId, code_verifier: verifier
        });
        saveTokens(data);
        res.end(loginPage('Connected ✓', 'Spotify is linked. You can close this tab and go back to Halo Music.'));
        if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
        resolve(true);
      } catch (e) {
        res.end(loginPage('Something went wrong', e.message));
        reject(e);
      } finally {
        server.close(); pendingServer = null;
      }
    });
    server.on('error', (e) => reject(new Error(`Could not open port ${REDIRECT_PORT} for the login callback: ${e.message}`)));
    server.listen(REDIRECT_PORT, '127.0.0.1', () => {
      pendingServer = server;
      const auth = new URL('https://accounts.spotify.com/authorize');
      auth.search = new URLSearchParams({
        response_type: 'code', client_id: clientId, scope: SCOPES, redirect_uri: REDIRECT_URI,
        code_challenge_method: 'S256', code_challenge: challenge, state
      }).toString();
      shell.openExternal(auth.toString());
    });
    setTimeout(() => { if (pendingServer === server) { server.close(); pendingServer = null; reject(new Error('Login timed out.')); } }, 5 * 60 * 1000);
  });
});

let refreshing = null;
ipcMain.handle('auth:token', async () => {
  const s = readStore();
  if (!s.refreshToken || !s.clientId) return null;
  if (s.accessToken && Date.now() < s.expiresAt) return s.accessToken;
  if (!refreshing) {
    refreshing = tokenRequest({ grant_type: 'refresh_token', refresh_token: s.refreshToken, client_id: s.clientId })
      .then((d) => saveTokens(d).accessToken)
      .catch((e) => { writeStore({ accessToken: null, refreshToken: null }); throw e; })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
});

ipcMain.handle('auth:info', () => {
  const s = readStore();
  return { clientId: s.clientId || '', loggedIn: !!s.refreshToken, redirectUri: REDIRECT_URI, scope: s.scope || '', drm: drmStatus };
});
ipcMain.handle('auth:logout', () => { writeStore({ accessToken: null, refreshToken: null, expiresAt: 0 }); return true; });

// ---------- Settings persistence ----------
ipcMain.handle('settings:get', () => readStore().settings || {});
ipcMain.handle('settings:set', (_e, settings) => { writeStore({ settings }); return true; });

// ---------- Lyrics (LRCLIB, free & open) ----------
const lyricCache = new Map();
ipcMain.handle('lyrics:get', async (_e, { title, artist, album, duration }) => {
  const key = `${title}|${artist}`;
  if (lyricCache.has(key)) return lyricCache.get(key);
  const headers = { 'User-Agent': 'HaloMusic/1.0 (desktop player)' };
  let result = null;
  try {
    const q = new URLSearchParams({ track_name: title, artist_name: artist, album_name: album || '', duration: String(Math.round(duration / 1000)) });
    let r = await fetch(`https://lrclib.net/api/get?${q}`, { headers });
    if (r.ok) result = await r.json();
    if (!result || (!result.syncedLyrics && !result.plainLyrics)) {
      r = await fetch(`https://lrclib.net/api/search?${new URLSearchParams({ track_name: title, artist_name: artist })}`, { headers });
      if (r.ok) {
        const list = await r.json();
        result = list.find((x) => x.syncedLyrics) || list[0] || null;
      }
    }
  } catch { result = null; }
  const out = result ? { synced: result.syncedLyrics || null, plain: result.plainLyrics || null } : null;
  lyricCache.set(key, out);
  return out;
});

// ---------- Music videos (YouTube search, no API key needed) ----------
const videoCache = new Map();
ipcMain.handle('video:search', async (_e, { title, artist }) => {
  const q = `${artist} ${title} official music video`;
  if (videoCache.has(q)) return videoCache.get(q);
  let ids = [];
  try {
    const r = await fetch(`https://www.youtube.com/results?${new URLSearchParams({ search_query: q, sp: 'EgIQAQ==' })}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
        Cookie: 'CONSENT=YES+1; SOCS=CAI'
      }
    });
    const html = await r.text();
    const seen = new Set();
    // Each result with its length and title, so the window can pick the cut that matches the song.
    const parts = html.split('"videoRenderer":{"videoId":"').slice(1);
    for (const part of parts) {
      const id = part.slice(0, 11);
      if (!/^[\w-]{11}$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      const len = /"lengthText":\{[^}]*?"simpleText":"([\d:]+)"/.exec(part.slice(0, 6000))?.[1];
      const dur = len ? len.split(':').reduce((t, x) => t * 60 + Number(x), 0) : null;
      const title = /"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/.exec(part.slice(0, 6000))?.[1] || '';
      ids.push({ id, dur, title });
      if (ids.length >= 10) break;
    }
    if (!ids.length) for (const m of html.matchAll(/"videoId":"([\w-]{11})"/g)) { if (!seen.has(m[1])) { seen.add(m[1]); ids.push({ id: m[1], dur: null, title: '' }); } if (ids.length >= 6) break; }
  } catch { ids = []; }
  videoCache.set(q, ids);
  return ids;
});

// ---------- Fallback: start the Spotify app hidden in the background ----------
// Still frames from a music video (start, 25%, 50%, 75%), as data URLs so the window can read
// their colors for the glowing border.
// The screen id the beat-reactive border listens through (Windows system-audio loopback).
// Nothing is recorded or sent anywhere: the renderer only reads the bass level live.
ipcMain.handle('audio:source', async () => {
  try { const s = await electron.desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }); return s[0]?.id || null; } catch { return null; }
});
ipcMain.handle('video:frames', async (_e, id) => {
  if (!/^[\w-]{6,20}$/.test(id || '')) return [];
  const one = async (n) => {
    try {
      const r = await fetch(`https://i.ytimg.com/vi/${id}/${n}.jpg`);
      if (!r.ok) return null;
      return `data:image/jpeg;base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`;
    } catch { return null; }
  };
  return Promise.all(['mqdefault', '1', '2', '3'].map(one));
});
ipcMain.handle('spotify:launch', async () => {
  const candidates = [
    process.env.APPDATA && path.join(process.env.APPDATA, 'Spotify', 'Spotify.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'Spotify.exe')
  ].filter(Boolean);
  for (const exe of candidates) {
    if (fs.existsSync(exe)) {
      try { spawn(exe, ['--minimized'], { detached: true, stdio: 'ignore' }).unref(); return 'started'; } catch {}
    }
  }
  try { await shell.openExternal('spotify:'); return 'uri'; } catch { return 'missing'; }
});

// ---------- Window controls ----------
ipcMain.on('win:minimize', () => win && win.minimize());
ipcMain.on('win:maximize', () => { if (!win) return; win.isMaximized() ? win.unmaximize() : win.maximize(); });
ipcMain.on('win:fullscreen', () => win && win.setFullScreen(!win.isFullScreen()));
ipcMain.on('win:close', () => win && win.close());
ipcMain.on('open:external', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  app.whenReady().then(async () => {
    // YouTube refuses embedded playback (error 153) without a Referer, and pages loaded from
    // a local file don't send one. Give the embed requests a normal web Referer.
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: ['https://www.youtube-nocookie.com/*', 'https://www.youtube.com/*'] },
      (details, cb) => {
        const h = details.requestHeaders;
        if (!h.Referer && !h.referer) h.Referer = 'https://halo-music.app/';
        cb({ requestHeaders: h });
      }
    );
    // castlabs Electron fetches the Widevine module that Spotify's protected audio needs.
    // Don't let a slow or failed download stop the app from opening.
    if (electron.components) {
      try {
        await Promise.race([electron.components.whenReady(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000))]);
        drmStatus = 'ready';
      } catch (e) { drmStatus = 'unavailable'; console.warn('Widevine not ready:', e.message); }
    }
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
