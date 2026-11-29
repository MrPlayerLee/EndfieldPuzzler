let recording = null;
let state;
function record(action) {
  recording = action;
  window.puzzler.recording(!!action);
  draw();
}
const controls = ['solve', 'hide'];
const names = { ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down' };
function draw() {
  for (const action of controls) {
    const button = document.getElementById(action);
    button.classList.toggle('recording', recording === action);
    button.textContent = recording === action ? '키 조합 입력…' : state.settings[action]?.replace('Control','Ctrl') || '단축키 지정';
  }
  document.querySelector('#key-warning').textContent = state.keyWarning || '';
  document.querySelector('output').textContent = state.message === state.keyWarning ? '' : state.message;
}
for (const action of controls) {
  const button = document.getElementById(action);
  button.onclick = () => record(action);
  button.onblur = () => record(null);
  button.onkeydown = async e => {
    if (recording !== action) return;
    e.preventDefault();
    if (e.repeat || ['Control','Shift','Meta','Alt'].includes(e.key)) return;
    const key = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit[0-9]$/.test(e.code)
      ? e.code.slice(5) : names[e.key] ?? e.key;
    const combo = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super', key].filter(Boolean).join('+');
    record(null);
    if (!/^(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Tab|Enter|Escape|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right)$/.test(key)) {
      state.message = '지원하지 않는 키입니다. 문자·숫자·기능 키 또는 방향 키를 사용하세요.';
    } else await window.puzzler.bind(action,combo);
    draw();
  };
}
window.puzzler.recorded(async key => {
  if (!recording) return;
  const action = recording;
  record(null);
  await window.puzzler.bind(action,key);
});
document.querySelectorAll('[data-clear]').forEach(b => b.onclick = () => window.puzzler.bind(b.dataset.clear,''));
document.querySelector('#manual').onsubmit = e => {
  e.preventDefault();
  const form=new FormData(e.currentTarget);
  const parts=String(form.get('key')).trim().toLowerCase().split(/\s*\+\s*/);
  const last=parts.pop();
  const mods={ctrl:'Control',control:'Control',alt:'Alt',shift:'Shift',win:'Super',super:'Super'};
  const named=['Space','Tab','Enter','Escape','Backspace','Delete','Insert','Home','End','PageUp','PageDown','Up','Down','Left','Right'];
  const modifiers=parts.map(k=>mods[k] || '?');
  const order=['Control','Alt','Shift','Super'];
  const key=named.find(k=>k.toLowerCase()===last) || last.toUpperCase();
  window.puzzler.bind(form.get('action'),[...modifiers.sort((a,b)=>order.indexOf(a)-order.indexOf(b)),key].join('+'));
};
window.puzzler.changed(next => { state = next; draw(); });
window.puzzler.state().then(next => { state = next; draw(); });
