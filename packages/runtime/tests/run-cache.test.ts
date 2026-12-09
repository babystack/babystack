import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BabystackConfig } from '@babystack/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createStackMock = vi.hoisted(() => vi.fn())
const findMock = vi.hoisted(() => vi.fn(async (): Promise<string[]> => []))

vi.mock('@babystack/core', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createStack: createStackMock,
}))
vi.mock('@babystack/docker', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  class AvailableDocker {
    isAvailable = async (): Promise<boolean> => true
    find = findMock
  }
  return { ...actual, DockerBackend: AvailableDocker }
})

import { provisionStack } from '../src/index'
import { sweepStaleRunCaches } from '../src/run-cache'

// Every path these tests delete lives under a mkdtemp folder they create.

const DAY = 24 * 60 * 60 * 1000
let base: string
let root: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'babystack-runs-'))
  root = join(base, 'runs')
  await mkdir(root)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(base, { recursive: true, force: true })
})

async function runFolder(
  name: string,
  ageMs: number,
  nowMs: number,
  parent = root,
): Promise<string> {
  const dir = join(parent, name)
  await mkdir(join(dir, 'baselines'), { recursive: true })
  await writeFile(join(dir, 'baselines', 'dump.sql'), 'INSERT INTO t VALUES (1);')
  const when = new Date(nowMs - ageMs)
  await utimes(dir, when, when)
  return dir
}

const notLive = async (_runId?: string): Promise<boolean> => false
const sweep = (
  nowMs: number,
  isRunLive: (runId: string) => Promise<boolean> = notLive,
): Promise<void> => sweepStaleRunCaches({ nowMs, isRunLive, root })

describe('sweepStaleRunCaches', () => {
  it('removes an old run folder whose container is gone', async () => {
    const now = Date.now()
    await runFolder('bs_aaaaaaaaaaaa', DAY + 1000, now)
    await sweep(now)
    expect(await readdir(root)).toEqual([])
  })

  it('keeps an old run folder whose container is still running', async () => {
    const now = Date.now()
    await runFolder('bs_aaaaaaaaaaaa', DAY + 1000, now)
    await sweep(now, async (id) => id === 'bs_aaaaaaaaaaaa')
    expect(await readdir(root)).toEqual(['bs_aaaaaaaaaaaa'])
  })

  it('keeps the folder when the liveness check throws', async () => {
    const now = Date.now()
    await runFolder('bs_aaaaaaaaaaaa', DAY + 1000, now)
    await sweep(now, async () => {
      throw new Error('docker unreachable')
    })
    expect(await readdir(root)).toEqual(['bs_aaaaaaaaaaaa'])
  })

  // A timestamp written and read back can drift by a fraction of a millisecond on some filesystems, so the two
  // boundary tests sit a second either side of 24 hours rather than on it.
  it('keeps a folder that is a second under 24 hours old', async () => {
    const now = Date.now()
    await runFolder('bs_aaaaaaaaaaaa', DAY - 1000, now)
    await sweep(now)
    expect(await readdir(root)).toEqual(['bs_aaaaaaaaaaaa'])
  })

  it('removes a folder that is a second over 24 hours old', async () => {
    const now = Date.now()
    await runFolder('bs_aaaaaaaaaaaa', DAY + 1000, now)
    await sweep(now)
    expect(await readdir(root)).toEqual([])
  })

  it('keeps an old folder whose name is not a run id', async () => {
    const now = Date.now()
    await runFolder('projects', 3 * DAY, now)
    await sweep(now)
    expect(await readdir(root)).toEqual(['projects'])
  })

  it('leaves a symlink to a directory and its target untouched', async () => {
    const now = Date.now()
    const target = await runFolder('bs_bbbbbbbbbbbb', 3 * DAY, now, join(base, 'outside-parent'))
    await symlink(target, join(root, 'bs_aaaaaaaaaaaa'))
    await sweep(now)
    expect(await readdir(root)).toEqual(['bs_aaaaaaaaaaaa'])
    expect(await readdir(join(target, 'baselines'))).toEqual(['dump.sql'])
  })

  it('ignores a plain file named like a run id', async () => {
    const now = Date.now()
    const file = join(root, 'bs_aaaaaaaaaaaa')
    await writeFile(file, 'x')
    const old = new Date(now - 3 * DAY)
    await utimes(file, old, old)
    await sweep(now)
    expect(await readdir(root)).toEqual(['bs_aaaaaaaaaaaa'])
  })

  it('tolerates a missing runs folder', async () => {
    await expect(
      sweepStaleRunCaches({ nowMs: Date.now(), isRunLive: notLive, root: join(base, 'absent') }),
    ).resolves.toBeUndefined()
  })

  it('keeps processing the rest when one folder fails', async () => {
    const now = Date.now()
    await runFolder('bs_aaaaaaaaaaaa', 2 * DAY, now)
    await runFolder('bs_bbbbbbbbbbbb', 2 * DAY, now)
    await sweep(now, async (id) => {
      if (id === 'bs_aaaaaaaaaaaa') throw new Error('boom')
      return false
    })
    expect(await readdir(root)).toEqual(['bs_aaaaaaaaaaaa'])
  })
})

