// castlabs Electron ships a Widevine VMP signature next to electron.exe. electron-builder
// renames the exe to "<productName>.exe", so the signature must be renamed to match.
const fs = require('fs');
const path = require('path');
exports.default = async (ctx) => {
  if (ctx.electronPlatformName !== 'win32') return;
  const dir = ctx.appOutDir;
  const from = path.join(dir, 'electron.exe.sig');
  const to = path.join(dir, `${ctx.packager.appInfo.productFilename}.exe.sig`);
  if (fs.existsSync(from)) fs.renameSync(from, to);
};
