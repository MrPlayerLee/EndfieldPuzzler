/* Integration check against an extracted package. The real Windows shortcuts
   are registered. Invoke their registered callbacks without sending game input. */
const { app, BrowserWindow, globalShortcut, screen } = require('electron');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const packed = process.env.PUZZLER_TEST_APP;
if (!packed) throw Error('Set PUZZLER_TEST_APP to the extracted resources/app directory.');
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'endfield-qa-'));
app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'hotkeys.json'),JSON.stringify({ solve:'Control+Alt+F14',hide:'' }));
const callbacks = new Map();
const register = globalShortcut.register.bind(globalShortcut);
globalShortcut.register = (key,action) => {
  const ok = register(key,action);
  if (ok) callbacks.set(key,action);
  return ok;
};
function windowInfo(mode, handle) {
  const args = ['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'window-state.ps1'),'-Mode',mode];
  if (handle) args.push('-Handle',String(handle));
  return execFileSync('powershell.exe',args,{encoding:'utf8',windowsHide:true}).trim();
}
require(path.join(packed,'main.cjs'));
async function wait(check, limit=20000) {
  const end = Date.now()+limit;
  while (Date.now()<end) {
    const value=await check();
    if (value) return value;
    await new Promise(r=>setTimeout(r,80));
  }
  throw Error('Timed out');
}
app.whenReady().then(async () => {
  const panel = await wait(()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('settings.html')));
  const evaluate = js => panel.webContents.executeJavaScript(js);
  await wait(()=>evaluate("document.querySelector('#solve')?.textContent"));
  const bind = (action,key) => evaluate('window.puzzler.bind('+JSON.stringify(action)+','+JSON.stringify(key)+')');
  const state = ()=>evaluate('window.puzzler.state()');
  assert.deepEqual((await state()).settings,{ solve:'Control+Alt+F14',hide:'' });
  assert(globalShortcut.isRegistered('Control+Alt+F14'));
  // An independent process owns this OS shortcut. Entering it as text also
  // works when Windows routes the physical chord to that other process.
  const holder = spawn('powershell.exe',['-NoProfile','-Command',`
    Add-Type -Name Keys -Namespace QA -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool RegisterHotKey(System.IntPtr window,int id,uint mods,uint key);
'@
    if (![QA.Keys]::RegisterHotKey([IntPtr]::Zero,1,3,0x83)) { exit 1 }
    [Console]::WriteLine('reserved')
    [void][Console]::ReadLine()`],{windowsHide:true});
  try {
    await new Promise((resolve,reject)=>{
      holder.stdout.once('data',resolve); holder.once('error',reject);
      holder.once('exit',()=>reject(Error('External shortcut could not be reserved')));
    });
    await evaluate("document.querySelector('#manual input').value='Ctrl+Alt+F20';document.querySelector('#manual').requestSubmit()");
    await wait(()=>evaluate("document.querySelector('[role=alert]').textContent.includes('이미 사용 중')"));
    assert.equal((await state()).settings.solve,'Control+Alt+F14');
    assert(globalShortcut.isRegistered('Control+Alt+F14'));
  } finally { holder.stdin.end('\n'); }
  await bind('solve','Control+Shift+F9');
  await bind('hide','Control+Shift+F10');
  assert(globalShortcut.isRegistered('Control+Shift+F9'));
  await bind('solve','Control+Shift+F10');
  assert.equal((await state()).settings.solve,'Control+Shift+F9');
  await bind('hide','');
  assert(!globalShortcut.isRegistered('Control+Shift+F10'));
  await bind('hide','Control+Shift+F10');
  assert.equal(JSON.parse(fs.readFileSync(path.join(profile,'hotkeys.json'))).hide,'Control+Shift+F10');
  if (process.env.PUZZLER_TEST_SETTINGS_ONLY === '1') {
    console.log('OS shortcut collision, visible warning, recovery, deletion and saved settings OK');
    return;
  }
  const solve=callbacks.get('Control+Shift+F9'), hide=callbacks.get('Control+Shift+F10');
  solve();
  await new Promise(r=>setTimeout(r,200));
  hide();
  await new Promise(r=>setTimeout(r,250));
  assert((await state()).message.includes('숨겼'));
  if (process.env.PUZZLER_TEST_OVERLAY === '1') {
    const bounds = screen.screenToDipRect(null,JSON.parse(windowInfo('bounds')));
    panel.setPosition(Math.round(bounds.x + bounds.width/2 - 240),Math.round(bounds.y + bounds.height/2 - 190));
    panel.setAlwaysOnTop(true);
    panel.show();
  }
  solve(); solve();
  let last;
  try {
    await wait(async () => {
      last=(await state()).message;
      return last.includes('풀이 완료') || last.includes('표시했습니다');
    });
    if (process.env.PUZZLER_TEST_OVERLAY === '1') {
      await wait(async () => {
        last=(await state()).message;
        return last.includes('표시했습니다');
      },10000);
      console.log(windowInfo('inspect',panel.getNativeWindowHandle().readBigUInt64LE()));
    }
    hide();
    assert((await state()).message.includes('숨겼'));
    console.log('packaged-settings-hotkeys-conflict-delete-persistence-cancel-resolve-ok');
  } catch(err) { throw Error(last + ' / ' + err.message); }
}).then(()=>app.exit(0)).catch(e=>{ console.error(String(e));app.exit(1); });
