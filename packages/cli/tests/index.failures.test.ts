import { BabystackError } from '@babystack/core'
import type * as runtimeModule from '@babystack/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Docker-free: the runtime calls are stubbed so each command's failure path is driven directly.
const runtime = vi.hoisted(() => ({ findRunning: vi.fn(), wake: vi.fn() }))
vi.mock('@babystack/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof runtimeModule>()),
  findRunning: runtime.findRunning,
  wake: runtime.wake,
}))

import { run } from '../src/index'

const NOT_AWAKE_MESSAGE = 'nothing is awake — run `baby wake` first'

beforeEach(() => {
  runtime.findRunning.mockReset()
  runtime.wake.mockReset()
})

describe('baby --json failures', () => {
  it('CODE: a BabystackError reports its code as its own field, without a prefix on error', async () => {
    runtime.wake.mockRejectedValue(new BabystackError('DOCKER_UNAVAILABLE', 'Docker is down'))
    const result = await run(['wake', '--json'])
    expect(result.code).toBe(1)
    expect(JSON.parse(result.output)).toEqual({
      ok: false,
      code: 'DOCKER_UNAVAILABLE',
      error: 'Docker is down',
    })
  })

  it('NOT_AWAKE: nothing running reports NOT_AWAKE with the unchanged message', async () => {
    runtime.findRunning.mockResolvedValue(undefined)
    for (const command of ['home', 'reset']) {
      const result = await run([command, '--json'])
      expect(result.code).toBe(1)
      expect(JSON.parse(result.output)).toEqual({
        ok: false,
        code: 'NOT_AWAKE',
        error: NOT_AWAKE_MESSAGE,
      })
    }
  })

  it('UNEXPECTED: an error that is not a BabystackError reports UNEXPECTED with its message', async () => {
    runtime.wake.mockRejectedValue(new Error('kaboom'))
    const result = await run(['wake', '--json'])
    expect(result.code).toBe(1)
    expect(JSON.parse(result.output)).toEqual({ ok: false, code: 'UNEXPECTED', error: 'kaboom' })
  })

  it('UNEXPECTED: a thrown non-Error value is stringified', async () => {
    runtime.wake.mockRejectedValue('plain string')
    const result = await run(['wake', '--json'])
    expect(JSON.parse(result.output)).toEqual({
      ok: false,
      code: 'UNEXPECTED',
      error: 'plain string',
    })
  })
})

describe('baby human failures (unchanged)', () => {
  it('prefixes a BabystackError with its code', async () => {
    runtime.wake.mockRejectedValue(new BabystackError('DOCKER_UNAVAILABLE', 'Docker is down'))
    const result = await run(['wake'])
    expect(result.code).toBe(1)
    expect(result.output).toBe('baby: DOCKER_UNAVAILABLE: Docker is down\n')
  })

  it('prints a plain error as its message', async () => {
    runtime.wake.mockRejectedValue(new Error('kaboom'))
    const result = await run(['wake'])
    expect(result.code).toBe(1)
    expect(result.output).toBe('baby: kaboom\n')
  })

  it('prints the not-awake message without a code', async () => {
    runtime.findRunning.mockResolvedValue(undefined)
    const result = await run(['home'])
    expect(result.code).toBe(1)
    expect(result.output).toBe(`baby: ${NOT_AWAKE_MESSAGE}\n`)
  })
})
