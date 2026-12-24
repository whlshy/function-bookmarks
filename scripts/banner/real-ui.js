const SHAPE = 'M4.5 1.5h7a1 1 0 0 1 1 1v12l-4.5-3-4.5 3v-12a1 1 0 0 1 1-1z';
const STARP = 'M8 4.2l.85 1.75 1.9.27-1.38 1.33.33 1.9L8 8.55l-1.7.9.33-1.9-1.38-1.33 1.9-.27z';
exports.gutter = (hex, fav, cls = '') => `<svg class="gi ${cls}" viewBox="0 0 16 16"><path d="${SHAPE}" fill="${hex}"/>${fav ? `<path d="${STARP}" fill="#fff"/>` : ''}</svg>`;
exports.css = `
@font-face{font-family:codicon;src:url(https://cdn.jsdelivr.net/npm/@vscode/codicons@0.0.36/dist/codicon.ttf) format("truetype")}
.ci{font-family:codicon;font-style:normal;font-size:15px;line-height:1;vertical-align:-3px}
.vs{--vbg:#FFFFFF;--vfg:#3B3B3B;--vln:#6E7681;--vkw:#0000FF;--vfn:#795E26;--vcm:#008000;--vpa:#001080;--vhov:#F8F8F8;--vhovb:#C8C8C8;--vlink:#005FB8;--vsb:#F8F8F8;--vsbfg:#3B3B3B;--vbd:#E5E5E5;--vtab:#F8F8F8;--vhl:rgba(173,214,255,.45);
 background:var(--vbg);border:1px solid var(--vbd);border-radius:10px;overflow:hidden;position:relative;flex:none;box-shadow:0 18px 44px rgba(20,40,52,.16);font-family:"Segoe UI",system-ui,sans-serif}
.dark .vs{--vbg:#1F1F1F;--vfg:#CCCCCC;--vln:#6E7681;--vkw:#569CD6;--vfn:#DCDCAA;--vcm:#6A9955;--vpa:#9CDCFE;--vhov:#202020;--vhovb:#454545;--vlink:#4DAAFC;--vsb:#181818;--vsbfg:#CCCCCC;--vbd:#2B2B2B;--vtab:#181818;--vhl:rgba(38,79,120,.6);box-shadow:0 22px 60px rgba(0,0,0,.45)}
.vs .tabs{height:30px;background:var(--vtab);border-bottom:1px solid var(--vbd);display:flex}
.vs .tab{background:var(--vbg);color:var(--vfg);font-size:12.5px;padding:0 14px;display:flex;align-items:center;gap:6px;border-right:1px solid var(--vbd);box-shadow:inset 0 1px 0 var(--vlink)}
.vs .tab b{font:700 10px Consolas,monospace;color:#3572A5}
.vs .code{font:14px/21px Consolas,"Cascadia Mono",monospace;color:var(--vfg);padding:6px 0}
.vs .r{display:flex;white-space:pre;height:21px}
.vs .gl{width:22px;flex:none;display:flex;align-items:center;justify-content:center}
.vs .gi{width:16px;height:16px}
.vs .ln{width:30px;text-align:right;padding-right:16px;color:var(--vln);flex:none;box-sizing:content-box}
.vs .kw{color:var(--vkw)}.vs .fn{color:var(--vfn)}.vs .cm{color:var(--vcm)}.vs .pa{color:var(--vpa)}
.vs .hh{background:var(--vhl)}
.vs .sb{height:22px;background:var(--vsb);border-top:1px solid var(--vbd);color:var(--vsbfg);font-size:12px;display:flex;align-items:center;gap:14px;padding:0 10px}
.vs .hover{position:absolute;background:var(--vhov);border:1px solid var(--vhovb);border-radius:4px;box-shadow:0 2px 8px rgba(0,0,0,.18);padding:4px 8px 6px;font-size:13px;color:var(--vfg);line-height:22px;z-index:4}
.vs .hover a{color:var(--vlink);text-decoration:none}
`;

const TEAL = '#2BB5A0', ORANGE = '#F59E0B';
const tabs = '<div class="tabs"><div class="tab"><b>py</b>service.py</div></div>';
const row = (n, gl, code, extra = '') => `<div class="r"${extra}><span class="gl">${gl}</span><span class="ln">${n}</span><span>${code}</span></div>`;
const g = exports.gutter;

