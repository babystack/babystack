// Checks the static site in site/: link-preview tags, titles and descriptions, canonicals, the sitemap, internal
// links, the two banner PNGs, and the single desktop-scale rule in styles.css.
//
// Run from anywhere: node scripts/site/check-site.mjs
// The pure checkSite(root) returns a list of problem strings (empty means clean); the command line prints each as
// `check-site: <problem>` on stderr and exits 1. How it works and every message: scripts/site/README.md.
import { Buffer } from 'node:buffer'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ORIGIN = 'https://babystack.pages.dev'
const OG_IMAGE_PATH = '/assets/og.png'
const BANNERS = [
  { file: 'site/assets/og.png', width: 1200, height: 630 },
  { file: 'assets/social-preview.png', width: 1280, height: 640 },
]
const REQUIRED_OG = [
  'og:type',
  'og:site_name',
  'og:title',
  'og:description',
  'og:url',
  'og:image',
  'og:image:width',
  'og:image:height',
  'og:image:alt',
]
const REQUIRED_TWITTER = [
  'twitter:card',
  'twitter:title',
  'twitter:description',
  'twitter:image',
  'twitter:image:alt',
]
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const IEND_CHUNK = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])

// ── html reading ────────────────────────────────────────────────────────────────────────────────

// One tag, tolerant of `>` inside quoted values and of line breaks anywhere (Prettier wraps long tags).
const tagPattern = (name) => new RegExp(`<${name}\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`, 'gi')

function attributes(source) {
  const attrs = {}
  for (const m of source.matchAll(/([^\s=/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3]
  }
  return attrs
}

function tags(html, name) {
  return [...html.matchAll(tagPattern(name))].map((m) => attributes(m[1]))
}

function normalize(text) {
  return text.replace(/\s+/g, ' ').trim()
}

// ── png reading ─────────────────────────────────────────────────────────────────────────────────

// Returns { width, height, hasAlpha } or { problem } for a file that is not a whole PNG.
function readPng(bytes) {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { problem: 'is not a PNG (bad signature)' }
  }
  if (bytes.subarray(12, 16).toString('latin1') !== 'IHDR') {
    return { problem: 'does not start with an IHDR chunk' }
  }
  if (!bytes.subarray(bytes.length - 12).equals(IEND_CHUNK)) {
    return { problem: 'does not end with an IEND chunk (cut off)' }
  }
  const colorType = bytes[25]
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    hasAlpha: colorType === 4 || colorType === 6,
  }
}

// ── links ───────────────────────────────────────────────────────────────────────────────────────

// Maps a link on a page to a file under site/, or null when it is not a local link. Extensionless links such as
// /docs are served from docs.html, and / from index.html.
function localTarget(siteDir, href) {
  let path = href
  if (path.startsWith(ORIGIN)) path = path.slice(ORIGIN.length) || '/'
  else if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('//')) return null
  path = path.replace(/[?#].*$/, '')
  if (path === '') return null
  const rel = path.startsWith('/') ? path.slice(1) : path
  const candidates = rel === '' || rel.endsWith('/') ? [`${rel}index.html`] : [rel, `${rel}.html`]
  return { candidates: candidates.map((c) => join(siteDir, c)), shown: href }
}

function checkLinks(siteDir, page, html, problems) {
  for (const m of html.matchAll(/\b(?:href|src)\s*=\s*"([^"]*)"/g)) {
    const target = localTarget(siteDir, m[1].trim())
    if (target && !target.candidates.some((c) => existsSync(c))) {
      problems.push(`${page}: broken internal link ${target.shown}`)
    }
  }
}

// ── pages ───────────────────────────────────────────────────────────────────────────────────────

function pageUrl(name) {
  return `${ORIGIN}/${name === 'index' ? '' : name}`
}

