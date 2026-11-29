import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Build on Windows x64.');
const desktop = path.dirname(fileURLToPath(import.meta.url));
const repo = path.dirname(desktop);
const frontend = path.join(repo, 'frontend');
const release = path.join(desktop, 'release');
const runtime = path.join(desktop, 'node_modules/electron');
function run(exe, args, cwd) {
  execFileSync(exe, args, { cwd, stdio: 'inherit', windowsHide: true });
}
run(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit'], frontend);
run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--mode', 'desktop'], frontend);
run('powershell.exe', ['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(desktop,'native/build.ps1')], desktop);
if (!fs.existsSync(path.join(runtime,'dist/electron.exe'))) {
  run(process.execPath, [path.join(runtime,'install.js')], desktop);
}
const stage = fs.mkdtempSync(path.join(release, 'pack-'));
const product = path.join(stage,'EndfieldPuzzler');
const appDir = path.join(product,'resources/app');
const archive = 'EndfieldPuzzler-win-x64.zip';
try {
  fs.cpSync(path.join(runtime,'dist'),product,{recursive:true});
  fs.renameSync(path.join(product,'electron.exe'),path.join(product,'EndfieldPuzzler.exe'));
  fs.mkdirSync(appDir,{recursive:true});
  for (const name of ['package.json','main.cjs','assets.cjs','settings.html','settings.css','settings.js','settings-preload.cjs','worker-preload.cjs']) {
    fs.copyFileSync(path.join(desktop,name),path.join(appDir,name));
  }
  fs.copyFileSync(path.join(release,'native/WindowCapture.exe'),path.join(appDir,'WindowCapture.exe'));
  fs.cpSync(path.join(frontend,'dist-desktop'),path.join(appDir,'ui'),{recursive:true});
  fs.copyFileSync(path.join(repo,'LICENSE'),path.join(product,'LICENSE-EndfieldPuzzler.txt'));
  fs.copyFileSync(path.join(desktop,'README.md'),path.join(product,'README.ko.md'));
  // Bundle corresponding source and build inputs alongside the AGPL executable.
  const source = path.join(product,'source');
  fs.mkdirSync(source);
  for (const name of ['LICENSE','README.md','README_EN.md','.gitignore','.gitattributes']) {
    fs.copyFileSync(path.join(repo,name),path.join(source,name));
  }
  const inputs = {
    frontend: ['src','public','locale','scripts/test-parsers.ts','package.json','pnpm-lock.yaml','.npmrc',
      'desktop.html','index.html','tsconfig.json','vite.config.ts','postcss.config.js','tailwind.config.js','eslint.config.js'],
    desktop: ['package.json','package-lock.json','package.mjs','README.md','main.cjs','assets.cjs','settings.html',
      'settings.css','settings.js','settings-preload.cjs','worker-preload.cjs','native','test']
  };
  for (const [dir, names] of Object.entries(inputs)) {
    for (const name of names) {
      fs.cpSync(path.join(repo,dir,name),path.join(source,dir,name),{recursive:true});
    }
  }
  run('tar.exe',['-a','-cf',archive,'EndfieldPuzzler'],stage);
  fs.renameSync(path.join(stage,archive),path.join(release,archive));
  console.log(path.join(release,archive));
} finally {
  if (path.dirname(stage) !== release || !path.basename(stage).startsWith('pack-')) throw Error('Unexpected stage path');
  fs.rmSync(stage,{recursive:true,force:true});
}
