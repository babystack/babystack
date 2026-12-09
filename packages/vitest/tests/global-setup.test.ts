import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Stack } from '@babystack/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { teardown } from '../src/global-setup'

// Docker-free unit test for the teardown decision. The full provision→dispose loop is proven by the
// integration suite; here we pin the `test.cleanup` branching (a regression that disposed a `keep` container
// — or skipped disposing a `destroy` one — would otherwise ship green).

function fakeStack(onDispose: () => void): Stack {
  return {
    instance: { id: 'c1', service: 'db', engine: 'mysql', host: '127.0.0.1', port: 3306 },
    dispose: async () => onDispose(),
  } as unknown as Stack
}

// The runs folder is resolved from the working directory; a temp dir stands in so only throwaway paths are deleted.
let project: string
let runDir: string
let runs: string
beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'babystack-vitest-'))
  vi.spyOn(process, 'cwd').mockReturnValue(project)
  runs = join(project, '.babystack', 'cache', 'runs')
  runDir = join(runs, 'bs_abc')
  await mkdir(join(runDir, 'baselines'), { recursive: true })
  await writeFile(join(runDir, 'baselines', 'dump.sql'), 'INSERT INTO t VALUES (1);')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(project, { recursive: true, force: true })
})

describe('globalSetup teardown', () => {
  it("disposes the container by default (cleanup 'destroy')", async () => {
    let disposed = 0
    await teardown(
      fakeStack(() => {
        disposed++
      }),
      'destroy',
      runDir,
    )
    expect(disposed).toBe(1)
  })

  it("removes the run's seed dump folder in 'destroy' mode", async () => {
    await teardown(
      fakeStack(() => {}),
      'destroy',
      runDir,
    )
    expect(await readdir(runs)).toEqual([])
  })

  it("removes the run's seed dump folder in 'keep' mode too", async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await teardown(
      fakeStack(() => {}),
      'keep',
      runDir,
    )
    expect(await readdir(runs)).toEqual([])
  })

  it("keeps the container up (no dispose) when cleanup is 'keep', and logs how to remove it", async () => {
    let disposed = 0
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await teardown(
      fakeStack(() => {
        disposed++
      }),
      'keep',
      runDir,
    )
    expect(disposed).toBe(0) // NOT torn down
    expect(log).toHaveBeenCalledOnce()
    expect(log.mock.calls[0]?.[0]).toContain('baby sleep')
    log.mockRestore()
  })
})