function checkPreviewTags(siteDir, page, name, html, problems) {
  const metas = tags(html, 'meta')
  const byKey = new Map()
  for (const meta of metas) {
    const key = meta.property ?? meta.name
    if (!key || !(key.startsWith('og:') || key.startsWith('twitter:'))) continue
    const wanted = key.startsWith('og:') ? 'property' : 'name'
    if (meta[wanted] !== key) {
      problems.push(`${page}: ${key} must be written with ${wanted}=`)
    }
    byKey.set(key, [...(byKey.get(key) ?? []), meta.content ?? ''])
  }
  for (const key of [...REQUIRED_OG, ...REQUIRED_TWITTER]) {
    if (!byKey.has(key)) problems.push(`${page}: ${key} is missing`)
  }
  for (const [key, values] of byKey) {
    if (values.length > 1) problems.push(`${page}: ${key} appears ${values.length} times`)
  }
  const one = (key) => (byKey.get(key)?.length === 1 ? byKey.get(key)[0].trim() : undefined)

  for (const key of [...REQUIRED_OG, ...REQUIRED_TWITTER]) {
    if (byKey.has(key) && !one(key) && byKey.get(key).length === 1) {
      problems.push(`${page}: ${key} is empty`)
    }
  }
  const card = one('twitter:card')
  if (card && card !== 'summary_large_image') {
    problems.push(`${page}: twitter:card is ${card}, expected summary_large_image`)
  }

  const ogImage = one('og:image')
  if (ogImage) {
    if (!ogImage.startsWith(`${ORIGIN}/`)) {
      problems.push(`${page}: og:image ${ogImage} is not an absolute URL on ${ORIGIN}`)
    } else if (ogImage !== ORIGIN + OG_IMAGE_PATH) {
      problems.push(`${page}: og:image is ${ogImage}, expected ${ORIGIN + OG_IMAGE_PATH}`)
    }
    const twitterImage = one('twitter:image')
    if (twitterImage && twitterImage !== ogImage) {
      problems.push(`${page}: twitter:image ${twitterImage} differs from og:image ${ogImage}`)
    }
    const file = join(siteDir, ogImage.slice(ORIGIN.length + 1))
    if (ogImage.startsWith(`${ORIGIN}/`) && existsSync(file)) {
      const png = readPng(readFileSync(file))
      if (!png.problem) {
        for (const [key, actual] of [
          ['og:image:width', png.width],
          ['og:image:height', png.height],
        ]) {
          const declared = one(key)
          if (declared && declared !== String(actual)) {
            problems.push(`${page}: ${key} is ${declared} but the image is ${actual}`)
          }
        }
      }
    } else if (ogImage.startsWith(`${ORIGIN}/`)) {
      problems.push(`${page}: og:image points at a file that does not exist (${ogImage})`)
    }
  }

  const url = pageUrl(name)
  const canonical = tags(html, 'link').filter((l) => l.rel === 'canonical')
  if (canonical.length !== 1) {
    problems.push(`${page}: needs exactly one canonical link (found ${canonical.length})`)
  } else if (canonical[0].href !== url) {
    problems.push(`${page}: canonical is ${canonical[0].href}, expected ${url}`)
  }
  const ogUrl = one('og:url')
  if (ogUrl && canonical.length === 1 && ogUrl !== canonical[0].href) {
    problems.push(`${page}: og:url ${ogUrl} differs from the canonical ${canonical[0].href}`)
  }

  const title = pageTitle(html)
  const description = pageDescription(html)
  for (const key of ['og:title', 'twitter:title']) {
    const v = one(key)
    if (v && title.length === 1 && v !== title[0])
      problems.push(`${page}: ${key} differs from the title`)
  }
  for (const key of ['og:description', 'twitter:description']) {
    const v = one(key)
    if (v && description.length === 1 && v !== description[0]) {
      problems.push(`${page}: ${key} differs from the description`)
    }
  }
}

function pageTitle(html) {
  return [...html.matchAll(/<title>([\s\S]*?)<\/title>/gi)].map((m) => normalize(m[1]))
}

function pageDescription(html) {
  return tags(html, 'meta')
    .filter((m) => m.name === 'description')
    .map((m) => (m.content ?? '').trim())
}

function checkNotFoundPage(siteDir, problems) {
  const file = join(siteDir, '404.html')
  if (!existsSync(file)) return problems.push('404.html: is missing')
  const html = readFileSync(file, 'utf8')
  const title = pageTitle(html)
  if (title.length !== 1 || !title[0]) problems.push('404.html: needs exactly one non-empty title')
  const description = pageDescription(html)
  if (description.length !== 1 || !description[0]) {
    problems.push('404.html: needs exactly one non-empty description')
  }
  const home = tags(html, 'a').some((a) =>
    ['/', './index.html', 'index.html', ORIGIN + '/'].includes(a.href),
  )
  if (!home) problems.push('404.html: needs a link home')
  checkLinks(siteDir, '404.html', html, problems)
}

function checkPages(siteDir, problems) {
  const names = readdirSync(siteDir)
    .filter((f) => f.endsWith('.html') && f !== '404.html')
    .map((f) => f.slice(0, -'.html'.length))
    .sort()

  const sitemapFile = join(siteDir, 'sitemap.xml')
  if (!existsSync(sitemapFile)) {
    problems.push('sitemap.xml: is missing')
  } else {
    const listed = new Set(
      [...readFileSync(sitemapFile, 'utf8').matchAll(/<loc>\s*([^<]*?)\s*<\/loc>/g)].map(
        (m) => m[1],
      ),
    )
    const expected = new Set(names.map(pageUrl))
    for (const url of expected) {
      if (!listed.has(url)) problems.push(`sitemap.xml: does not list ${url}`)
    }
    for (const url of listed) {
      if (!expected.has(url)) problems.push(`sitemap.xml: lists ${url}, which is not a page`)
    }
  }

  const titles = new Map()
  const descriptions = new Map()
  for (const name of names) {
    const page = `${name}.html`
    const html = readFileSync(join(siteDir, page), 'utf8')
    const title = pageTitle(html)
    if (title.length !== 1 || !title[0]) {
      problems.push(`${page}: needs exactly one non-empty title`)
    } else {
      titles.set(title[0], [...(titles.get(title[0]) ?? []), page])
    }
    const description = pageDescription(html)
    if (description.length !== 1 || !description[0]) {
      problems.push(`${page}: needs exactly one non-empty description`)
    } else {
      descriptions.set(description[0], [...(descriptions.get(description[0]) ?? []), page])
    }
    checkPreviewTags(siteDir, page, name, html, problems)
    checkAlt(page, html, problems)
    checkLinks(siteDir, page, html, problems)
  }
  for (const [text, pages] of titles) {
    if (pages.length > 1) problems.push(`duplicate title "${text}" on ${pages.join(', ')}`)
  }
  for (const pages of descriptions.values()) {
    if (pages.length > 1) problems.push(`duplicate description on ${pages.join(', ')}`)
  }
  checkNotFoundPage(siteDir, problems)
  return names
}

