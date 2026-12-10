// castlabs Electron ships a Widevine VMP signature next to electron.exe. electron-builder
// renames the exe to "<productName>.exe", so the signature must be renamed to match.
// That shipped signature is for development only, and Spotify refuses to stream to it. When
// castlabs EVS credentials are present (EVS_ACCOUNT_NAME and EVS_PASSWD, e.g. as GitHub secrets),
// the package is re-signed with a production (streaming) signature and checked.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

exports.default = async (ctx) => {
  if (ctx.electronPlatformName !== 'win32') return;
  const dir = ctx.appOutDir;
  const from = path.join(dir, 'electron.exe.sig');
  const to = path.join(dir, `${ctx.packager.appInfo.productFilename}.exe.sig`);
  if (fs.existsSync(from)) fs.renameSync(from, to);

  if (!process.env.EVS_ACCOUNT_NAME || !process.env.EVS_PASSWD) {
    if (process.env.CI) throw new Error('EVS_ACCOUNT_NAME / EVS_PASSWD secrets are missing: cannot sign for Widevine');
    console.log('  • Widevine VMP: no EVS credentials, keeping the development signature');
    return;
  }
  const py = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const run = (args) => execFileSync(py, ['-m', 'castlabs_evs.vmp', '-n', ...args], { stdio: 'inherit', env: { ...process.env, EVS_NO_ASK: '1' } });
  console.log('  • Widevine VMP: signing with castlabs EVS (production, streaming)');
  run(['sign-pkg', '-f', dir]);
  run(['verify-pkg', dir]); // fails the build if the signature isn't valid
};
