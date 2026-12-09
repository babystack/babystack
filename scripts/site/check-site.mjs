// Checks the static site in site/: link-preview tags, titles and descriptions, canonicals, the sitemap, internal
// links, the two banner PNGs, and the single desktop-scale rule in styles.css.
//
// Run from anywhere: node scripts/site/check-site.mjs
// The pure checkSite(root) returns a list of problem strings (empty means clean); the command line prints each as
// `check-site: <problem>` on stderr and exits 1. How it works and every message: scripts/site/README.md.
import { Buffer } from 'node:buffer'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { URL, fileURLToPath } from 'node:url'

export const ORIGIN = 'https://babystack.pages.dev'
const OG_IMAGE_URL = `${ORIGIN}/assets/og.png`
const BANNERS = [
  { file: 'site/assets/og.png', width: 1200, height: 630 },
  { file: 'assets/social-preview.png', width: 1280, height: 640 },
]
const OG_KEYS = [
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
const TWITTER_KEYS = [
  'twitter:card',
  'twitter:title',
  'twitter:description',
  'twitter:image',
  'twitter:image:alt',
]
// Elements that carry a link or a source in their href or src attribute.
const LINK_ELEMENTS = ['a', 'link', 'img', 'script', 'source']
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const IEND_CHUNK = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])

// ── small helpers ───────────────────────────────────────────────────────────────────────────────

function pushTo(map, key, value) {
  map.set(key, [...(map.get(key) ?? []), value])
}

// Removes every `<!-- … -->` (an unclosed one runs to the end), rescanning just before each cut so a `<!--`
// formed by joining the two sides is removed too.
const stripHtmlComments = (html) => {
  let out = html
  for (
    let start = out.indexOf('<!--');
    start !== -1;
    start = out.indexOf('<!--', Math.max(0, start - 3))
  ) {
    const end = out.indexOf('-->', start + 4)
    out = end === -1 ? out.slice(0, start) : out.slice(0, start) + out.slice(end + 3)
  }
  return out
}
const stripCssComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
const normalize = (text) => text.replace(/\s+/g, ' ').trim()
const readHtml = (path) => stripHtmlComments(readFileSync(path, 'utf8'))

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

const pageTitles = (html) =>
  [...html.matchAll(/<title>([\s\S]*?)<\/title>/gi)].map((m) => normalize(m[1]))

const pageDescriptions = (html) =>
  tags(html, 'meta')
    .filter((m) => m.name === 'description')
    .map((m) => (m.content ?? '').trim())

const pageUrl = (name) => `${ORIGIN}/${name === 'index' ? '' : name}`

