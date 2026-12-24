const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const dir = path.join(__dirname, 'out');
fs.mkdirSync(dir, { recursive: true });
const FPS = 15;

const STAR = (c, cls = 'star') => `<svg class="${cls}" viewBox="0 0 24 24"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8z" fill="${c}" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
const RIBBON = (c) => `<svg class="rib" viewBox="0 0 14 18"><path d="M2 1h10a1 1 0 0 1 1 1v15l-6-4-6 4V2a1 1 0 0 1 1-1z" fill="${c}"/></svg>`;
const CURSOR = `<svg id="cur" class="cursor" viewBox="0 0 26 34"><path d="M2 2l20 18h-11l6 12-4 2-6-12-5 6z" fill="#fff" stroke="#0B141A" stroke-width="1.6" stroke-linejoin="round"/></svg>`;

const css = fs.readFileSync(path.join(dir, 'banner-B.html'), 'utf8').match(/<link[\s\S]*?<\/style>/)[0];
const title = `<h1>Function <span>Bookmarks</span></h1>`;
const tag = `<p class="tag">Bookmark functions and lines with your own names.</p>`;

const lib = `
const cl=(x)=>Math.max(0,Math.min(1,x));
const ease=(x)=>{x=cl(x);return x<.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2};
const seg=(a,b)=>ease((T-a)/(b-a));
const lerp=(a,b,p)=>a+(b-a)*p;
const $=(id)=>document.getElementById(id);`;

function hover(cls) {
  return {
    dur: 5.6,
    html: `<div class="card ${cls}">
  <div class="text" style="flex:1">${title}${tag}
   <p class="meta">Hover a function, click ★. It stays put after <b>git pull</b>.</p></div>
  <div class="ed" style="width:440px">
   <div class="lines">
    <div class="l"><span class="g">38</span><span class="m"></span><span class="c"># check the user's password</span></div>
    <div class="l"><span class="g">39</span><span class="m">${STAR('var(--teal)', 'star gs')}</span><span><span class="k">def</span> <span id="fn" class="f">check_password</span>(user, pw):</span></div>
    <div class="l"><span class="g">40</span><span class="m"></span><span>    hashed = user.password_hash</span></div>
    <div class="l"><span class="g">41</span><span class="m">${RIBBON('#E0A030')}</span><span>    <span class="k">return</span> verify(pw, hashed)</span></div>
    <div class="l"><span class="g">42</span><span class="m"></span><span></span></div>
    <div class="l"><span class="g">43</span><span class="m"></span><span><span class="k">def</span> <span class="f">create_session</span>(user):</span></div>
    <div class="l"><span class="g">44</span><span class="m"></span><span>    token = new_token()</span></div>
   </div>
   <div id="pop" class="pop" style="left:150px;top:78px;width:236px">
    <div class="h">check_password<small>function · auth/service.py</small></div>
    <div class="a" id="act">${STAR('var(--teal)')}<span id="actt">Add bookmark</span></div>
   </div>
   <div id="ring" style="position:absolute;left:0;top:0;width:34px;height:34px;border-radius:50%;border:2px solid var(--teal)"></div>
   ${CURSOR}
  </div>
 </div>`,
    script: `${lib}
// 0.3–1.3 移到函式名稱；1.5 提示出現；1.9–2.6 移到 ★；2.75 點擊；3.1 提示關閉、行號旁出現 ★；5.0 起淡出回到開頭
const P0=[372,176],P1=[178,58],P2=[166,150],P3=[372,176];const P4=P3;
let x,y;
if(T<1.9){const p=seg(.3,1.3);x=lerp(P0[0],P1[0],p);y=lerp(P0[1],P1[1],p)}
else if(T<3.3){const p=seg(1.9,2.6);x=lerp(P1[0],P2[0],p);y=lerp(P1[1],P2[1],p)}
else if(T<4.9){const p=seg(3.3,4.0);x=lerp(P2[0],P3[0],p);y=lerp(P2[1],P3[1],p)}
else{x=P3[0];y=P3[1]}
const cur=$('cur');cur.style.left=x+'px';cur.style.top=y+'px';
const press=T>2.7&&T<2.85;cur.style.transform=press?'scale(.85)':'none';cur.style.transformOrigin='0 0';
$('fn').classList.toggle('hl',T>1.3&&T<3.1);
const popA=T<3.1?seg(1.45,1.7):1-seg(3.1,3.3);
$('pop').style.opacity=popA;$('pop').style.transform='translateY('+(1-Math.min(1,popA))*6+'px)';
if(T>2.75)$('actt').textContent='Added';
const ring=$('ring');const rp=cl((T-2.75)/.45);ring.style.opacity=T>2.75&&rp<1?1-rp:0;
ring.style.transform='translate('+(x-17)+'px,'+(y-17)+'px) scale('+(.4+rp)+')';
const gs=document.querySelector('.gs');const sp=cl((T-3.1)/.3);const fade=1-seg(5.0,5.5);
gs.style.opacity=sp*fade;gs.style.transform='scale('+(sp<1?.3+sp*1.1:1)+')';`,
  };
}

const D = {
  dur: 5.6,
  html: `<div class="card" style="gap:44px;padding:0 64px">
  <div class="text d" style="width:470px;flex:none">${title}${tag}
   <p class="meta">After <b>git pull</b>, a merge or an AI edit, each bookmark moves with its code.</p></div>
  <div class="ed" style="width:560px;overflow:hidden">
   <div id="chip" style="position:absolute;right:14px;top:12px;font:600 13px var(--mono);color:#fff;background:var(--teal);padding:3px 10px;border-radius:999px">$ git pull</div>
   <div class="lines" style="padding:14px 0">
    <div class="l"><span class="g">40</span><span class="m"></span><span><span class="k">import</span> os</span></div>
    <div class="l"><span class="g">41</span><span class="m"></span><span></span></div>
    <div id="ins" style="overflow:hidden;height:0;background:color-mix(in srgb,var(--teal) 12%,transparent);border-left:3px solid var(--teal);font:italic 14.5px/27px var(--sans);color:var(--dim);padding-left:68px">+ 15 lines from your teammate</div>
    <div class="l" style="background:var(--hl)"><span class="g n">42</span><span class="m">${RIBBON('var(--teal)')}</span><span><span class="k">def</span> <span class="f">check_password</span>(user, pw):</span><span id="ok" style="margin-left:14px;color:var(--teal);font:600 13.5px var(--sans)">✓ still here</span></div>
    <div class="l"><span class="g n">43</span><span class="m"></span><span>    hashed = user.password_hash</span></div>
    <div class="l"><span class="g n">44</span><span class="m"></span><span>    <span class="k">return</span> verify(pw, hashed)</span></div>
   </div>
  </div>
 </div>`,
  script: `${lib}
