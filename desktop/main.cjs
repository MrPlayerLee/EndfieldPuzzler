const { app, BrowserWindow, ipcMain, globalShortcut, Menu } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { registerScheme, serveAssets } = require('./assets.cjs');

registerScheme();
const defaults = { solve: 'Control+Alt+S', hide: 'Control+Alt+H' };
const errors = {
  target: 'Endfield.exe의 제목이 Endfield인 게임 창을 하나 열어 주세요.',
  unavailable: '게임 창이 최소화되었거나 위치를 확인할 수 없습니다.',
  unsupported: '이 Windows 환경에서는 게임 창 캡처를 지원하지 않습니다.',
  frame: '게임 창의 프레임을 받지 못했습니다.',
  geometry: '게임 창 크기가 변경되었습니다. 다시 시도하세요.',
  overlay: '게임 창에 안내를 표시하지 못했습니다.'
};
let settings, panel, job, lastStatus = '게임에서 풀이 단축키를 누르세요.';
let retiring = Promise.resolve();
const configFile = () => path.join(app.getPath('userData'), 'hotkeys.json');

function status(message) {
  lastStatus = message;
  if (panel && !panel.isDestroyed()) panel.webContents.send('changed', { settings, message, keyWarning });
}
function cancel() {
  const old = job;
  job = null;
  if (old) {
    clearTimeout(old.timer);
    if (old.child) {
      old.child.kill();
      retiring = old.closed;
    }
    if (old.worker && !old.worker.isDestroyed()) old.worker.destroy();
  }
  return retiring;
}
function hide() {
  cancel();
  status('안내를 숨겼습니다.');
}
function fail(current, message) {
  if (job !== current) return;
  cancel();
  status(message);
}
async function solve() {
  const closed = cancel();
  const current = { chunks: [], bytes: 0 };
  job = current;
  status('게임 창을 찾고 있습니다…');
  try {
    await closed;
    if (job !== current) return;
    const child = spawn(path.join(__dirname, 'WindowCapture.exe'), [], { windowsHide: true, stdio: 'pipe' });
    current.child = child;
    current.closed = new Promise(resolve => child.once('close', resolve));
    child.on('error', () => fail(current, '창 캡처 프로그램을 시작할 수 없습니다.'));
    child.stdin.on('error', () => fail(current, '게임 창 연결이 종료되었습니다.'));
    let diagnostic = '';
    child.stderr.setEncoding('utf8').on('data', data => {
      diagnostic = (diagnostic + data).slice(-512);
      if (diagnostic.trim() === 'shown' && job === current) status('게임 창에 배치를 표시했습니다.');
    });
    child.once('close', code => {
      if (job !== current) return;
      const key = diagnostic.trim().split(/\r?\n/).at(-1);
      const overlayError = /^(CreateWindowEx|CreateDIBSection|UpdateLayeredWindow|SetWindowRgn|Show overlay)/.test(key);
      fail(current, code === 0 ? '게임 창이 변경되어 안내를 닫았습니다.'
        : overlayError ? errors.overlay : errors[key] ?? '게임 창을 캡처할 수 없습니다. 창 모드 또는 테두리 없는 전체화면에서 다시 시도하세요.');
    });
    current.timer = setTimeout(() => fail(current, '풀이 시간이 초과되었습니다. 다시 시도하세요.'), 45000);
    child.stdout.on('data', chunk => {
      if (job !== current || current.started) return;
      current.bytes += chunk.length;
      current.chunks.push(chunk);
      if (!current.expected && current.bytes >= 8) {
        const header = Buffer.concat(current.chunks, 8);
        current.width = header.readUInt32LE(0);
        current.height = header.readUInt32LE(4);
        current.expected = current.width * current.height * 4;
        if (!current.expected || current.expected > 160 * 1024 * 1024) return fail(current, '지원하지 않는 창 크기입니다.');
      }
      if (current.expected && current.bytes === current.expected + 8) {
        current.started = true;
        const rgba = Buffer.concat(current.chunks).subarray(8);
        current.chunks = [];
        runInference(current, rgba).catch(() => fail(current, '인식 화면을 불러올 수 없습니다.'));
      }
    });
  } catch { fail(current, '게임 창 연결을 시작할 수 없습니다.'); }
}
async function runInference(current, rgba) {
  status('격자와 부품을 인식하고 있습니다…');
  const worker = new BrowserWindow({ show: false, webPreferences: {
    preload: path.join(__dirname, 'worker-preload.cjs'), sandbox: true, backgroundThrottling: false
  } });
  current.worker = worker;
  worker.webContents.once('render-process-gone', () => fail(current, '인식 프로세스가 종료되었습니다.'));
  await worker.loadURL('puzzler://local/desktop.html');
  if (job === current) worker.webContents.send('frame', { width: current.width, height: current.height, rgba });
}
ipcMain.on('result', (event, result) => {
  const current = job;
  if (!current?.worker || event.sender !== current.worker.webContents) return;
  if (result.error) return fail(current, result.error);
  if (result.rgba?.byteLength !== current.expected) return fail(current, '안내 이미지의 크기가 잘못되었습니다.');
  clearTimeout(current.timer);
  current.worker.destroy();
  current.worker = null;
  status('풀이 완료 · 게임 창에 안내를 그리고 있습니다.');
  if (!Array.isArray(result.hits) || !result.hits.length || result.hits.length > 1024)
    return fail(current, '안내 영역을 만들 수 없습니다.');
  const layout = Buffer.alloc(4 + result.hits.length * 20);
  layout.writeInt32LE(result.hits.length);
  result.hits.forEach((rect,i) => rect.forEach((v,j) => layout.writeInt32LE(v,4+i*20+j*4)));
  current.child.stdin.write(Buffer.from(result.rgba.buffer, result.rgba.byteOffset, result.rgba.byteLength));
  current.child.stdin.write(layout);
});

