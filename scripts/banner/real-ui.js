// 照實際介面的編輯器元件（VS Code Light Modern / Dark Modern）
const SHAPE = 'M4.5 1.5h7a1 1 0 0 1 1 1v12l-4.5-3-4.5 3v-12a1 1 0 0 1 1-1z';
const STARP = 'M8 4.2l.85 1.75 1.9.27-1.38 1.33.33 1.9L8 8.55l-1.7.9.33-1.9-1.38-1.33 1.9-.27z';
// 行號旁圖示：與 src/bookmarks/decor.ts 的 gutterSvg 相同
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
