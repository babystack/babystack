import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Baseline, Instance } from '@babystack/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findRunningWith } from '../src/find-running'

const running: Instance = {
  id: 'running',
  service: 'db',
  engine: 'mysql',
  host: '127.0.0.1',
  port: 3306,
}

describe('findRunningWith', () => {
  let cacheDir: string
  let sidecar: string
  const engine = (instance: Instance | undefined) => ({ discover: async () => instance })
  const deps = (instance: Instance | undefined) => ({
    adapter: engine(instance),
    name: 'db',
    cacheDir,
  })
  const baseline = (): Baseline => ({
    service: 'db',
    ref: join(cacheDir, 'baselines', 'db', 'dump.sql'),
    checksum: `sha256:${'c'.repeat(64)}`,
    createdAt: '2020-01-01T00:00:00.000Z',
    invalidation: 'h1',
  })

  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), 'bs-find-'))
    await mkdir(join(cacheDir, 'baselines', 'db'), { recursive: true })
    sidecar = join(cacheDir, 'baselines', 'db', 'baseline.json')
  })
  afterEach(async () => {
    await rm(cacheDir, { recursive: true, force: true })
  })

  it('returns the container and baseline, not stale, when the hash matches', async () => {
    await writeFile(sidecar, JSON.stringify(baseline()), 'utf8')
    expect(await findRunningWith(deps(running), async () => 'h1')).toEqual({
      instance: running,
      baseline: baseline(),
      stale: false,
    })
  })

  it('reports stale when the current hash differs from the baseline stamp', async () => {
    await writeFile(sidecar, JSON.stringify(baseline()), 'utf8')
    expect(await findRunningWith(deps(running), async () => 'h2')).toMatchObject({ stale: true })
  })

  it('reports nothing awake when no container is running, without reading the sidecar', async () => {
    await writeFile(sidecar, '{ not json', 'utf8')
    expect(await findRunningWith(deps(undefined), async () => 'h1')).toBeUndefined()
  })

  it('reports nothing awake when a container runs but there is no sidecar yet', async () => {
    expect(await findRunningWith(deps(running), async () => 'h1')).toBeUndefined()
  })

  it('surfaces BASELINE_CORRUPT for a corrupt sidecar instead of reporting nothing is awake', async () => {
    await writeFile(sidecar, '{ not json', 'utf8')
    await expect(findRunningWith(deps(running), async () => 'h1')).rejects.toMatchObject({
      code: 'BASELINE_CORRUPT',
      message: expect.stringContaining(sidecar),
    })
  })
})