describe('provisionStack run folder', () => {
  const config = {
    services: { db: { engine: 'mysql', baseline: { build: ['true'] } } },
  } as unknown as BabystackConfig
  let runs: string

  beforeEach(() => {
    vi.spyOn(process, 'cwd').mockReturnValue(base)
    runs = join(base, '.babystack', 'cache', 'runs')
    findMock.mockReset()
    findMock.mockResolvedValue([])
  })

  it('sweeps old run folders with no live container before provisioning', async () => {
    await runFolder('bs_cccccccccccc', 3 * DAY, Date.now(), runs)
    createStackMock.mockResolvedValueOnce({})
    await provisionStack(config)
    expect(await readdir(runs)).not.toContain('bs_cccccccccccc')
  })

  it('asks Docker for running containers labelled with the run id', async () => {
    await runFolder('bs_cccccccccccc', 3 * DAY, Date.now(), runs)
    createStackMock.mockResolvedValueOnce({})
    await provisionStack(config)
    expect(findMock).toHaveBeenCalledWith({ 'babystack.run': 'bs_cccccccccccc' })
  })

  it('keeps an old run folder whose container is still running', async () => {
    await runFolder('bs_cccccccccccc', 3 * DAY, Date.now(), runs)
    findMock.mockResolvedValue(['container-id'])
    createStackMock.mockResolvedValueOnce({})
    await provisionStack(config)
    expect(await readdir(runs)).toContain('bs_cccccccccccc')
  })

  it('keeps an old run folder when Docker cannot list containers', async () => {
    await runFolder('bs_cccccccccccc', 3 * DAY, Date.now(), runs)
    findMock.mockRejectedValue(new Error('docker ps failed'))
    createStackMock.mockResolvedValueOnce({})
    await provisionStack(config)
    expect(await readdir(runs)).toContain('bs_cccccccccccc')
  })

  it('removes its folder and rethrows when provisioning fails', async () => {
    createStackMock.mockRejectedValueOnce(new Error('boom'))
    await expect(provisionStack(config)).rejects.toThrow('boom')
    expect(await readdir(runs)).toEqual([])
  })

  it('returns a removeRunCache that deletes exactly its folder even after the cwd changes', async () => {
    createStackMock.mockResolvedValueOnce({})
    await runFolder('bs_dddddddddddd', 0, Date.now(), runs)
    const { removeRunCache } = await provisionStack(config)
    expect(await readdir(runs)).toHaveLength(2)
    vi.spyOn(process, 'cwd').mockReturnValue(tmpdir())
    await removeRunCache()
    expect(await readdir(runs)).toEqual(['bs_dddddddddddd'])
  })
})