function checkAlt(page, html, problems) {
  const alts = tags(html, 'meta').filter(
    (m) => m.property === 'og:image:alt' || m.name === 'twitter:image:alt',
  )
  for (const alt of alts) {
    if (!(alt.content ?? '').trim()) problems.push(`${page}: image alt text is empty`)
  }
}

// ── banners ─────────────────────────────────────────────────────────────────────────────────────

function checkBanners(root, problems) {
  for (const { file, width, height } of BANNERS) {
    const path = join(root, file)
    if (!existsSync(path)) {
      problems.push(`${file}: is missing`)
      continue
    }
    const png = readPng(readFileSync(path))
    if (png.problem) {
      problems.push(`${file}: ${png.problem}`)
      continue
    }
    if (png.width !== width || png.height !== height) {
      problems.push(`${file}: is ${png.width}x${png.height}, expected ${width}x${height}`)
    }
    if (png.hasAlpha) problems.push(`${file}: has an alpha channel`)
  }
}

// ── the desktop scale ───────────────────────────────────────────────────────────────────────────

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
const ZOOM_DECLARATION = /(?<![\w-])zoom\s*:/

// The preludes (`@media (...)`, selectors) of every block that encloses position `index`.
function enclosingPreludes(css, index) {
  const stack = []
  let start = 0
  for (let i = 0; i < index; i++) {
    const c = css[i]
    if (c === '{') {
      stack.push(css.slice(start, i).trim())
      start = i + 1
    } else if (c === '}') {
      stack.pop()
      start = i + 1
    } else if (c === ';') {
      start = i + 1
    }
  }
  return stack
}

function checkZoom(siteDir, pages, problems) {
  const cssFile = join(siteDir, 'styles.css')
  if (!existsSync(cssFile)) return problems.push('styles.css: is missing')
  const css = stripComments(readFileSync(cssFile, 'utf8'))

  const zooms = [...css.matchAll(new RegExp(ZOOM_DECLARATION, 'g'))]
  if (zooms.length !== 1) {
    problems.push(`styles.css: needs exactly one zoom declaration (found ${zooms.length})`)
  }
  for (const zoom of zooms) {
    const preludes = enclosingPreludes(css, zoom.index)
    const media = preludes.filter((p) => p.startsWith('@media'))
    if (!media.some((p) => /\(\s*pointer\s*:\s*fine\s*\)/.test(p))) {
      problems.push('styles.css: the zoom declaration must be inside @media (pointer: fine)')
    }
    if (media.some((p) => /width/i.test(p))) {
      problems.push('styles.css: the zoom declaration must not depend on the window width')
    }
  }

  const declared = [...css.matchAll(/--site-zoom\s*:/g)].length
  if (declared !== 1)
    problems.push(`styles.css: --site-zoom must be declared once (found ${declared})`)

  for (const use of css.matchAll(/var\(\s*--site-zoom\s*[,)]/g)) {
    const before = css.slice(0, use.index)
    const declarationStart = Math.max(
      before.lastIndexOf(';'),
      before.lastIndexOf('{'),
      before.lastIndexOf('}'),
    )
    const declaration = before.slice(declarationStart + 1)
    if (/\/\s*$/.test(declaration)) {
      problems.push(
        'styles.css: a size is divided by var(--site-zoom); divide by var(--zoom-applied)',
      )
    } else if (!/^\s*--zoom-applied\s*:\s*$/.test(declaration)) {
      problems.push(
        'styles.css: var(--site-zoom) may only be used in the --zoom-applied declaration',
      )
    }
  }

  for (const name of pages) {
    const html = stripComments(readFileSync(join(siteDir, `${name}.html`), 'utf8'))
    if (ZOOM_DECLARATION.test(html)) problems.push(`${name}.html: sets zoom; only styles.css may`)
  }
}

// ── entry points ────────────────────────────────────────────────────────────────────────────────

/** Returns the list of problems with the site under `root` (the repository root); empty when it is clean. */
export function checkSite(root) {
  const siteDir = join(root, 'site')
  const problems = []
  const pages = checkPages(siteDir, problems)
  checkBanners(root, problems)
  checkZoom(siteDir, pages, problems)
  return problems
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  const problems = checkSite(root)
  for (const problem of problems) console.error(`check-site: ${problem}`)
  if (problems.length > 0) process.exit(1)
  console.log('check-site: ok')
}
