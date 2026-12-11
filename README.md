# Halo Music

A desktop music player for Windows that connects to your Spotify account. It has a blurred album-art background, a large clock, a 3D cover flow, a glass player bar, search, artist pages and full-screen word-by-word lyrics.

## First-time setup (about a minute)

1. Double-click **HaloMusic-Portable.exe**. Windows SmartScreen may say "Windows protected your PC" because the app isn't code-signed. Click **More info → Run anyway**.
2. Go to <https://developer.spotify.com/dashboard>, sign in and click **Create app**.
   - Name and description: anything you like.
   - **Redirect URI:** `http://127.0.0.1:8888/callback` (it must match exactly).
   - Tick **Web API**, agree and save.
3. Open the app's **Settings**, copy the **Client ID**, paste it into Halo Music and click **Connect**.
4. Your browser opens. Approve access, and you're in.

You only do this once. The app remembers your login.

## How playback works

Halo plays music **by itself**. You don't need to open the Spotify app. It shows up in Spotify's device list as **"Halo Music"**.

- If you used Halo before this version, click **Reconnect** on the banner at the top once. Spotify needs one extra permission for in-app playback.
- The first time it starts, Halo downloads a small audio module (Widevine) that Spotify's protected music needs. This takes a few seconds.
- If the built-in player can't start on your PC, Halo starts the Spotify app **minimized in the background** and plays through it instead. **Settings → Playback → Play inside Halo** shows which one is in use.
- Spotify only allows play, pause, skip, seek and volume control for **Premium** accounts.
- Lyrics come from LRCLIB, a free, open lyrics database. Some songs have no synced lyrics.

## Shortcuts

| Key | Action |
| --- | --- |
| Space | Play / pause |
| Shift + ← / → | Previous / next track |
| ← / → (or the ⟲10 / 10⟳ buttons) | Seek 10 seconds |
| ↑ / ↓ | Volume |
| Ctrl+K, `/`, or just start typing | Search |
| L | Lyrics |
| F | Fullscreen |
| , | Settings |
| M | Mute |
| Ctrl+Shift+D | Showcase mode: a 30-second tour of every lyric style on the song you're playing, labelled at the top, for screen recordings (start one with Win + Alt + R first). Esc stops it. Also in Settings → Lyrics |
| [ / ] | Move this song's music video earlier / later by half a second (Shift for 2 seconds). Halo remembers it per song |
| Scroll over the covers | Browse; stop on one for 2 seconds to play it |
| Tab / Shift+Tab | Move between controls (every button, list row, cover, slider and setting works with the keyboard) |
| ← / → on a focused cover | Browse the covers; Enter plays the centred one |
| Esc | Close lyrics, search, the device menu or Settings |

**Lyric styles** (Settings → Lyrics → Style): Word, Lines, Highlight, Pop, Page, Boxed and Messages. Lyrics show up exactly when they are sung, and words follow the song's own pace: fast lines run fast, slow held lines wait (word-timed lyrics are used exactly when available).

**Glowing border**: a thick wave of light rolls around the window edge while music plays, in the music video's colours (or the artwork's). It pulses on the beat: Halo listens to your PC's sound output to find the bass hits (nothing is recorded or sent anywhere; turn off **Border pulses to the beat** to stop it). Turn it off, or stop it following the video, in Settings → Display.

**Now-playing view**: 3 seconds after you stop scrolling while a song plays, only the playing cover stays, on the left, and the lyrics fill the right side. Scroll to bring the whole cover flow back.

**Lyric styles**: Word (the default) keeps the music video behind everything. The other styles turn the video off and fill the right side with their own animated scene; Boxed and Highlight fill the whole window behind the cover.

- **Boxed**: kinetic type. A cursor types the line into boxes, words get thrown around, one giant word bobs on a dark slab, a word spins between I-beams, and rows stack up.
- **Highlight**: a row of words grows with a box on the word being sung, then a spinning ring, letters that close up, a popping disc, a crossed band and a moving grid. The next line waits at the bottom.
- **Messages**: a phone on swinging blue stripes; the camera tilts and pushes in as the lyrics arrive as chat bubbles.

**Play in Halo**: Spotify only streams into apps with a production Widevine signature. Without it, Halo shows a message instead of opening the Spotify app. To play through the Spotify app, turn Play in Halo off.

## Building from source

```
npm install
npm start          # run it
npm run dist:win   # build dist/HaloMusic-Portable.exe
```
