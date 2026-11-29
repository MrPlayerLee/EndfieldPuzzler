/* Run with Electron. With no filename, exercise the exact HWND capture helper.
   The frame stays in memory. An optional local PNG exercises offline inference. */
const { app, BrowserWindow, ipcMain, nativeImage, protocol, session } = require('electron');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const root = path.join(__dirname, '..');
const appRoot = process.env.PUZZLER_TEST_APP || root;
const { registerScheme, serveAssets } = require(path.join(appRoot, 'assets.cjs'));
registerScheme();
app.on('window-all-closed', () => {});
let child;
let worker;
function finish(code, detail) {
  console.log(JSON.stringify(detail));
  child?.kill();
  app.exit(code);
}
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*','https://*/*'] }, (_request, reply) => reply({cancel:true}));
  serveAssets(process.env.PUZZLER_TEST_APP ? path.join(appRoot,'ui') : path.resolve(root,'../frontend/dist-desktop'));
  worker = new BrowserWindow({ show: false, webPreferences: { preload: path.join(appRoot,'worker-preload.cjs'), sandbox: true } });
  await worker.loadURL('puzzler://local/desktop.html');
  const input = process.argv[2];
  let frame;
  if (input) {
    const image = nativeImage.createFromBuffer(fs.readFileSync(input));
    const rgba = image.toBitmap();
    for (let i=0; i<rgba.length; i+=4) [rgba[i],rgba[i+2]] = [rgba[i+2],rgba[i]];
    frame = { ...image.getSize(), rgba };
  } else {
    child = spawn(process.env.PUZZLER_TEST_APP ? path.join(appRoot,'WindowCapture.exe') : path.join(root,'release/native/WindowCapture.exe'), [], { windowsHide:true });
    child.stderr.pipe(process.stderr);
    frame = await new Promise((resolve,reject) => {
      const parts = []; let bytes=0, width=0, height=0;
      child.on('error',reject);
      child.on('close', () => reject(Error('Target closed')));
      child.stdout.on('data', chunk => {
        parts.push(chunk); bytes+=chunk.length;
        if (!width && bytes>=8) { const h=Buffer.concat(parts,8); width=h.readUInt32LE(0); height=h.readUInt32LE(4); }
        if (width && bytes===8+width*height*4) resolve({width,height,rgba:Buffer.concat(parts).subarray(8)});
      });
    });
  }
  function infer(inputFrame) {
    return new Promise(resolve => {
      ipcMain.once('result', (_event,result) => resolve(result));
      worker.webContents.send('frame',inputFrame);
    });
  }
  const result = await infer(frame);
  if (result.error) return finish(2,result.error);
  assert.equal(result.rgba.length,frame.width*frame.height*4);
  assert(result.rgba.some((v,i) => i%4===3 && v));
  const blank = await infer({width:640,height:360,rgba:new Uint8Array(640*360*4)});
  assert(blank.error?.includes('읽지 못했습니다'));
  if (!process.env.PUZZLER_TEST_REFERENCE) return finish(0,'live-frame-solved-and-non-puzzle-rejected');
  function checkReference(guide, width) {
    const data=guide.rgba;
    const scale=width/1920;
    const rows=Array.from({length:4},(_,r)=>Array.from({length:4},(_,c)=>{
      const x=Math.round((776+(c+.25)*92)*scale), y=Math.round((356+(r+.25)*92)*scale);
      const off=(y*width+x)*4;
      if (!data[off+3]) return '.';
      const rgb=[data[off],data[off+1],data[off+2]];
      return ['R','G','B'][rgb.indexOf(Math.max(...rgb))];
    }).join(''));
    const slots=guide.hits.filter(([l])=>l>1500*scale);
    const expected=slots.length===2 ? ['RR..','RR..','..BB','..BB'] : ['.R..','RRG.','.BGG','.BB.'];
    assert.deepEqual(rows,expected);
    slots.forEach((box,i)=>{
      const l=1550+(i%2)*159, t=179+Math.floor(i/2)*159;
      [l,t,l+144,t+144].forEach((v,j)=>assert(Math.abs(box[j]-v*scale)<7*scale,
        'slot '+i+' dimensions '+box));
    });
    return rows;
  }
  const cells=checkReference(result,frame.width);
  function swap(bytes) {
    const out=Buffer.from(bytes);
    for(let i=0;i<out.length;i+=4) [out[i],out[i+2]]=[out[i+2],out[i]];
    return out;
  }
  const screenshot=nativeImage.createFromBitmap(swap(frame.rgba),{width:frame.width,height:frame.height});
  const resized=screenshot.resize({width:2560,height:1440,quality:'best'});
  const scaled=await infer({width:2560,height:1440,rgba:swap(resized.toBitmap())});
  assert(!scaled.error,scaled.error);
  checkReference(scaled,2560);
  // Send an in-memory file through the original web uploader and manually
  // change the grid size. Neither the fixture nor the frame is written to disk.
  worker.destroy();
  protocol.unhandle('puzzler');
  serveAssets(path.resolve(root,'../frontend/dist'));
  const web = new BrowserWindow({show:false});
  await web.loadURL('puzzler://local/index.html');
  const png=screenshot.toPNG().toString('base64');
  await web.webContents.executeJavaScript(`(async () => {
    const blob = await (await fetch('data:image/png;base64,${png}')).blob();
    const files = new DataTransfer();
    files.items.add(new File([blob],'game.png',{type:'image/png'}));
    const picker=document.querySelector('input[type=file]');
    picker.files=files.files;
    picker.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await web.webContents.executeJavaScript(`new Promise((resolve,reject)=>{
    const check=setInterval(()=>{
      if (document.querySelector('.solution-panel')) { clearInterval(check); resolve(true); }
      else if (document.querySelector('.error-panel')) { clearInterval(check); reject(Error('web solve failed')); }
    },80);
  })`);
  const edited=await web.webContents.executeJavaScript(`(async ()=>{
    const field=document.querySelector('input[type=number]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'5');
    field.dispatchEvent(new Event('input',{bubbles:true}));
    await new Promise(r=>setTimeout(r,75));
    return field.value==='5' && !document.querySelector('.solution-panel');
  })()`);
  assert(edited);
  finish(0,{live:[frame.width,frame.height],scaled:[2560,1440],cells,
    nonPuzzleRejected:true,webUploadSolveEdit:true});
}).catch(err => finish(1,String(err)));
setTimeout(()=>finish(1,'Timed out'),45000).unref();
