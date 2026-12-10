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

Halo is a remote control for Spotify, like the "Connect" menu in Spotify itself. Keep the **Spotify app open** on your PC, phone or a speaker. Halo shows what's playing and controls it. Click the green Spotify button at the left of the player bar to choose which device plays.

- Spotify allows play, pause, skip, seek and volume control only for **Premium** accounts.
- Lyrics come from LRCLIB, a free, open lyrics database. Some songs have no synced lyrics.

## Shortcuts

| Key | Action |
| --- | --- |
| Space | Play / pause |
| Shift + ← / → | Previous / next track |
| ← / → | Seek 10 seconds |
| ↑ / ↓ | Volume |
| Ctrl+K, `/`, or just start typing | Search |
| L | Lyrics |
| F | Fullscreen |
| , | Settings |
| M | Mute |
| Scroll over the covers | Browse the cover flow |

## Building from source

```
npm install
npm start          # run it
npm run dist:win   # build dist/HaloMusic-Portable.exe
```
