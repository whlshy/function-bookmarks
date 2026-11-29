// 產生 README 橫幅的四個版本（1280×340），再用 Chrome headless 截圖成透明圓角 PNG。
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const dir = path.join(__dirname, 'out');
fs.mkdirSync(dir, { recursive: true });

const ICON = (id) => `<svg viewBox="0 0 128 128"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2A4F66"/><stop offset="1" stop-color="#132029"/></linearGradient></defs><rect x="4" y="4" width="120" height="120" rx="26" fill="url(#${id})"/><rect x="20" y="30" width="34" height="7" rx="3.5" fill="#5E7D8F"/><rect x="28" y="48" width="24" height="7" rx="3.5" fill="#5E7D8F"/><rect x="28" y="66" width="30" height="7" rx="3.5" fill="#5E7D8F"/><rect x="20" y="84" width="20" height="7" rx="3.5" fill="#5E7D8F"/><path d="M68 16h34a6 6 0 0 1 6 6v88l-23-15.5L62 110V22a6 6 0 0 1 6-6z" fill="#2BB5A0"/><path d="M95 36h-5.5a7.5 7.5 0 0 0-7.5 7.5V80M74 55h17" stroke="#fff" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`;
const STAR = (c) => `<svg class="star" viewBox="0 0 24 24"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8z" fill="${c}" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
const RIBBON = (c) => `<svg class="rib" viewBox="0 0 14 18"><path d="M2 1h10a1 1 0 0 1 1 1v15l-6-4-6 4V2a1 1 0 0 1 1-1z" fill="${c}"/></svg>`;
const CURSOR = `<svg class="cursor" viewBox="0 0 26 34"><path d="M2 2l20 18h-11l6 12-4 2-6-12-5 6z" fill="#fff" stroke="#0B141A" stroke-width="1.6" stroke-linejoin="round"/></svg>`;

const base = `
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;600;800&display=swap">
<style>
/* 橫幅：左右兩欄，一邊是畫面示意，一邊是名稱與一句話 */
:root{
 --bg1:#F7F9FA;--bg2:#EAF1F4;--dot:#CBD7DD;
 --ink:#15232C;--dim:#566873;--teal:#1C9C88;--line:#D5DFE4;
 --code:#FFFFFF;--codeInk:#3A4A54;--gut:#A3B2BA;--kw:#8A3FC7;--fn:#1F5FBF;--cm:#8A9AA3;
 --pop:#FFFFFF;--popLine:#D5DFE4;--hl:rgba(28,156,136,.12);
 --sans:"IBM Plex Sans",system-ui,sans-serif;--mono:"JetBrains Mono",Consolas,monospace}
