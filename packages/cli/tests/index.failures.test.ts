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

  it('UNEXPECTED: a thrown object with no prototype reports a string error instead of rejecting', async () => {
    runtime.wake.mockRejectedValue(Object.create(null))
    const result = await run(['wake', '--json'])
    const body = JSON.parse(result.output) as { code: string; error: unknown }
    expect(body.code).toBe('UNEXPECTED')
    expect(body.error).toBe('[object Object]')
  })
})

describe('baby --help and unknown arguments', () => {
  it('--help and -h print the usage text without running the command', async () => {
    for (const flag of ['--help', '-h']) {
      for (const argv of [
        ['wake', flag],
        [flag, 'sleep'],
        ['home', flag, '--json'],
      ]) {
        const result = await run(argv)
        expect(result.code).toBe(0)
        expect(result.output).toContain('Usage: baby <command>')
      }
    }
    expect(runtime.wake).not.toHaveBeenCalled()
    expect(runtime.sleep).not.toHaveBeenCalled()
    expect(runtime.findRunning).not.toHaveBeenCalled()
  })

  it('UNKNOWN_ARGUMENT: a misspelled flag, --rebuild off wake, and an extra word fail in JSON', async () => {
    const cases: [string[], string][] = [
      [['wake', '--rebuld', '--json'], 'unknown argument "--rebuld" for baby wake'],
      [['home', '--rebuild', '--json'], 'unknown argument "--rebuild" for baby home'],
      [['up', 'extra', '--json'], 'unknown argument "extra" for baby wake'],
    ]
    for (const [argv, error] of cases) {
      const result = await run(argv)
      expect(result.code).toBe(1)
      expect(JSON.parse(result.output)).toEqual({ ok: false, code: 'UNKNOWN_ARGUMENT', error })
    }
    expect(runtime.wake).not.toHaveBeenCalled()
    expect(runtime.findRunning).not.toHaveBeenCalled()
  })

  it('UNKNOWN_ARGUMENT: the human form names the argument and prints the usage text', async () => {
    const result = await run(['wake', '--rebuld'])
    expect(result.code).toBe(1)
    expect(result.output).toContain(
      'baby: unknown argument "--rebuld" for baby wake\n\nbaby — babystack CLI',
    )
    expect(runtime.wake).not.toHaveBeenCalled()
  })

  it('an unknown command is still UNKNOWN_COMMAND, even with an unknown flag', async () => {
    const result = await run(['frobnicate', '--nope', '--json'])
    expect(JSON.parse(result.output)).toMatchObject({ code: 'UNKNOWN_COMMAND' })
  })

  it('--rebuild is still accepted by wake and up', async () => {
    runtime.wake.mockResolvedValue({
      instance: { id: 'c1', host: '127.0.0.1', port: 3306 },
      alreadyRunning: false,
    })
    for (const command of ['wake', 'up']) {
      const result = await run([command, '--rebuild', '--json'])
      expect(result.code).toBe(0)
    }
    expect(runtime.wake).toHaveBeenCalledTimes(2)
    expect(runtime.wake).toHaveBeenCalledWith(undefined, undefined, { rebuild: true })
  })
})

describe('baby argument edge cases', () => {
  it('UNKNOWN_ARGUMENT: "--", a bare "-", "--flag=value", an empty word and "help" after a command are rejected', async () => {
    const cases: [string[], string][] = [
      [['wake', '--'], '--'],
      [['wake', '-'], '-'],
      [['--', 'wake'], '--'],
      [['wake', '--json=1'], '--json=1'],
      [['wake', ''], ''],
      [['wake', 'help'], 'help'],
    ]
    for (const [argv, arg] of cases) {
      const result = await run([...argv, '--json'])
      expect(JSON.parse(result.output)).toEqual({
        ok: false,
        code: 'UNKNOWN_ARGUMENT',
        error: `unknown argument "${arg}" for baby wake`,
      })
    }
    expect(runtime.wake).not.toHaveBeenCalled()
  })

  it('--help wins over an unknown command', async () => {
    const result = await run(['frobnicate', '--help'])
    expect(result.code).toBe(0)
    expect(result.output).toContain('Usage: baby <command>')
  })

  it('--help with --json prints the help text, not JSON', async () => {
    const result = await run(['wake', '--help', '--json'])
    expect(result.output).toContain('Usage: baby <command> [--json] [--help]')
  })

  it('UNKNOWN_COMMAND: names that exist on Object.prototype are not commands', async () => {
    for (const word of ['constructor', '__proto__']) {
      const result = await run([word, '--json'])
      expect(JSON.parse(result.output)).toMatchObject({ code: 'UNKNOWN_COMMAND' })
    }
  })

  it('UNEXPECTED: a revoked Proxy and a throwing message getter report a string error', async () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    const throwingMessage = {
      get message(): string {
        throw new Error('getter')
      },
    }
    for (const thrown of [proxy, throwingMessage]) {
      runtime.wake.mockRejectedValue(thrown)
      const body = JSON.parse((await run(['wake', '--json'])).output) as {
        code: string
        error: unknown
      }
      expect(body.code).toBe('UNEXPECTED')
      expect(typeof body.error).toBe('string')
    }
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
