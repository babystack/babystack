# site

Static pages for babystack — the source for the landing site at [babystack.pages.dev](https://babystack.pages.dev).

| File                           | What                                                                                                                                            |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [index.html](./index.html)     | The **landing page** — the thesis, an animated agent-loop terminal, before/after DX, packages, install. The site's front door.                  |
| [why.html](./why.html)         | **Why babystack** — the honest comparison (vs Testcontainers, Docker Compose, `BEGIN`/`ROLLBACK`).                                              |
| [usage.html](./usage.html)     | How you **use** babystack — the product pipeline (set up once → test → dev → CI → agents), with the real commands.                              |
| [design.html](./design.html)   | A visual walkthrough of the **internals** (layers · lifecycle · process boundary · baseline sources · cache/speed model).                       |
| [docs.html](./docs.html)       | The **docs hub** — jumping-off point into getting-started, the API reference, and the guides.                                                   |
| [roadmap.html](./roadmap.html) | The **roadmap** — what's shipped and what's next (the visual companion to `../docs/ROADMAP.md`).                                                |
| [release.html](./release.html) | The **release page** — the current version: what shipped, safety, what's next. Same design language; linked from the homepage badge/nav/footer. |

**View it:** `open site/design.html` (macOS) — no build step, no server. Each page loads `styles.css` and
`app.js` from this folder (no external assets or fonts) and is theme-aware (follows your OS light/dark).

These pages are plain HTML on purpose — not part of the pnpm/turbo workspace, so there is nothing to build; the
one thing `pnpm run check` runs on them is the site check below. The written design lives in
[`../docs/`](../docs/); this folder is the _visual_ companion.

## Link previews

Every page carries Open Graph and Twitter Card tags that point at one wide banner, `assets/og.png` (1200×630).
The same design is rendered at 1280×640 into `../assets/social-preview.png`, the image the maintainer uploads by hand
in the repository's Settings → Social preview (GitHub has no API for it). The source is
[`assets/banner/banner.html`](./assets/banner/banner.html): the logo on the left, and on the right the name, the
one-line claim and one line of facts. Keep that wording in step with the home page: when the claim changes, the
banner changes with it. The background is solid, with no alpha channel, and nothing on it can go stale (no
version numbers, counts or benchmark figures).

Render both files from the repository root with headless Chrome at device scale 1 (the profile folder can be any
empty folder, so the render never touches your own Chrome profile):

```sh
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
render() { "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --user-data-dir="$PROFILE" --window-size="$1" --screenshot="$2" "file://$PWD/site/assets/banner/banner.html"; }
PROFILE=$(mktemp -d)
render 1200,630 site/assets/og.png
render 1280,640 assets/social-preview.png
```

The text uses system fonts, so the output depends on the machine: the committed files were rendered on macOS
(Darwin 27, Google Chrome headless; the Chrome version was not recorded, so another build may differ slightly). Render twice and compare with `cmp` to confirm the output is byte for byte
stable, and check `sips -g hasAlpha` says `no`.

`node scripts/site/check-site.mjs` checks every page's preview tags (each exactly once, absolute same-origin image
URL, `summary_large_image`), titles and descriptions, canonicals, the sitemap, internal links, both banner files
(whole PNGs of the right size, no alpha) and the single desktop-scale rule in `styles.css`. It runs in CI: the
`check` job runs `pnpm run test:site` and `pnpm run check:site`, and `pnpm run check` runs both. What it checks and
every message it prints: [`../scripts/site/README.md`](../scripts/site/README.md).

## Other files

| File                    | What                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| [404.html](./404.html)  | Served with status 404 for any address that has no page (Cloudflare Pages does this itself). |
| [\_headers](./_headers) | Response headers: `llms.txt` is served `noindex`, because it is documentation for agents.    |
| [llms.txt](./llms.txt)  | An index of the docs for coding agents; kept by hand for now.                                |

The desktop scale lives in one place at the top of `styles.css` (`--site-zoom`): on devices with a mouse or trackpad
the whole design renders at that scale, and phones and tablets stay at 100%.
