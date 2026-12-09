# scripts/site

`check-site.mjs` checks the static site in `site/` and the two banner images. Plain Node, no dependencies.

```text
 node scripts/site/check-site.mjs            pnpm run check:site
        │
        ▼
 checkSite(root)  ──►  string[]  (empty = clean)
        │
        ├─ site/*.html minus 404.html ──► page list ──► must equal the <loc> set in site/sitemap.xml
        ├─ each page: title, description, canonical, preview tags, alt text, internal links
        ├─ 404.html: title, description, link home
        ├─ site/assets/og.png (1200x630) and assets/social-preview.png (1280x640)
        └─ site/styles.css (comments stripped): the one desktop-scale rule
```

The command line prints each problem as `check-site: <problem>` on stderr and exits 1; with no problems it prints
`check-site: ok` and exits 0. The tests are in `tests/scripts/site/`, run by `pnpm run test:site`. They are in a
subfolder on purpose: `pnpm run test:release` (`tests/scripts/*.test.mjs`) does not run them, so a site problem never
blocks an npm release. CI's `check` job runs `test:site` and `check:site`; `pnpm run check` runs both too.

## What it checks

- **Pages.** The page list is every `site/*.html` except `404.html`; `sitemap.xml` must list exactly those
  addresses (`/` for `index.html`, `/<name>` for the rest).
- **Preview tags.** On every page, each of `og:type`, `og:site_name`, `og:title`, `og:description`, `og:url`,
  `og:image`, `og:image:width`, `og:image:height`, `og:image:alt`, `twitter:card`, `twitter:title`,
  `twitter:description`, `twitter:image` and `twitter:image:alt` appears exactly once and is not empty, whatever the
  attribute order and however Prettier wraps the tag. `og:` tags use `property=`, `twitter:` tags use `name=`.
  `twitter:card` is `summary_large_image`. `og:image` is the absolute `https://babystack.pages.dev/assets/og.png`
  and equals `twitter:image`. The declared width and height equal the PNG's own.
- **Text.** One non-empty `<title>` and one description per page, unique across pages; `og:` and `twitter:` titles
  and descriptions equal them; one canonical link equal to the page's address and to `og:url`.
- **Links.** Every `href` and `src` (double or single quoted) on an `a`, `link`, `img`, `script` or `source` element
  that points into the site resolves to a file; `data-src` and `data-href` are not links. Fragment-only, `mailto:` and
  external addresses are not checked. Extensionless links such as
  `/docs` resolve to `docs.html`, and `/` to `index.html`.
- **404.html.** A title, a description and a link home.
- **Banners.** Each PNG has the PNG signature, an `IHDR` first chunk, an `IEND` last chunk, the expected size and no
  alpha channel.
- **Desktop scale.** In `styles.css`, with comments removed: exactly one `zoom:` declaration, inside
  `@media (pointer: fine)` with no width condition; `--site-zoom` declared once; `var(--site-zoom)` used only in the
  `--zoom-applied:` declaration (a size is divided by `var(--zoom-applied)`, never by `var(--site-zoom)`); and no
  page sets `zoom`.

## Messages

Each is prefixed `check-site: ` and starts with the file or page it is about (`<page>` is `why.html` and so on).

| Message                                                                    | Meaning                                            |
| -------------------------------------------------------------------------- | -------------------------------------------------- |
| `sitemap.xml: is missing`                                                  | No sitemap.                                        |
| `sitemap.xml: does not list <url>`                                         | A page is not in the sitemap.                      |
| `sitemap.xml: lists <url>, which is not a page`                            | A sitemap entry has no page.                       |
| `<page>: needs exactly one non-empty title` / `description`                | Zero, several, or an empty one.                    |
| `duplicate title "<text>" on <pages>` / `duplicate description on <pages>` | Two pages share one.                               |
| `<page>: <key> is missing` / `is empty` / `appears N times`                | A preview tag is absent, empty or repeated.        |
| `<page>: <key> must be written with property=` / `name=`                   | Wrong attribute kind.                              |
| `<page>: twitter:card is X, expected summary_large_image`                  | Wrong card type.                                   |
| `<page>: og:image <url> is not an absolute URL on <origin>`                | Image on another origin or relative.               |
| `<page>: og:image is X, expected Y`                                        | Not the shared banner address.                     |
| `<page>: twitter:image X differs from og:image Y`                          | The two images disagree.                           |
| `<page>: og:image points at a file that does not exist (<url>)`            | No such file under `site/`.                        |
| `<page>: og:image:width is X but the image is Y` (also `height`)           | Declared size differs from the PNG.                |
| `<page>: needs exactly one canonical link (found N)`                       | Zero or several.                                   |
| `<page>: canonical is X, expected Y`                                       | Canonical is not the page's address.               |
| `<page>: og:url X differs from the canonical Y`                            | The two disagree.                                  |
| `<page>: og:title differs from the title` (and the other three)            | Title or description disagree across tags.         |
| `<page>: image alt text is empty`                                          | An `og:image:alt` or `twitter:image:alt` is blank. |
| `<page>: broken internal link <href>`                                      | The link resolves to no file.                      |
| `404.html: is missing` / `needs a link home` / `needs exactly one ...`     | The not-found page is incomplete.                  |
| `<file>: is missing`                                                       | A banner PNG is absent.                            |
| `<file>: is not a PNG (bad signature)`                                     | Not a PNG.                                         |
| `<file>: does not start with an IHDR chunk`                                | Malformed PNG.                                     |
| `<file>: does not end with an IEND chunk (cut off)`                        | Truncated PNG.                                     |
| `<file>: is WxH, expected WxH`                                             | Wrong banner size.                                 |
| `<file>: has an alpha channel`                                             | Banners must be solid.                             |
| `styles.css: is missing`                                                   | No stylesheet.                                     |
| `styles.css: needs exactly one zoom declaration (found N)`                 | No `zoom:`, or more than one.                      |
| `styles.css: the zoom declaration must be inside @media (pointer: fine)`   | Zoom would apply to touch devices.                 |
| `styles.css: the zoom declaration must not depend on the window width`     | A width condition wraps the zoom.                  |
| `styles.css: --site-zoom must be declared once (found N)`                  | The scale has more or fewer than one source.       |
| `styles.css: a size is divided by var(--site-zoom); ...`                   | Divide by `var(--zoom-applied)` instead.           |
| `styles.css: var(--site-zoom) may only be used in the --zoom-applied ...`  | Any other use of the raw scale.                    |
| `<page>: sets zoom; only styles.css may`                                   | A page declares its own `zoom`.                    |

## Exit codes

0: no problems. 1: at least one problem (every one is printed first). The script reads files only and never writes.

## Limits

HTML comments are removed from each page before any scan, and CSS comments from `styles.css`, so a broken link or the
word `zoom` inside a comment is not reported.

It reads HTML with patterns, not a parser, which is enough for the Prettier-formatted tags this site uses. It does
not fetch anything: whether a deployed address answers is checked after a deploy, not here.
