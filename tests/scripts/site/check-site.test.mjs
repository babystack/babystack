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

function edit(dir, file, change) {
  const path = join(dir, file)
  const before = readFileSync(path, 'utf8')
  const after = change(before)
  assert.notEqual(after, before, `the mutation changed nothing in ${file}`)
  writeFileSync(path, after)
}

const rejects = (name, mutate, expected) =>
  test(`rejects: ${name}`, () => {
    const problems = problemsAfter(mutate)
    assert.ok(
      problems.some((p) => expected.test(p)),
      `expected a problem matching ${expected}, got:\n${problems.join('\n')}`,
    )
  })

const accepts = (name, mutate) =>
  test(`accepts: ${name}`, () => {
    assert.deepEqual(problemsAfter(mutate), [])
  })

test('the real site has no problems', () => {
  assert.deepEqual(checkSite(repo), [])
})

rejects(
  'a duplicate og:title written content-first',
  (d) =>
    edit(d, 'site/why.html', (h) =>
      h.replace('</head>', '<meta content="Another title" property="og:title" /></head>'),
    ),
  /why\.html: og:title appears 2 times/,
)
rejects(
  'twitter:card summary',
  (d) => edit(d, 'site/why.html', (h) => h.replace('summary_large_image', 'summary')),
  /twitter:card is summary/,
)
rejects(
  'an og:image on another origin',
  (d) =>
    edit(d, 'site/why.html', (h) =>
      h.replace(
        /(property="og:image"\s+content=")https:\/\/babystack\.pages\.dev/,
        '$1https://example.com',
      ),
    ),
  /og:image .* is not an absolute URL on https:\/\/babystack\.pages\.dev/,
)
rejects(
  'og.png with IEND cut off',
  (d) => {
    const path = join(d, 'site/assets/og.png')
    writeFileSync(path, readFileSync(path).subarray(0, -12))
  },
  /og\.png: does not end with an IEND chunk/,
)
rejects(
  'a wrong declared width',
  (d) =>
    edit(d, 'site/why.html', (h) =>
      h.replace(/(property="og:image:width"\s+content=")1200/, '$11201'),
    ),
  /og:image:width is 1201 but the image is 1200/,
)
rejects(
  'an empty alt',
  (d) =>
    edit(d, 'site/why.html', (h) =>
      h.replace(/(name="twitter:image:alt"\s+content=)(?:"[^"]*"|'[^']*')/, '$1""'),
    ),
  /why\.html: image alt text is empty/,
)
rejects(
  'a broken internal link',
  (d) =>
    edit(d, 'site/why.html', (h) => h.replace('</body>', '<a href="./nope.html">x</a></body>')),
  /why\.html: broken internal link \.\/nope\.html/,
)
rejects(
  'a page missing from the sitemap',
  (d) => {
    cpSync(join(d, 'site/why.html'), join(d, 'site/extra.html'))
    edit(d, 'site/extra.html', (h) => h.replaceAll('/why"', '/extra"'))
  },
  /sitemap\.xml: does not list https:\/\/babystack\.pages\.dev\/extra/,
)
rejects(
  'a second zoom declaration',
  (d) => edit(d, 'site/styles.css', (c) => `${c}\nbody { zoom: 1; }\n`),
  /needs exactly one zoom declaration \(found 2\)/,
)
rejects(
  'zoom under a width media query',
  (d) =>
    edit(d, 'site/styles.css', (c) =>
      c.replace(
        '@media (pointer: fine) {\n  :root {',
        '@media (pointer: fine) and (min-width: 700px) {\n  :root {',
      ),
    ),
  /must not depend on the window width/,
)
rejects(
  'zoom outside the pointer media query',
  (d) =>
    edit(d, 'site/styles.css', (c) => c.replace('@media (pointer: fine)', '@media (hover: hover)')),
  /must be inside @media \(pointer: fine\)/,
)
rejects(
  'a division by var(--site-zoom)',
  (d) =>
    edit(d, 'site/styles.css', (c) => c.replace('/ var(--zoom-applied))', '/ var(--site-zoom))')),
  /divided by var\(--site-zoom\)/,
)

accepts('a meta tag wrapped over several lines, content first', (d) =>
  edit(d, 'site/why.html', (h) =>
    h.replace(
      /<meta property="og:url" content="([^"]*)" \/>/,
      '<meta\n      content="$1"\n      property="og:url"\n    />',
    ),
  ),
)
accepts('the word zoom in a CSS comment', (d) =>
  edit(d, 'site/styles.css', (c) => `/* zoom: 1; var(--site-zoom) */\n${c}`),
)
