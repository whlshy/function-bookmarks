const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');
const [, , S, outWoff, outSvg] = process.argv;
const req = createRequire(path.join(process.cwd(), 'package.json'));
const potrace = req('potrace');
const svgpath = req('svgpath');
const svg2ttf = req('svg2ttf');
const ttf2woff = req('ttf2woff');

function fixWinding(d) {
  const tokens = d.match(/[MLCZ]|-?[\d.]+(?:e-?\d+)?/gi);
  const subs = [];
  let cur;
  let i = 0;
  const num = () => parseFloat(tokens[i++]);
  let last = '';
  while (i < tokens.length) {
    let c = tokens[i++];
    if (/^-?[\d.]/.test(c)) {
      i--;
      c = last === 'M' ? 'L' : last;
    }
    last = c;
    if (c === 'M') {
      cur = { start: [num(), num()], segs: [] };
      subs.push(cur);
    } else if (c === 'L') {
      cur.segs.push({ t: 'L', p: [num(), num()] });
    } else if (c === 'C') {
      cur.segs.push({ t: 'C', c1: [num(), num()], c2: [num(), num()], p: [num(), num()] });
    } else if (c === 'Z' || c === 'z') {
    } else {
      throw new Error('unexpected ' + c);
    }
  }
  const pts = (s) => [s.start, ...s.segs.map((g) => g.p)];
  const area = (s) => {
    const p = pts(s);
    let a = 0;
    for (let k = 0; k < p.length; k++) {
      const [x1, y1] = p[k];
      const [x2, y2] = p[(k + 1) % p.length];
      a += x1 * y2 - x2 * y1;
    }
    return a / 2;
  };
  const bbox = (s) => {
    const p = pts(s);
    const xs = p.map((q) => q[0]);
    const ys = p.map((q) => q[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const boxes = subs.map(bbox);
  const inside = (a, b) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];
  const depth = subs.map((_, k) => boxes.filter((b, j) => j !== k && inside(boxes[k], b)).length);
  const outerSign = Math.sign(area(subs[depth.indexOf(0)]));
  const reverse = (s) => {
    const p = pts(s);
    const segs = [];
    for (let k = s.segs.length - 1; k >= 0; k--) {
      const g = s.segs[k];
      const to = p[k];
      segs.push(g.t === 'L' ? { t: 'L', p: to } : { t: 'C', c1: g.c2, c2: g.c1, p: to });
    }
    return { start: p[p.length - 1], segs };
  };
  const out = subs.map((s, k) => {
    const want = depth[k] % 2 === 0 ? outerSign : -outerSign;
    return Math.sign(area(s)) === want ? s : reverse(s);
  });
  return out
    .map((s) => `M${s.start.join(' ')}` + s.segs.map((g) => (g.t === 'L' ? `L${g.p.join(' ')}` : `C${[...g.c1, ...g.c2, ...g.p].join(' ')}`)).join('') + 'Z')
    .join('');
}

potrace.trace(path.join(S, 'glyph.png'), { threshold: 128, turdSize: 20, optTolerance: 0.4 }, (err, svg) => {
  if (err) throw err;
  const d = [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]).join(' ');
  if (!d) throw new Error('no path');
  fs.writeFileSync(outSvg, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><path d="${d}" fill="#000" fill-rule="evenodd"/></svg>\n`);
  const fixed = fixWinding(svgpath(d).abs().unshort().toString());
  const glyph = svgpath(fixed).scale(1, -1).translate(0, 1024).round(1).toString();
  const svgFont = `<?xml version="1.0" standalone="no"?>
<svg xmlns="http://www.w3.org/2000/svg"><defs>
<font id="function-bookmarks-icons" horiz-adv-x="1024">
<font-face font-family="function-bookmarks-icons" units-per-em="1024" ascent="1024" descent="0"/>
<missing-glyph horiz-adv-x="1024"/>
<glyph glyph-name="logo" unicode="&#xE001;" horiz-adv-x="1024" d="${glyph}"/>
</font></defs></svg>`;
  const ttf = svg2ttf(svgFont, { ts: 0 }).buffer;
  const woff = ttf2woff(new Uint8Array(ttf)).buffer;
  fs.writeFileSync(outWoff, Buffer.from(woff));
  console.log('path chars', d.length, 'woff bytes', woff.byteLength);
});