exports.hover = (cls, { title, tag, CURSOR, lib }) => ({
  dur: 5.6,
  html: `<div class="card ${cls}">
  <div class="text" style="flex:1">${title}${tag}
   <p class="meta">Hover a function, click <b>Add bookmark</b>. It stays put after <b>git pull</b>.</p></div>
  <div class="vs" style="width:450px">
   ${tabs}
   <div class="code">
    ${row(38, '', `<span class="cm"># check the user's password</span>`)}
    ${row(39, g(TEAL, true, 'gs'), '<span class="kw">def</span> <span id="fn" class="fn">check_password</span>(<span class="pa">user</span>, <span class="pa">pw</span>):')}
    ${row(40, '', '    hashed = user.password_hash')}
    ${row(41, g(ORANGE, false), '    <span class="kw">return</span> verify(pw, hashed)')}
    ${row(42, '', '')}
    ${row(43, '', '<span class="kw">def</span> <span class="fn">create_session</span>(<span class="pa">user</span>):')}
    ${row(44, '', '    token = new_token()')}
   </div>
   <div class="sb"><span><i class="ci">&#xea68;</i> main</span><span id="msg"><i class="ci">&#xeb59;</i> Bookmark added: check_password</span></div>
   <div id="pop" class="hover" style="left:96px;top:81px"><b>check_password</b><br><a><i class="ci">&#xea6a;</i> Add bookmark</a></div>
   <div id="ring" style="position:absolute;left:0;top:0;width:30px;height:30px;border-radius:50%;border:2px solid ${TEAL};z-index:4"></div>
   ${CURSOR}
  </div>
 </div>`,
  script: `${lib}
// 0.3–1.3 移到函式名稱；1.5 出現提示；1.9–2.5 移到 Add bookmark；2.7 點擊：提示關閉、行號旁出現書籤、狀態列顯示訊息
const P0=[380,170],P1=[150,70],P2=[118,128],P3=[380,170];
let x,y;
if(T<1.9){const p=seg(.3,1.3);x=lerp(P0[0],P1[0],p);y=lerp(P0[1],P1[1],p)}
else if(T<3.3){const p=seg(1.9,2.5);x=lerp(P1[0],P2[0],p);y=lerp(P1[1],P2[1],p)}
else{const p=seg(3.3,4.0);x=lerp(P2[0],P3[0],p);y=lerp(P2[1],P3[1],p)}
const cur=$('cur');cur.style.left=x+'px';cur.style.top=y+'px';
cur.style.transform=T>2.65&&T<2.8?'scale(.85)':'none';cur.style.transformOrigin='0 0';
$('fn').classList.toggle('hh',T>1.4&&T<2.75);
$('pop').style.opacity=T>1.5&&T<2.75?1:0;
const ring=$('ring');const rp=cl((T-2.7)/.45);ring.style.opacity=T>2.7&&rp<1?1-rp:0;
ring.style.transform='translate('+(x-15)+'px,'+(y-15)+'px) scale('+(.4+rp)+')';
const on=T>2.8&&T<5.1;
document.querySelector('.gs').style.opacity=on?1:0;
$('msg').style.opacity=on?1:0;`,
});

exports.pull = ({ title, tag, lib }) => ({
  dur: 5.6,
  html: `<div class="card" style="gap:44px;padding:0 64px">
  <div class="text d" style="width:470px;flex:none">${title}${tag}
   <p class="meta">After <b>git pull</b>, a merge or an AI edit, each bookmark moves with its code.</p></div>
  <div class="vs" style="width:540px">
   ${tabs}
   <div class="code" style="height:138px;box-sizing:border-box">
    ${row(40,'', '<span class="kw">import</span> os')}
    ${row(41, '', '')}
    <div id="ins" style="overflow:hidden;height:0;background:rgba(43,181,160,.13);border-left:3px solid ${TEAL};font:italic 13px/21px 'Segoe UI',sans-serif;color:var(--vln);padding-left:65px">+ 15 lines from your teammate</div>
    ${row('<span class="n">42</span>', g(TEAL, true), `<span class="kw">def</span> <span class="fn">check_password</span>(<span class="pa">user</span>, <span class="pa">pw</span>):<span id="ok" style="margin-left:14px;color:${TEAL};font:600 12.5px 'Segoe UI',sans-serif">✓ still here</span>`)}
    ${row('<span class="n">43</span>', '', '    hashed = user.password_hash')}
    ${row('<span class="n">44</span>', '', '    <span class="kw">return</span> verify(pw, hashed)')}
   </div>
   <div class="sb"><span><i class="ci">&#xea68;</i> main<span id="sync"> &nbsp;<i class="ci">&#xea77;</i> git pull</span></span></div>
  </div>
 </div>`,
  script: `${lib}
// 0.5 狀態列出現 git pull；1.1–2.0 插入 15 行；1.3–2.2 行號 42 數到 57；2.4 顯示 ✓；4.8 起回到開頭
const back=seg(4.8,5.4);
$('sync').style.opacity=T>.5&&T<2.2?1:0;
const grow=seg(1.1,2.0)*(1-back);$('ins').style.height=(21*grow)+'px';
const add=Math.round(15*seg(1.3,2.2)*(1-back));
document.querySelectorAll('.n').forEach((e,i)=>e.textContent=42+i+add);
$('ok').style.opacity=seg(2.3,2.6)*(1-back);`,
});

const numbered = (n) => `<span class="n" data-n="${n}">${n}</span>`;
const kw = (word) => `<span class="kw">${word}</span>`;
const def = (name, params, id = '') => `${kw('def')} <span${id} class="fn">${name}</span>(${params.map((p) => `<span class="pa">${p}</span>`).join(', ')}):`;
const tabFor = (file) => tabs.replace('service.py', file);
const inserted = (from, text) => `<div class="ins">${row(from, '', text)}${row(from + 1, '', '')}</div>`;
const statusBar = (message = '') => `<div class="sb"><span><i class="ci">&#xea68;</i> main<span class="sync"> &nbsp;<i class="ci">&#xea77;</i> git pull</span></span>${message}</div>`;

const functionPanel = (CURSOR) => `<div class="vs">
   ${tabFor('auth.py')}
   <div class="code">
    ${row(37, '', '')}
    ${inserted(38, 'MAX_TRIES = 5')}
    ${row(numbered(38), '', `<span class="cm"># check the password</span>`)}
    ${row(numbered(39), g(TEAL, true, 'gs'), def('check_password', ['user', 'pw'], ' id="fn"'))}
    ${row(numbered(40), '', '    hashed = user.pw_hash')}
    ${row(numbered(41), '', `    ${kw('return')} verify(pw, hashed)`)}
    ${row(numbered(42), '', '')}
    ${row(numbered(43), '', def('reset_password', ['user']))}
    ${row(numbered(44), '', '    token = new_token()')}
    ${row(numbered(45), '', '    send_mail(user, token)')}
   </div>
   ${statusBar('<span id="msg"><i class="ci">&#xeb59;</i> Bookmark added: check_password</span>')}
   <div id="pop" class="hover" style="left:96px;top:102px"><b>check_password</b><br><a><i class="ci">&#xea6a;</i> Add bookmark</a></div>
   <div id="ring" style="position:absolute;left:0;top:0;width:30px;height:30px;border-radius:50%;border:2px solid ${TEAL};z-index:4"></div>
   ${CURSOR}
  </div>`;

const linePanel = (CURSOR) => `<div class="vs">
   ${tabFor('session.py')}
   <div class="code">
    ${inserted(12, 'TTL = 3600')}
    ${row(numbered(12), '', def('create_session', ['user']))}
    ${row(numbered(13), g(ORANGE, false), '    cache.set(token)<span class="lab">Login TTL</span>')}
    ${row(numbered(14), '', `    ${kw('return')} token`)}
    ${row(numbered(15), '', '')}
    ${row(numbered(16), '', def('logout', ['token']))}
    ${row(numbered(17), '', '    cache.delete(token)')}
    ${row(numbered(18), '', '')}
    ${row(numbered(19), '', def('refresh', ['token']))}
    ${row(numbered(20), '', '    cache.touch(token)')}
   </div>
   ${statusBar()}
   <div id="note" class="hover" style="left:84px;top:81px;width:236px"><b>Login TTL</b>&nbsp; #auth<hr>
    <div class="nh">Why one hour?</div>
    <div class="li">Mobile app refreshes at <b>50 min</b></div>
    <div class="li">Same TTL as <code>refresh()</code></div>
    <a><i class="ci">&#xeb28;</i> Open in preview</a></div>
   ${CURSOR.replace('id="cur"', 'id="cur2"')}
  </div>`;

exports.post = (cls, { title, CURSOR, lib }) => ({
  dur: 11,
  fps: 30,
  size: [1280, 720],
  sharpness: 1.5,
  html: `<div class="card post ${cls}">
  ${title}
  <div class="panels">
   <div><p class="cap">Hover a function, click <b>Add bookmark</b></p>${functionPanel(CURSOR)}</div>
   <div><p class="cap">Bookmark a line, add <b>Markdown</b> notes</p>${linePanel(CURSOR)}</div>
  </div>
  <p class="foot" id="foot">Code moves after <b>git pull</b> or an AI edit. Your bookmarks follow.</p>
 </div>`,
  css: `
.card.post{height:720px;flex-direction:column;align-items:center;justify-content:flex-start;gap:0;padding:40px 0 0;border:0}
.post h1{font-size:52px}
.post .panels{display:flex;gap:28px;margin-top:20px}
.post .panels>div{width:590px;height:488px}
.post .cap,.post .foot{margin:0 0 12px;font:500 25px/34px var(--sans);text-align:center;white-space:nowrap}
.post .foot{margin:22px 0 0;font-size:29px;line-height:40px}
.post .cap b,.post .foot b{font:600 .94em var(--mono);color:var(--teal)}
.post .vs{width:340px;transform:scale(1.735);transform-origin:0 0}
.post .code{height:201px;box-sizing:border-box;overflow:hidden}
.post .ins{overflow:hidden;height:0;position:relative}
.post .ins:before{content:"";position:absolute;left:58px;top:0;bottom:0;width:3px;background:#2EA043}
.post .sb{white-space:nowrap}.post .sb .sync{position:absolute}
.post .lab{margin-left:16px;font-style:italic;color:var(--vln);opacity:.85}
.post hr{border:0;border-top:1px solid var(--vhovb);margin:4px -8px 5px}
.post .nh{font-weight:600;font-size:15.5px;margin-bottom:1px}
.post .li{padding-left:16px;position:relative}
.post .li:before{content:"•";position:absolute;left:4px}
.post .hover code{font:12.5px Consolas,monospace;background:rgba(127,127,127,.17);border-radius:3px;padding:1px 4px}`,
  script: `${lib}
const path=(stops)=>{let i=0;while(i<stops.length-2&&T>=stops[i+1][0])i++;const [a,x0,y0,b]=stops[i],[,x1,y1]=stops[i+1];const p=seg(a,b);return [lerp(x0,x1,p),lerp(y0,y1,p)]};
const place=(id,[x,y])=>{const c=$(id);c.style.left=x+'px';c.style.top=y+'px';return [x,y]};
const [x,y]=place('cur',path([[.3,290,200,1.2],[1.9,150,91,2.5],[3.2,118,149,3.9],[99,290,200,99]]));
place('cur2',path([[4,300,215,4.9],[7.2,150,70,7.9],[99,300,215,99]]));
$('cur').style.transform=T>2.65&&T<2.8?'scale(.85)':'none';$('cur').style.transformOrigin='0 0';
$('fn').classList.toggle('hh',T>1.4&&T<2.75);
$('pop').style.opacity=T>1.5&&T<2.75?1:0;
const rp=cl((T-2.7)/.45);$('ring').style.opacity=T>2.7&&rp<1?1-rp:0;
$('ring').style.transform='translate('+(x-15)+'px,'+(y-15)+'px) scale('+(.4+rp)+')';
document.querySelector('.gs').style.opacity=T>2.8?1:0;
$('msg').style.opacity=T>2.8&&T<4.6?1:0;
$('note').style.opacity=T>5.1&&T<7.3?1:0;
document.querySelectorAll('.sync').forEach((e)=>e.style.opacity=T>7.9&&T<9.3?1:0);
const p=seg(8.3,9);
document.querySelectorAll('.ins').forEach((e)=>{e.style.height=(42*p)+'px';e.style.backgroundColor='rgba(46,160,67,'+.16*(1-seg(9.6,10.4))+')'});
document.querySelectorAll('.n').forEach((e)=>e.textContent=+e.dataset.n+(p>.5?2:0));
$('foot').style.opacity=.38+.62*seg(7.7,8.1);`,
});
