import { BabystackError } from '@babystack/core'
import type * as dockerModule from '@babystack/docker'
import type * as runtimeModule from '@babystack/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Docker-free: the runtime calls are stubbed so each command's failure path is driven directly.
const runtime = vi.hoisted(() => ({ findRunning: vi.fn(), wake: vi.fn(), sleep: vi.fn() }))
vi.mock('@babystack/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof runtimeModule>()),
  findRunning: runtime.findRunning,
  wake: runtime.wake,
  sleep: runtime.sleep,
}))
// `doctor` probes Docker through a real `DockerBackend`; report it unreachable so the run is deterministic.
vi.mock('@babystack/docker', async (importOriginal) => ({
  ...(await importOriginal<typeof dockerModule>()),
  DockerBackend: class {
    isAvailable = (): Promise<boolean> => Promise.resolve(false)
  },
}))

import { run } from '../src/index'

const NOT_AWAKE_MESSAGE = 'nothing is awake — run `baby wake` first'

beforeEach(() => {
  runtime.findRunning.mockReset()
  runtime.wake.mockReset()
  runtime.sleep.mockReset()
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

  it('UNEXPECTED: error is a string even when a thrown value carries a non-string message', async () => {
    runtime.wake.mockRejectedValue({ message: 42 })
    const result = await run(['wake', '--json'])
    const body = JSON.parse(result.output) as { code: string; error: unknown }
    expect(body.code).toBe('UNEXPECTED')
    expect(body.error).toBe('[object Object]')
  })

  it('sleep: a rejection reports its code like any other command', async () => {
    runtime.sleep.mockRejectedValue(new BabystackError('DISPOSE_FAILED', 'teardown failed'))
    const result = await run(['sleep', '--json'])
    expect(result.code).toBe(1)
    expect(JSON.parse(result.output)).toEqual({
      ok: false,
      code: 'DISPOSE_FAILED',
      error: 'teardown failed',
    })
  })

  it('sleep: with nothing awake exits 0 and reports disposed 0', async () => {
    runtime.sleep.mockResolvedValue(0)
    const result = await run(['sleep', '--json'])
    expect(result.code).toBe(0)
    expect(JSON.parse(result.output)).toEqual({ ok: true, disposed: 0 })
  })

  it('UNKNOWN_COMMAND: an unknown command reports it with no usage text in the JSON', async () => {
    const result = await run(['frobnicate', '--json'])
    expect(result.code).toBe(1)
    expect(JSON.parse(result.output)).toEqual({
      ok: false,
      code: 'UNKNOWN_COMMAND',
      error: 'unknown command "frobnicate"',
    })
  })

  it('CHECKS_FAILED: doctor with a failing check reports the code, names the checks and keeps them', async () => {
    const result = await run(['doctor', '--json'])
    expect(result.code).toBe(1)
    const body = JSON.parse(result.output) as {
      ok: boolean
      code: string
      error: string
      checks: { name: string; ok: boolean; warn?: boolean }[]
    }
    expect(body.ok).toBe(false)
    expect(body.code).toBe('CHECKS_FAILED')
    const failed = body.checks
      .filter((check) => !check.ok && check.warn !== true)
      .map((check) => check.name)
    expect(failed).toContain('docker')
    expect(body.error).toBe(`failed checks: ${failed.join(', ')}`)
    expect(body.checks.find((check) => check.name === 'docker')?.ok).toBe(false)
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