.dark{--bg1:#22465B;--bg2:#101B23;--dot:#2A4352;--ink:#E7EEF2;--dim:#8FA6B3;--teal:#2BB5A0;--line:#23394A;
 --code:#0B141A;--codeInk:#B9C9D3;--gut:#3C5566;--kw:#C792EA;--fn:#82AAFF;--cm:#546E7A;--pop:#15232D;--popLine:#2C4657;--hl:rgba(43,181,160,.16)}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:transparent}
.card{width:1280px;height:340px;border-radius:18px;overflow:hidden;position:relative;color:var(--ink);font-family:var(--sans);
 background:radial-gradient(var(--dot) 1px,transparent 1.2px) 0 0/22px 22px,linear-gradient(120deg,var(--bg1),var(--bg2));
 border:1px solid var(--line);display:flex;align-items:center;gap:56px;padding:0 76px}
.dark{background:radial-gradient(var(--dot) 1px,transparent 1.2px) 0 0/22px 22px,radial-gradient(120% 160% at 100% 0%,#2A5168 0%,#1F3B4D 40%,#101B23 100%)}
.text{display:flex;flex-direction:column;gap:12px;min-width:0}
h1{margin:0;font:800 60px/1 var(--mono);letter-spacing:-1.5px;white-space:nowrap}
h1 span{color:var(--teal)}
.tag{margin:6px 0 0;font:500 25px/1.3 var(--sans)}
.meta{margin:0;font:400 18px/1.4 var(--sans);color:var(--dim)}
.meta b{font-weight:400;color:var(--teal);font-family:var(--mono);font-size:16.5px}
.ed{background:var(--code);border:1px solid var(--line);border-radius:12px;box-shadow:0 18px 44px rgba(20,40,52,.16);position:relative;flex:none}
.dark .ed{box-shadow:0 22px 60px rgba(0,0,0,.45)}
.lines{font:400 15.5px/27px var(--mono);color:var(--codeInk);padding:12px 0}
.l{display:flex;white-space:pre;padding-right:18px}
.g{width:46px;text-align:right;padding-right:14px;color:var(--gut);flex:none}
.m{width:22px;flex:none;display:flex;align-items:center;justify-content:center}
.k{color:var(--kw)}.f{color:var(--fn)}.c{color:var(--cm)}
.hl{background:var(--hl);outline:1px solid var(--teal);border-radius:3px}
.star{width:17px;height:17px}.rib{width:12px;height:15px}
.cursor{position:absolute;width:22px;height:29px}
.d h1{font-size:43px;letter-spacing:-1px}.d .tag{font-size:20px}.dl .lines{font-size:14px;line-height:25px}
.pop{position:absolute;background:var(--pop);border:1px solid var(--popLine);border-radius:9px;box-shadow:0 14px 34px rgba(20,40,52,.22);overflow:hidden;font-family:var(--sans)}
.pop .h{padding:9px 14px 7px;font:600 14.5px var(--mono)}
.pop .h small{display:block;font:400 12.5px var(--sans);color:var(--dim);margin-top:2px}
.pop .a{border-top:1px solid var(--popLine);padding:8px 14px;display:flex;align-items:center;gap:13px;color:var(--teal);font:600 14.5px var(--sans)}
.pop .a .star{width:16px;height:16px}
</style>`;

const title = `<h1>Function <span>Bookmarks</span></h1>`;
const tag = `<p class="tag">Bookmark functions and lines with your own names.</p>`;

const variants = {
  // A：最接近參考圖。圖示壓在一張程式碼卡上，右邊是字。
  A: `<div class="card">
  <div style="position:relative;width:300px;height:210px;flex:none">
   <div class="ed" style="position:absolute;left:0;top:18px;width:210px;height:172px;padding:22px 20px;display:flex;flex-direction:column;gap:15px">
    ${[150, 112, 132, 84, 120].map((w, i) => `<div style="height:11px;width:${w}px;margin-left:${i % 3 ? 16 : 0}px;border-radius:6px;background:${i === 1 ? 'var(--teal)' : 'var(--line)'};opacity:${i === 1 ? .9 : 1}"></div>`).join('')}
   </div>
   <div style="position:absolute;left:142px;top:0;width:158px;height:158px;filter:drop-shadow(0 16px 30px rgba(20,40,52,.28))">${ICON('ia')}</div>
   <div class="pop" style="left:120px;top:150px;width:178px"><div class="a" style="border:0">${STAR('var(--teal)')}Add bookmark</div></div>
  </div>
  <div class="text">${title}${tag}
   <p class="meta">Function bookmarks · Line bookmarks · Markdown notes · Stays put after <b>git pull</b></p></div>
 </div>`,

  // B：淺色。滑鼠移到函式上，提示框按星號。
  B: editorVariant(''),
  // C：深色，與社群預覽圖同色系。
  C: editorVariant('dark'),

  // D：git pull 前後，書籤跟著程式碼走。
  D: `<div class="card" style="gap:30px;padding:0 60px">
  <div class="text d" style="width:470px;flex:none">${title}${tag}
   <p class="meta">After <b>git pull</b>, a merge or an AI edit, each bookmark moves with its code.</p></div>
  ${pullPanel('before', 42)}
  <svg viewBox="0 0 40 20" style="width:40px;flex:none;margin:0 -14px"><path d="M2 10h32m-8-7 8 7-8 7" stroke="var(--teal)" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
  ${pullPanel('after git pull', 57)}
 </div>`,
};

function editorVariant(cls) {
  return `<div class="card ${cls}">
  <div class="text" style="flex:1">${title}${tag}
   <p class="meta">Hover a function, click ★. It stays put after <b>git pull</b>.</p></div>
  <div class="ed" style="width:440px">
   <div class="lines">
    <div class="l"><span class="g">38</span><span class="m"></span><span class="c"># check the user's password</span></div>
    <div class="l"><span class="g">39</span><span class="m">${STAR('var(--teal)')}</span><span><span class="k">def</span> <span class="f hl">check_password</span>(user, pw):</span></div>
    <div class="l"><span class="g">40</span><span class="m"></span><span>    hashed = user.password_hash</span></div>
    <div class="l"><span class="g">41</span><span class="m">${RIBBON('#E0A030')}</span><span>    <span class="k">return</span> verify(pw, hashed)</span></div>
    <div class="l"><span class="g">42</span><span class="m"></span><span></span></div>
    <div class="l"><span class="g">43</span><span class="m"></span><span><span class="k">def</span> <span class="f">create_session</span>(user):</span></div>
    <div class="l"><span class="g">44</span><span class="m"></span><span>    token = new_token()</span></div>
   </div>
   <div class="pop" style="left:150px;top:78px;width:236px">
    <div class="h">check_password<small>function · auth/service.py</small></div>
    <div class="a">${STAR('var(--teal)')}Add bookmark</div>
   </div>
   ${CURSOR.replace('class="cursor"', 'class="cursor" style="left:165px;top:149px;width:18px;height:24px"')}
  </div>
 </div>`;
}

function pullPanel(label, n) {
  const pad = n === 42 ? [] : ['import audit', ''];
  const rows = [
    ...pad.map((t) => ({ t })),
    { t: '<span class="k">def</span> <span class="f">check_password</span>(u, pw):', bm: true },
    { t: '    h = u.password_hash' },
    { t: '    <span class="k">return</span> verify(pw, h)' },
  ];
  const start = n - pad.length;
  return `<div style="display:flex;flex-direction:column;gap:8px;flex:none">
   <div style="font:600 13px var(--mono);color:var(--dim);letter-spacing:.4px;text-transform:uppercase">${label}</div>
   <div class="ed dl" style="width:300px"><div class="lines">
    ${rows.map((r, i) => `<div class="l"${r.bm ? ' style="background:var(--hl)"' : ''}><span class="g">${start + i}</span><span class="m">${r.bm ? RIBBON('var(--teal)') : ''}</span><span>${r.t}</span></div>`).join('')}
   </div></div></div>`;
}

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
for (const [k, body] of Object.entries(variants)) {
  const html = path.join(dir, `banner-${k}.html`);
  fs.writeFileSync(html, `<!doctype html><html><head><meta charset="utf-8">${base}</head><body>${body}</body></html>`);
  const png = path.join(dir, `banner-${k}.png`);
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2',
    '--default-background-color=00000000', '--virtual-time-budget=4000', '--window-size=1280,340',
    `--screenshot=${png}`, 'file:///' + html.replace(/\\/g, '/')], { stdio: 'ignore' });
  console.log(png, fs.statSync(png).size);
}
