import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const cli = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../src/cli', () => ({ run: cli.run }))

import { main } from '../src/main'

let stdout: ReturnType<typeof vi.spyOn>
let stderr: ReturnType<typeof vi.spyOn>
let exit: ReturnType<typeof vi.spyOn>
const originalExitCode = process.exitCode

beforeEach(() => {
  cli.run.mockReset()
  stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
  exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)
})

afterEach(() => {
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
})
