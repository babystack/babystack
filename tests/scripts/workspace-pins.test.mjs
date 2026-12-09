// Every dependency between this repository's own packages is the exact pin `workspace:*`.
//
// The packages release together at one version, so the exact version `pnpm pack` writes into a tarball is the
// one that tarball was built with: a published package never resolves a newer sibling than it was tested
// against. A range such as `workspace:^` would let it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']
const isFamily = (name) => name === 'babystack' || name.startsWith('@babystack/')

export function badPins(manifest) {
  const bad = []
  for (const field of FIELDS) {
    for (const [name, range] of Object.entries(manifest[field] ?? {})) {
      if (isFamily(name) && range !== 'workspace:*')
        bad.push(`${manifest.name} ${field}.${name}: ${range}`)
    }
  }
  return bad
}

test('every sibling dependency in packages/* is exactly workspace:*', () => {
  const dirs = readdirSync(join(root, 'packages'), { withFileTypes: true }).filter((d) =>
    d.isDirectory(),
  )
  assert.ok(dirs.length > 0, 'no packages found')
  const bad = dirs.flatMap((d) =>
    badPins(JSON.parse(readFileSync(join(root, 'packages', d.name, 'package.json'), 'utf8'))),
  )
  assert.deepEqual(bad, [], `use the exact pin workspace:* between packages:\n${bad.join('\n')}`)
})

test('the check flags a caret range and a registry range, and passes the exact pin', () => {
  assert.deepEqual(badPins({ name: 'a', dependencies: { '@babystack/core': 'workspace:*' } }), [])
  assert.equal(badPins({ name: 'a', dependencies: { '@babystack/core': 'workspace:^' } }).length, 1)
  assert.equal(badPins({ name: 'a', peerDependencies: { babystack: '^0.1.0' } }).length, 1)
  assert.deepEqual(badPins({ name: 'a', dependencies: { zod: '^4.0.0' } }), [])
})