const handlers = { solve, hide };
let recording = false;
let keyWarning = '';
ipcMain.on('recording', (event, enabled) => {
  if (event.sender === panel?.webContents) recording = enabled === true;
});
function registerKey(action, key) {
  try {
    return globalShortcut.register(key, () => {
      if (recording && panel?.isFocused()) panel.webContents.send('recorded', key);
      else handlers[action]();
    });
  } catch { return false; }
}
function warnKey(message) {
  keyWarning=message;
  status(message);
}
function validKey(key) {
  return typeof key === 'string' && (!key || /^(?:(?:Control|Alt|Shift|Super)\+)*(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Tab|Enter|Escape|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right)$/.test(key));
}
ipcMain.handle('state', event => {
  if (event.sender === panel.webContents) return { settings, message: lastStatus, keyWarning };
});
ipcMain.handle('bind', (event, action, key) => {
  if (event.sender !== panel.webContents || !Object.hasOwn(handlers, action)) return;
  if (!validKey(key)) return warnKey('지원하지 않는 키 조합입니다. 예: Ctrl+Alt+S 또는 F8');
  const old = settings[action];
  if (old === key && (!key || globalShortcut.isRegistered(key))) {
    keyWarning='';
    return status('현재 단축키입니다.');
  }
  const other = action === 'solve' ? 'hide' : 'solve';
  if (key && (key === settings[other] || !registerKey(action, key))) {
    return warnKey(key + ' 키는 이미 사용 중이거나 Windows에서 예약한 조합입니다. 다른 키를 선택하세요.');
  }
  const next = { ...settings, [action]: key };
  try {
    fs.writeFileSync(configFile() + '.tmp', JSON.stringify(next));
    fs.renameSync(configFile() + '.tmp', configFile());
  } catch {
    if (key) globalShortcut.unregister(key);
    return status('단축키 설정을 저장할 수 없습니다.');
  }
  if (old && old !== key) globalShortcut.unregister(old);
  settings = next;
  keyWarning='';
  status(key ? '단축키를 저장했습니다.' : '단축키를 삭제했습니다.');
});
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (panel) { panel.restore(); panel.show(); panel.focus(); } });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    serveAssets(path.join(__dirname, 'ui'));
    settings = { ...defaults };
    try {
      const saved = JSON.parse(fs.readFileSync(configFile(), 'utf8'));
      for (const action of Object.keys(handlers)) if (validKey(saved[action])) settings[action] = saved[action];
    } catch { /* First launch uses the defaults. */ }
    for (const [action, key] of Object.entries(settings)) {
      if (key && !registerKey(action, key)) {
        warnKey(key + ' 키는 이미 사용 중이어서 등록하지 못했습니다. 다른 조합을 설정하세요.');
        settings[action] = '';
      }
    }
    panel = new BrowserWindow({ width: 510, height: 420, minWidth: 450, minHeight: 380,
      backgroundColor: '#15191c', webPreferences: { preload: path.join(__dirname, 'settings-preload.cjs'), sandbox: true } });
    panel.on('closed', () => { panel = null; app.quit(); });
    await panel.loadFile(path.join(__dirname, 'settings.html'));
  });
  app.on('will-quit', () => { cancel(); globalShortcut.unregisterAll(); });
}