/** The shared state of one run: where the site is, what has been found, and a read-once PNG cache. */
function createRun(root) {
  const pngs = new Map()
  return {
    root,
    siteDir: join(root, 'site'),
    problems: [],
    png(path) {
      if (!pngs.has(path)) pngs.set(path, readPng(readFileSync(path)))
      return pngs.get(path)
    },
  }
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

// The files a link on a page may resolve to, or null when it is not a local link. Extensionless links such as
// /docs are served from docs.html, and / from index.html.
function localCandidates(siteDir, href) {
  let path = href
  if (/^https?:\/\//i.test(path)) {
    // Compare origins, not a text prefix: https://babystack.pages.dev.example.com is another site.
    if (!URL.canParse(path) || new URL(path).origin !== ORIGIN) return null
    path = new URL(path).pathname
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('//')) return null
  path = path.replace(/[?#].*$/, '')
  if (path === '') return null
  const rel = path.startsWith('/') ? path.slice(1) : path
  const names = rel === '' || rel.endsWith('/') ? [`${rel}index.html`] : [rel, `${rel}.html`]
  return names.map((n) => join(siteDir, n))
}

function checkLinks(run, page, html) {
  for (const element of LINK_ELEMENTS) {
    for (const attrs of tags(html, element)) {
      for (const href of [attrs.href, attrs.src]) {
        if (href === undefined) continue
        const candidates = localCandidates(run.siteDir, href.trim())
        if (candidates && !candidates.some((c) => existsSync(c))) {
          run.problems.push(`${page}: broken internal link ${href.trim()}`)
        }
      }
    }
  }
}

// ── preview tags ────────────────────────────────────────────────────────────────────────────────

// Every og: and twitter: meta tag, as a Map from key to the (trimmed) contents found. Reports a tag written with
// the wrong attribute kind: og: tags use property=, twitter: tags use name=.
function collectPreviewTags(run, page, html) {
  const found = new Map()
  for (const meta of tags(html, 'meta')) {
    const key = meta.property ?? meta.name
    if (!key || !(key.startsWith('og:') || key.startsWith('twitter:'))) continue
    const attribute = key.startsWith('og:') ? 'property' : 'name'
    if (meta[attribute] !== key)
      run.problems.push(`${page}: ${key} must be written with ${attribute}=`)
    pushTo(found, key, (meta.content ?? '').trim())
  }
  return found
}

// Each required tag appears once and is not empty; the card is the large-image kind.
function checkPreviewTagSet(run, page, found) {
  for (const key of [...OG_KEYS, ...TWITTER_KEYS]) {
    const values = found.get(key)
    if (!values) run.problems.push(`${page}: ${key} is missing`)
    else if (values.length > 1) run.problems.push(`${page}: ${key} appears ${values.length} times`)
    else if (!values[0]) run.problems.push(`${page}: ${key} is empty`)
  }
  const card = found.get('twitter:card')?.[0]
  if (card && card !== 'summary_large_image') {
    run.problems.push(`${page}: twitter:card is ${card}, expected summary_large_image`)
  }
}

// The image address, its twitter twin, and the declared size against the PNG's own.
function checkPreviewImage(run, page, one) {
  const ogImage = one('og:image')
  if (!ogImage) return
  if (!ogImage.startsWith(`${ORIGIN}/`)) {
    run.problems.push(`${page}: og:image ${ogImage} is not an absolute URL on ${ORIGIN}`)
    return
  }
  if (ogImage !== OG_IMAGE_URL)
    run.problems.push(`${page}: og:image is ${ogImage}, expected ${OG_IMAGE_URL}`)
  const twitterImage = one('twitter:image')
  if (twitterImage && twitterImage !== ogImage) {
    run.problems.push(`${page}: twitter:image ${twitterImage} differs from og:image ${ogImage}`)
  }
  const file = join(run.siteDir, ogImage.slice(ORIGIN.length + 1))
  if (!existsSync(file)) {
    run.problems.push(`${page}: og:image points at a file that does not exist (${ogImage})`)
    return
  }
  const png = run.png(file)
  if (png.problem) return // reported once for the file, with the banners
  for (const [key, actual] of [
    ['og:image:width', png.width],
    ['og:image:height', png.height],
  ]) {
    const declared = one(key)
    if (declared && declared !== String(actual)) {
      run.problems.push(`${page}: ${key} is ${declared} but the image is ${actual}`)
    }
  }
}

function checkCanonical(run, page, name, html, one) {
  const url = pageUrl(name)
  const canonical = tags(html, 'link').filter((l) => l.rel === 'canonical')
  if (canonical.length !== 1) {
    run.problems.push(`${page}: needs exactly one canonical link (found ${canonical.length})`)
    return
  }
  if (canonical[0].href !== url)
    run.problems.push(`${page}: canonical is ${canonical[0].href}, expected ${url}`)
  const ogUrl = one('og:url')
  if (ogUrl && ogUrl !== canonical[0].href) {
    run.problems.push(`${page}: og:url ${ogUrl} differs from the canonical ${canonical[0].href}`)
  }
}

// The og: and twitter: titles and descriptions say the same as the page's own.
function checkTextAgreement(run, page, html, one) {
  const [title, ...moreTitles] = pageTitles(html)
  const [description, ...moreDescriptions] = pageDescriptions(html)
  for (const key of ['og:title', 'twitter:title']) {
    const value = one(key)
    if (value && title !== undefined && !moreTitles.length && value !== title) {
      run.problems.push(`${page}: ${key} differs from the title`)
    }
  }
  for (const key of ['og:description', 'twitter:description']) {
    const value = one(key)
    if (value && description !== undefined && !moreDescriptions.length && value !== description) {
      run.problems.push(`${page}: ${key} differs from the description`)
    }
  }
}

function checkPreview(run, page, name, html) {
  const found = collectPreviewTags(run, page, html)
  const one = (key) => (found.get(key)?.length === 1 ? found.get(key)[0] : undefined)
  checkPreviewTagSet(run, page, found)
  checkPreviewImage(run, page, one)
  checkCanonical(run, page, name, html, one)
  checkTextAgreement(run, page, html, one)
}

// ── pages ───────────────────────────────────────────────────────────────────────────────────────

/** The page names: every site/*.html except 404.html, without the extension. */
function pageNames(siteDir) {
  return readdirSync(siteDir)
    .filter((f) => f.endsWith('.html') && f !== '404.html')
    .map((f) => f.slice(0, -'.html'.length))
    .sort()
}

function checkSitemap(run, names) {
  const file = join(run.siteDir, 'sitemap.xml')
  if (!existsSync(file)) {
    run.problems.push('sitemap.xml: is missing')
    return
  }
  const listed = new Set(
    [...readFileSync(file, 'utf8').matchAll(/<loc>\s*([^<]*?)\s*<\/loc>/g)].map((m) => m[1]),
  )
  const expected = new Set(names.map(pageUrl))
  for (const url of expected) {
    if (!listed.has(url)) run.problems.push(`sitemap.xml: does not list ${url}`)
  }
  for (const url of listed) {
    if (!expected.has(url)) run.problems.push(`sitemap.xml: lists ${url}, which is not a page`)
  }
}

// A page has one non-empty title and one non-empty description; returns them for the uniqueness check.
function checkTitleAndDescription(run, page, html) {
  const titles = pageTitles(html)
  const descriptions = pageDescriptions(html)
  if (titles.length !== 1 || !titles[0])
    run.problems.push(`${page}: needs exactly one non-empty title`)
  if (descriptions.length !== 1 || !descriptions[0]) {
    run.problems.push(`${page}: needs exactly one non-empty description`)
  }
  return {
    title: titles.length === 1 ? titles[0] : '',
    description: descriptions.length === 1 ? descriptions[0] : '',
  }
}

function checkImageAlts(run, page, html) {
  for (const meta of tags(html, 'meta')) {
    if (
      (meta.property === 'og:image:alt' || meta.name === 'twitter:image:alt') &&
      !(meta.content ?? '').trim()
    ) {
      run.problems.push(`${page}: image alt text is empty`)
    }
  }
}

function checkPages(run, names) {
  const titles = new Map()
  const descriptions = new Map()
  for (const name of names) {
    const page = `${name}.html`
    const html = readHtml(join(run.siteDir, page))
    const text = checkTitleAndDescription(run, page, html)
    if (text.title) pushTo(titles, text.title, page)
    if (text.description) pushTo(descriptions, text.description, page)
    checkPreview(run, page, name, html)
    checkImageAlts(run, page, html)
    checkLinks(run, page, html)
  }
  for (const [text, pages] of titles) {
    if (pages.length > 1) run.problems.push(`duplicate title "${text}" on ${pages.join(', ')}`)
  }
  for (const pages of descriptions.values()) {
    if (pages.length > 1) run.problems.push(`duplicate description on ${pages.join(', ')}`)
  }
}

function checkNotFoundPage(run) {
  const file = join(run.siteDir, '404.html')
  if (!existsSync(file)) {
    run.problems.push('404.html: is missing')
    return
  }
  const html = readHtml(file)
  if (pageTitles(html).filter(Boolean).length !== 1)
    run.problems.push('404.html: needs exactly one non-empty title')
  if (pageDescriptions(html).filter(Boolean).length !== 1) {
    run.problems.push('404.html: needs exactly one non-empty description')
  }
  const homes = ['/', './index.html', 'index.html', `${ORIGIN}/`]
  if (!tags(html, 'a').some((a) => homes.includes(a.href)))
    run.problems.push('404.html: needs a link home')
  checkLinks(run, '404.html', html)
}

// ── banners ─────────────────────────────────────────────────────────────────────────────────────

function checkBanners(run) {
  for (const { file, width, height } of BANNERS) {
    const path = join(run.root, file)
    if (!existsSync(path)) {
      run.problems.push(`${file}: is missing`)
      continue
    }
    const png = run.png(path)
    if (png.problem) {
      run.problems.push(`${file}: ${png.problem}`)
      continue
    }
    if (png.width !== width || png.height !== height) {
      run.problems.push(`${file}: is ${png.width}x${png.height}, expected ${width}x${height}`)
    }
    if (png.hasAlpha) run.problems.push(`${file}: has an alpha channel`)
  }
}

// ── the desktop scale ───────────────────────────────────────────────────────────────────────────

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

function checkZoomDeclaration(run, css) {
  const zooms = [...css.matchAll(new RegExp(ZOOM_DECLARATION, 'g'))]
  if (zooms.length !== 1) {
    run.problems.push(`styles.css: needs exactly one zoom declaration (found ${zooms.length})`)
  }
  for (const zoom of zooms) {
    const media = enclosingPreludes(css, zoom.index).filter((p) => p.startsWith('@media'))
    if (!media.some((p) => /\(\s*pointer\s*:\s*fine\s*\)/.test(p))) {
      run.problems.push('styles.css: the zoom declaration must be inside @media (pointer: fine)')
    }
    if (media.some((p) => /width/i.test(p))) {
      run.problems.push('styles.css: the zoom declaration must not depend on the window width')
    }
  }
}

function checkSiteZoomUses(run, css) {
  const declared = [...css.matchAll(/--site-zoom\s*:/g)].length
  if (declared !== 1)
    run.problems.push(`styles.css: --site-zoom must be declared once (found ${declared})`)
  for (const use of css.matchAll(/var\(\s*--site-zoom\s*[,)]/g)) {
    const before = css.slice(0, use.index)
    const declaration = before.slice(
      Math.max(before.lastIndexOf(';'), before.lastIndexOf('{'), before.lastIndexOf('}')) + 1,
    )
    if (/\/\s*$/.test(declaration)) {
      run.problems.push(
        'styles.css: a size is divided by var(--site-zoom); divide by var(--zoom-applied)',
      )
    } else if (!/^\s*--zoom-applied\s*:\s*$/.test(declaration)) {
      run.problems.push(
        'styles.css: var(--site-zoom) may only be used in the --zoom-applied declaration',
      )
    }
  }
}

function checkZoom(run, names) {
  const cssFile = join(run.siteDir, 'styles.css')
  if (!existsSync(cssFile)) {
    run.problems.push('styles.css: is missing')
    return
  }
  const css = stripCssComments(readFileSync(cssFile, 'utf8'))
  checkZoomDeclaration(run, css)
  checkSiteZoomUses(run, css)
  for (const name of names) {
    if (ZOOM_DECLARATION.test(readHtml(join(run.siteDir, `${name}.html`)))) {
      run.problems.push(`${name}.html: sets zoom; only styles.css may`)
    }
  }
}

// ── entry points ────────────────────────────────────────────────────────────────────────────────

/** Returns the list of problems with the site under `root` (the repository root); empty when it is clean. */
export function checkSite(root) {
  const run = createRun(root)
  const names = pageNames(run.siteDir)
  checkSitemap(run, names)
  checkPages(run, names)
  checkNotFoundPage(run)
  checkBanners(run)
  checkZoom(run, names)
  return run.problems
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  const problems = checkSite(root)
  for (const problem of problems) console.error(`check-site: ${problem}`)
  if (problems.length > 0) process.exit(1)
  console.log('check-site: ok')
}
