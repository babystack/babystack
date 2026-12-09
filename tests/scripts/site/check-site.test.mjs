// The site check accepts the real site and rejects each planted defect. Every mutation runs on a temporary copy of
// site/ and assets/, never on the repository.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkSite } from '../../../scripts/site/check-site.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const ATTR = `(?:"[^"]*"|'[^']*')` // a quoted attribute value, whichever quote Prettier chose

// Copies site/ and assets/, runs `mutate(dir)` on the copy, returns the problems found.
function problemsAfter(mutate) {
  const dir = mkdtempSync(join(tmpdir(), 'check-site-'))
  try {
    cpSync(join(repo, 'site'), join(dir, 'site'), { recursive: true })
    cpSync(join(repo, 'assets'), join(dir, 'assets'), { recursive: true })
    mutate(dir)
    return checkSite(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// Rewrites a text file of the copy; fails the test when the mutation changed nothing.
function edit(dir, file, change) {
  const path = join(dir, file)
  const before = readFileSync(path, 'utf8')
  const after = change(before)
  assert.notEqual(after, before, `the mutation changed nothing in ${file}`)
  writeFileSync(path, after)
}

// Rewrites the bytes of a binary file of the copy.
function editBytes(dir, file, change) {
  const path = join(dir, file)
  writeFileSync(path, change(readFileSync(path)))
}

const inWhy = (change) => (dir) => edit(dir, 'site/why.html', change)
const inCss = (change) => (dir) => edit(dir, 'site/styles.css', change)
const beforeBodyEnd = (html) => (h) => h.replace('</body>', `${html}</body>`)
const textOf = (file, pattern) => readFileSync(join(repo, file), 'utf8').match(pattern)[1]

const REJECTED = [
  // preview tags
  [
    'a duplicate og:title written content-first',
    inWhy((h) =>
      h.replace('</head>', '<meta content="Another title" property="og:title" /></head>'),
    ),
    /why\.html: og:title appears 2 times/,
  ],
  [
    'twitter:card summary',
    inWhy((h) => h.replace('summary_large_image', 'summary')),
    /twitter:card is summary/,
  ],
  [
    'an og:image on another origin',
    inWhy((h) =>
      h.replace(
        /(property="og:image"\s+content=")https:\/\/babystack\.pages\.dev/,
        '$1https://example.com',
      ),
    ),
    /og:image .* is not an absolute URL on https:\/\/babystack\.pages\.dev/,
  ],
  [
    'a wrong declared width',
    inWhy((h) => h.replace(/(property="og:image:width"\s+content=")1200/, '$11201')),
    /og:image:width is 1201 but the image is 1200/,
  ],
  [
    'an empty alt',
    inWhy((h) => h.replace(new RegExp(`(name="twitter:image:alt"\\s+content=)${ATTR}`), '$1""')),
    /why\.html: image alt text is empty/,
  ],
  [
    'an og tag written with name=',
    inWhy((h) => h.replace('property="og:site_name"', 'name="og:site_name"')),
    /og:site_name must be written with property=/,
  ],
  [
    'a twitter tag written with property=',
    inWhy((h) => h.replace('name="twitter:image"', 'property="twitter:image"')),
    /twitter:image must be written with name=/,
  ],
  [
    'a missing preview tag',
    inWhy((h) => h.replace('<meta property="og:site_name" content="babystack" />', '')),
    /why\.html: og:site_name is missing/,
  ],
  // titles, descriptions, canonicals
  [
    'a title shared by two pages',
    (d) => {
      const title = textOf('site/why.html', /<title>([^<]*)<\/title>/)
      edit(d, 'site/index.html', (h) =>
        h.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`),
      )
    },
    /duplicate title ".*" on/,
  ],
  [
    'a description shared by two pages',
    (d) => {
      const description = textOf(
        'site/why.html',
        new RegExp(`name="description"\\s+content=(${ATTR})`),
      )
      edit(d, 'site/index.html', (h) =>
        h.replace(new RegExp(`(name="description"\\s+content=)${ATTR}`), `$1${description}`),
      )
    },
    /duplicate description on/,
  ],
  [
    'a canonical for another address',
    inWhy((h) =>
      h.replace(
        '<link rel="canonical" href="https://babystack.pages.dev/why" />',
        '<link rel="canonical" href="https://babystack.pages.dev/other" />',
      ),
    ),
    /why\.html: canonical is .*other, expected .*\/why/,
  ],
  [
    'a missing canonical',
    inWhy((h) => h.replace(/<link rel="canonical"[^>]*>/, '')),
    /needs exactly one canonical link \(found 0\)/,
  ],
  [
    'an og:url that is not the canonical',
    inWhy((h) =>
      h.replace(
        '<meta property="og:url" content="https://babystack.pages.dev/why" />',
        '<meta property="og:url" content="https://babystack.pages.dev/other" />',
      ),
    ),
    /og:url .*other differs from the canonical/,
  ],
  // sitemap and pages
  [
    'a page missing from the sitemap',
    (d) => {
      cpSync(join(d, 'site/why.html'), join(d, 'site/extra.html'))
      edit(d, 'site/extra.html', (h) => h.replaceAll('/why"', '/extra"'))
    },
    /sitemap\.xml: does not list https:\/\/babystack\.pages\.dev\/extra/,
  ],
  [
    'a sitemap address with no page',
    (d) =>
      edit(d, 'site/sitemap.xml', (x) =>
        x.replace('</urlset>', '<url><loc>https://babystack.pages.dev/ghost</loc></url></urlset>'),
      ),
    /sitemap\.xml: lists .*\/ghost, which is not a page/,
  ],
  [
    'a broken internal link',
    inWhy(beforeBodyEnd('<a href="./nope.html">x</a>')),
    /why\.html: broken internal link \.\/nope\.html/,
  ],
  [
    'a broken internal link in single quotes',
    inWhy(beforeBodyEnd("<a href='./nope.html'>x</a>")),
    /why\.html: broken internal link \.\/nope\.html/,
  ],
  // 404.html
  [
    'a 404 page with no title',
    (d) => edit(d, 'site/404.html', (h) => h.replace(/<title>[^<]*<\/title>/, '')),
    /404\.html: needs exactly one non-empty title/,
  ],
  [
    'a 404 page with no description',
    (d) => edit(d, 'site/404.html', (h) => h.replace(/<meta\s+name="description"[^>]*>/, '')),
    /404\.html: needs exactly one non-empty description/,
  ],
  [
    'a 404 page with no link home',
    (d) => edit(d, 'site/404.html', (h) => h.replace('href="/"', 'href="/docs"')),
    /404\.html: needs a link home/,
  ],
  // the banner files
  [
    'og.png with IEND cut off',
    (d) => editBytes(d, 'site/assets/og.png', (b) => b.subarray(0, -12)),
    /og\.png: does not end with an IEND chunk/,
  ],
  [
    'a banner with a bad PNG signature',
    (d) =>
      editBytes(d, 'site/assets/og.png', (b) => {
        b[1] = 0x51
        return b
      }),
    /og\.png: is not a PNG \(bad signature\)/,
  ],
  [
    'a banner whose first chunk is not IHDR',
    (d) =>
      editBytes(d, 'site/assets/og.png', (b) => {
        b.write('IDAT', 12, 'latin1')
        return b
      }),
    /og\.png: does not start with an IHDR chunk/,
  ],
  [
    'a banner of the wrong pixel size',
    (d) =>
      editBytes(d, 'assets/social-preview.png', (b) => {
        b.writeUInt32BE(1281, 16)
        return b
      }),
    /social-preview\.png: is 1281x640, expected 1280x640/,
  ],
  [
    'a banner with an alpha channel',
    (d) =>
      editBytes(d, 'assets/social-preview.png', (b) => {
        b[25] = 6
        return b
      }),
    /social-preview\.png: has an alpha channel/,
  ],
  // the desktop scale
  [
    'a second zoom declaration',
    inCss((c) => `${c}\nbody { zoom: 1; }\n`),
    /needs exactly one zoom declaration \(found 2\)/,
  ],
  [
    'zoom under a width media query',
    inCss((c) =>
      c.replace(
        '@media (pointer: fine) {\n  :root {',
        '@media (pointer: fine) and (min-width: 700px) {\n  :root {',
      ),
    ),
    /must not depend on the window width/,
  ],
  [
    'zoom outside the pointer media query',
    inCss((c) => c.replace('@media (pointer: fine)', '@media (hover: hover)')),
    /must be inside @media \(pointer: fine\)/,
  ],
  [
    'a division by var(--site-zoom)',
    inCss((c) => c.replace('/ var(--zoom-applied))', '/ var(--site-zoom))')),
    /divided by var\(--site-zoom\)/,
  ],
  [
    'var(--site-zoom) used outside the --zoom-applied line',
    inCss((c) => `${c}\n.x { width: var(--site-zoom); }\n`),
    /var\(--site-zoom\) may only be used in the --zoom-applied declaration/,
  ],
  [
    '--site-zoom declared twice',
    inCss((c) => `${c}\n:root { --site-zoom: 1; }\n`),
    /--site-zoom must be declared once \(found 2\)/,
  ],
  [
    'a page setting zoom in a style attribute',
    inWhy((h) => h.replace('<body>', '<body style="zoom: 1">')),
    /why\.html: sets zoom; only styles\.css may/,
  ],
  [
    'a page setting zoom in a style element',
    inWhy((h) => h.replace('</head>', '<style>html { zoom: 1 }</style></head>')),
    /why\.html: sets zoom; only styles\.css may/,
  ],
]

const ACCEPTED = [
  [
    'a meta tag wrapped over several lines, content first',
    inWhy((h) =>
      h.replace(
        /<meta property="og:url" content="([^"]*)" \/>/,
        '<meta\n      content="$1"\n      property="og:url"\n    />',
      ),
    ),
  ],
  ['the word zoom in a CSS comment', inCss((c) => `/* zoom: 1; var(--site-zoom) */\n${c}`)],
  [
    'a broken link inside an HTML comment',
    inWhy(beforeBodyEnd('<!-- <a href="./nope.html">x</a> -->')),
  ],
  ['zoom inside an HTML comment', inWhy(beforeBodyEnd('<!-- body { zoom: 1 } -->'))],
  [
    'a data-src that points nowhere',
    inWhy(beforeBodyEnd('<img data-src="./nowhere.png" alt="" />')),
  ],
  [
    'a link to another host whose name starts with the site address',
    inWhy(beforeBodyEnd('<a href="https://babystack.pages.dev.example.com/nope">x</a>')),
  ],
  [
    'a broken link inside a comment whose opener is split by another comment',
    inWhy(beforeBodyEnd('<!<!-- x -->-- <a href="./nope.html">x</a> -->')),
  ],
  [
    'anchor, mailto, external and fragment links',
    inWhy(
      beforeBodyEnd(
        '<a href="#top">a</a><a href="mailto:a@b.c">b</a><a href="https://example.com/x">c</a><a href="/docs#top">d</a>',
      ),
    ),
  ],
]

test('the real site has no problems', () => {
  assert.deepEqual(checkSite(repo), [])
})

for (const [name, mutate, expected] of REJECTED) {
  test(`rejects: ${name}`, () => {
    const problems = problemsAfter(mutate)
    assert.ok(
      problems.some((p) => expected.test(p)),
      `expected a problem matching ${expected}, got:\n${problems.join('\n')}`,
    )
  })
}

for (const [name, mutate] of ACCEPTED) {
  test(`accepts: ${name}`, () => {
    assert.deepEqual(problemsAfter(mutate), [])
  })
}
