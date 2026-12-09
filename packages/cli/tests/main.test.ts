import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const cli = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../src/cli', () => ({ run: cli.run }))

import { ignoreEpipe, main } from '../src/main'

const revokedProxy = (): object => {
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  return proxy
}

let stdout: ReturnType<typeof vi.spyOn>
let stderr: ReturnType<typeof vi.spyOn>
let exit: ReturnType<typeof vi.spyOn>
const originalArgv = process.argv
const originalExitCode = process.exitCode

beforeEach(() => {
  cli.run.mockReset()
  stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
  exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)
})

afterEach(() => {
  process.stdout.off('error', ignoreEpipe)
  process.argv = originalArgv
  vi.restoreAllMocks()
  process.exitCode = originalExitCode
})

describe('main', () => {
  it('writes the output and sets the exit code without calling process.exit', async () => {
    cli.run.mockResolvedValue({ code: 1, output: 'hello\n' })
    await main(['wake'])
    expect(cli.run).toHaveBeenCalledWith(['wake'])
    expect(stdout).toHaveBeenCalledWith('hello\n')
    expect(process.exitCode).toBe(1)
    expect(exit).not.toHaveBeenCalled()
  })

  it('reports a rejected run on stderr with exit code 1', async () => {
    cli.run.mockRejectedValue(new Error('kaboom'))
    await main([])
    expect(stderr).toHaveBeenCalledWith('baby: kaboom\n')
    expect(stdout).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(1)
    expect(exit).not.toHaveBeenCalled()
  })

  it('reports a rejection that is not an Error, even one with no prototype', async () => {
    cli.run.mockRejectedValue(Object.create(null))
    await main([])
    expect(stderr).toHaveBeenCalledWith('baby: [object Object]\n')
    expect(process.exitCode).toBe(1)
  })

  it('reports a revoked Proxy and a throwing message getter without throwing itself', async () => {
    const throwingMessage = {
      get message(): string {
        throw new Error('getter')
      },
    }
    for (const thrown of [revokedProxy(), throwingMessage]) {
      stderr.mockClear()
      cli.run.mockRejectedValue(thrown)
      await main([])
      expect(stderr).toHaveBeenCalledTimes(1)
      expect(String(stderr.mock.calls[0]?.[0])).toMatch(/^baby: .+\n$/)
      expect(process.exitCode).toBe(1)
    }
  })

  it('defaults to the process arguments', async () => {
    process.argv = ['node', 'baby', 'doctor', '--json']
    cli.run.mockResolvedValue({ code: 0, output: '' })
    await main()
    expect(cli.run).toHaveBeenCalledWith(['doctor', '--json'])
  })

  it('ignores EPIPE on stdout and rethrows any other stream error', () => {
    expect(() => ignoreEpipe(Object.assign(new Error('closed'), { code: 'EPIPE' }))).not.toThrow()
    expect(() => ignoreEpipe(Object.assign(new Error('disk'), { code: 'EIO' }))).toThrow('disk')
  })

  it('attaches the EPIPE handler to stdout', async () => {
    cli.run.mockResolvedValue({ code: 0, output: '' })
    await main([])
    expect(process.stdout.listeners('error')).toContain(ignoreEpipe)
  })
})
