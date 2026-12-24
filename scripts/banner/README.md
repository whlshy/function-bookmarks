# README banner

Generates the animated banner at the top of the README, plus the other drafts kept in `images/banner/`.

Needs Google Chrome (path set in `gen.js` and `anim.js`) and `ffmpeg` on `PATH`. Output goes to `out/` (ignored by git).

```sh
node scripts/banner/gen.js          # static drafts A–D (PNG, 2x); also writes the shared styles anim.js reads
node scripts/banner/anim.js B C D   # animated banners (GIF)
node scripts/banner/anim.js post post-dark   # 16:9 clip for social posts (1080p MP4 and GIF)
```

| File in `images/banner/` | Source | Used |
|---|---|---|
| `banner-light.gif` | `anim.js B` | README, GitHub light theme |
| `banner-dark.gif` | `anim.js C` | README, GitHub dark theme |
| `banner-git-pull.gif` | `anim.js D` | spare: bookmark following a `git pull` |
| `static-*.png` | `gen.js` | early static drafts; their hover and star do not match the real UI |

The animated versions copy the real UI: the hovers from `src/views/hover.ts` and `src/views/gutter.ts`, the gutter icon from `gutterSvg` in `src/bookmarks/decor.ts`, and the status bar message after clicking **Add bookmark**. Keep them in sync when that UI changes.
