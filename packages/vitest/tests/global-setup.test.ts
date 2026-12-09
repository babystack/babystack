import type { Stack } from '@babystack/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { teardown } from '../src/global-setup'

// Docker-free unit test for the teardown decision. The full provision→dispose loop is proven by the
// integration suite; here we pin the `test.cleanup` branching and the run-folder removal (a regression that
// disposed a `keep` container, skipped a `destroy`, or left the seed dump behind would otherwise ship green).

function fakeStack(dispose: () => Promise<void> = async () => {}): Stack {
  return {
    instance: { id: 'c1', service: 'db', engine: 'mysql', host: '127.0.0.1', port: 3306 },
    dispose,
  } as unknown as Stack
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('globalSetup teardown', () => {
  it("disposes the container by default (cleanup 'destroy')", async () => {
    const dispose = vi.fn(async () => {})
    await teardown(fakeStack(dispose), 'destroy', async () => {})
    expect(dispose).toHaveBeenCalledOnce()
  })

  it("keeps the container up (no dispose) when cleanup is 'keep'", async () => {
    const dispose = vi.fn(async () => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await teardown(fakeStack(dispose), 'keep', async () => {})
    expect(dispose).not.toHaveBeenCalled()
  })

  it("logs how to remove a kept container when cleanup is 'keep'", async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await teardown(fakeStack(), 'keep', async () => {})
    expect(log).toHaveBeenCalledOnce()
    expect(log.mock.calls[0]?.[0]).toContain('baby sleep')
  })

  it("removes the run's seed-dump folder in 'destroy' mode", async () => {
    const remove = vi.fn(async () => {})
    await teardown(fakeStack(), 'destroy', remove)
    expect(remove).toHaveBeenCalledOnce()
  })

  it("removes the run's seed-dump folder in 'keep' mode too", async () => {
    const remove = vi.fn(async () => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await teardown(fakeStack(), 'keep', remove)
    expect(remove).toHaveBeenCalledOnce()
  })

  it('still removes the folder when dispose throws, and the dispose error propagates', async () => {
    const remove = vi.fn(async () => {})
    const stack = fakeStack(async () => {
      throw new Error('dispose failed')
    })
    await expect(teardown(stack, 'destroy', remove)).rejects.toThrow('dispose failed')
    expect(remove).toHaveBeenCalledOnce()
  })

  it('warns and resolves when the folder cannot be removed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(
      teardown(fakeStack(), 'destroy', async () => {
        throw new Error('EBUSY')
      }),
    ).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledOnce()
    expect(warn.mock.calls[0]?.[0]).toContain('seed-dump folder')
  })

  it('lets the dispose error win when the folder cannot be removed either', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stack = fakeStack(async () => {
      throw new Error('dispose failed')
    })
    await expect(
      teardown(stack, 'destroy', async () => {
        throw new Error('EBUSY')
      }),
    ).rejects.toThrow('dispose failed')
  })
})
