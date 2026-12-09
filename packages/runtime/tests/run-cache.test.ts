import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BabystackConfig } from '@babystack/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createStackMock = vi.hoisted(() => vi.fn())

vi.mock('@babystack/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@babystack/core')>()),
  createStack: createStackMock,
}))
vi.mock('@babystack/docker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@babystack/docker')>()
  class AvailableDocker {
    isAvailable = async (): Promise<boolean> => true
  }
  return { ...actual, DockerBackend: AvailableDocker }
})

import {
  provisionStack,
  removeRunCache,
  RUN_CACHE_MAX_AGE_MS,
  sweepStaleRunCaches,
} from '../src/index'

// Every path these tests delete lives under a mkdtemp folder they create.

const HOUR = 60 * 60 * 1000
let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'babystack-runs-'))
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

async function runFolder(name: string, ageMs: number, nowMs: number): Promise<string> {
  const dir = join(root, name)
  await mkdir(join(dir, 'baselines'), { recursive: true })
  await writeFile(join(dir, 'baselines', 'dump.sql'), 'INSERT INTO t VALUES (1);')
  const when = new Date(nowMs - ageMs)
  await utimes(dir, when, when)
  return dir
}

describe('sweepStaleRunCaches', () => {
  it('removes a run folder older than 24 hours and keeps a fresh one', async () => {
    const now = Date.now()
    await runFolder('bs_old', RUN_CACHE_MAX_AGE_MS + HOUR, now)
    await runFolder('bs_fresh', HOUR, now)
    await sweepStaleRunCaches(now, root)
    expect(await readdir(root)).toEqual(['bs_fresh'])
  })

  it('ignores a plain file even when it is old', async () => {
    const now = Date.now()
    const file = join(root, 'notes.txt')
    await writeFile(file, 'x')
    const old = new Date(now - 3 * RUN_CACHE_MAX_AGE_MS)
    await utimes(file, old, old)
    await sweepStaleRunCaches(now, root)
    expect(await readdir(root)).toEqual(['notes.txt'])
  })

  it('tolerates a missing runs folder', async () => {
    await expect(sweepStaleRunCaches(Date.now(), join(root, 'absent'))).resolves.toBeUndefined()
  })
})

describe('removeRunCache', () => {
  it('removes a run folder and refuses a path outside the runs folder', async () => {
    const dir = await runFolder('bs_one', 0, Date.now())
    await removeRunCache(dir, root)
    expect(await readdir(root)).toEqual([])
    await expect(removeRunCache(join(root, '..'), root)).rejects.toThrow(/not a run folder/)
    await expect(removeRunCache(root, root)).rejects.toThrow(/not a run folder/)
  })
})

describe('provisionStack', () => {
  const config = {
    services: { db: { engine: 'mysql', baseline: { build: ['true'] } } },
  } as unknown as BabystackConfig

  it('removes the run folder and rethrows when provisioning fails', async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(root)
    createStackMock.mockRejectedValueOnce(new Error('boom'))
    await expect(provisionStack(config)).rejects.toThrow('boom')
    expect(await readdir(join(root, '.babystack', 'cache', 'runs'))).toEqual([])
  })

  it('returns the run folder it created when provisioning succeeds', async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(root)
    createStackMock.mockResolvedValueOnce({ instance: {}, baseline: {} })
    const { runCacheDir } = await provisionStack(config)
    expect(await readdir(join(root, '.babystack', 'cache', 'runs'))).toHaveLength(1)
    expect(runCacheDir).toContain(join(root, '.babystack', 'cache', 'runs', 'bs_'))
  })
})
