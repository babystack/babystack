// The release audit against this repository's own `pnpm audit --prod --json`, as pnpm 12.26.0 printed it
// (captured, not written by hand). Every advisory in it reaches only the private example app, so none may block
// a release, whatever its severity.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { partition, publishableDirs, workspaceProjects } from '../../scripts/audit-release.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
const report = JSON.parse(
  readFileSync(join(HERE, 'fixtures', 'pnpm-12.26.0-audit-prod-examples-only.json'), 'utf8'),
)

test('advisories that reach only the example app are informational, not blocking', () => {
  const advisories = Object.values(report.advisories)
  assert.ok(advisories.length > 0, 'the fixture holds no advisory')
  const projects = workspaceProjects(readFileSync(join(ROOT, 'pnpm-lock.yaml'), 'utf8'))
  const published = publishableDirs(ROOT)
  // At "low" every advisory in the report is at or above the level, so every one must come out informational.
  const all = partition(advisories, published, projects, 'low')
  assert.deepEqual(
    all.blocking.map((a) => a.module_name),
    [],
  )
  assert.equal(all.informational.length, advisories.length)
  // At the release's own level, the high and critical ones are informational too.
  const atHigh = partition(advisories, published, projects, 'high')
  assert.equal(atHigh.blocking.length, 0)
  assert.equal(
    atHigh.informational.length,
    advisories.filter((a) => ['high', 'critical'].includes(a.severity)).length,
  )
})
