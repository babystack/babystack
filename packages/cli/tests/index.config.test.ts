import { afterEach, describe, expect, it, vi } from 'vitest'
import { run } from '../src/index'

// No mocks: a missing config fails in `loadConfig`, before any Docker call.
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('baby with a missing config file', () => {
  it('CONFIG_NOT_FOUND: --json reports the code and the path it looked for', async () => {
    vi.stubEnv('BABYSTACK_CONFIG', '/nonexistent/folder/babystack.config.ts')
    const result = await run(['home', '--json'])
    expect(result.code).toBe(1)
    const body = JSON.parse(result.output) as { ok: boolean; code: string; error: string }
    expect(body.ok).toBe(false)
    expect(body.code).toBe('CONFIG_NOT_FOUND')
    expect(body.error).toContain('/nonexistent/folder/babystack.config.ts')
  })
})