// 0.6 出現 git pull；1.1–2.0 插入 15 行；1.4–2.2 行號從 42 數到 57；2.4 顯示 ✓；4.8 起回到開頭
const back=seg(4.8,5.4);
$('chip').style.opacity=seg(.5,.8)*(1-back);
const grow=seg(1.1,2.0)*(1-back);$('ins').style.height=(27*grow)+'px';
const add=Math.round(15*seg(1.3,2.2)*(1-back));
document.querySelectorAll('.n').forEach((e,i)=>e.textContent=42+i+add);
$('ok').style.opacity=seg(2.3,2.6)*(1-back);`,
};

const UI = require('./real-ui.js');
const ctx = { title, tag, CURSOR: CURSOR.replace('class="cursor"', 'class="cursor" style="width:20px;height:26px"'), lib };
const variants = { B: UI.hover('', ctx), C: UI.hover('dark', ctx), D: UI.pull(ctx), post: UI.post('', ctx), 'post-dark': UI.post('dark', ctx) };
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const profile = path.join(dir, 'chrome-profile');

(async () => {
for (const k of process.argv.slice(2)) {
  const v = variants[k];
  const html = path.join(dir, `anim-${k}.html`);
  fs.writeFileSync(html, `<!doctype html><html><head><meta charset="utf-8">${css}
<style>${UI.css}.card{border-radius:0}.d .tag{text-wrap:balance}.cursor{z-index:5}#pop,#ring{z-index:4}.gs{opacity:0}${v.css ?? ''}</style></head><body>${v.html}
<script>window.draw=function(T){${v.script}};draw(0);</script></body></html>`);
  const fdir = path.join(dir, `frames-${k}`);
  fs.rmSync(fdir, { recursive: true, force: true });
  fs.mkdirSync(fdir);
  const { fps = FPS, size = [1280, 340], sharpness = 1 } = v;
  await shoot(html, fdir, Math.round(v.dur * fps), fps, size, sharpness);
  const gif = path.join(dir, `banner-${k}.gif`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(fdir, 'f%03d.png'),
    '-filter_complex', `${v.size ? `fps=15,scale=${size[0]}:-1:flags=lanczos,` : ''}format=rgb24,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
    '-loop', '0', gif]);
  if (v.size) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(fdir, 'f%03d.png'),
      '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', gif.replace(/gif$/, 'mp4')]);
  }
  console.log(gif, (fs.statSync(gif).size / 1024).toFixed(0) + ' KB');
}
})();

async function shoot(html, fdir, n, fps, [width, height], sharpness) {
  const { spawn } = require('child_process');
  const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, `--window-size=${width},${height}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((res) => { let buf = ''; proc.stderr.on('data', (d) => { buf += d; const m = buf.match(/ws:\/\/\S+/); if (m) res(m[0]); }); });
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; let sessionId; const pending = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) })); });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: sharpness, mobile: false });
  await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  await send('Page.enable');
  await send('Page.navigate', { url: 'file:///' + html.split(path.sep).join('/') });
  await new Promise((r) => setTimeout(r, 2500));
  await send('Runtime.evaluate', { expression: 'document.fonts.ready.then(()=>1)', awaitPromise: true });
  for (let i = 0; i < n; i++) {
    await send('Runtime.evaluate', { expression: `draw(${(i / fps).toFixed(4)})` });
    const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 } });
    fs.writeFileSync(path.join(fdir, `f${String(i).padStart(3, '0')}.png`), Buffer.from(r.data, 'base64'));
  }
  ws.close(); proc.kill();
}
