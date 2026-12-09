import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BabystackError } from '@babystack/core'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadConfig, provisionStack } from '../src/index'

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'babystack-load-config-'))
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('loadConfig', () => {
  it('CONFIG_NOT_FOUND: a missing file reports the absolute path it looked for', async () => {
    const missing = join(dir, 'babystack.config.ts')
    const error = await loadConfig(missing).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(BabystackError)
    expect((error as BabystackError).code).toBe('CONFIG_NOT_FOUND')
    expect((error as BabystackError).message).toContain(missing)
  })

  it('CONFIG_NOT_FOUND: a path under a regular file (ENOTDIR) is reported as not found', async () => {
    const file = join(dir, 'not-a-folder')
    await writeFile(file, '')
    const missing = join(file, 'babystack.config.ts')
    const error = await loadConfig(missing).catch((e: unknown) => e)
    expect((error as BabystackError).code).toBe('CONFIG_NOT_FOUND')
    expect((error as BabystackError).message).toContain(missing)
  })

  it('an existing config that imports a missing module is not reported as not-found', async () => {
    const file = join(dir, 'imports-missing.mjs')
    await writeFile(file, "import './does-not-exist.mjs'\nexport default {}\n")
    const error = await loadConfig(file).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as { code?: string }).code).not.toBe('CONFIG_NOT_FOUND')
  })
})

describe('provisionStack (the Vitest global setup path)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('CONFIG_NOT_FOUND: a missing BABYSTACK_CONFIG fails before any Docker call', async () => {
    const missing = join(dir, 'nowhere', 'babystack.config.ts')
    vi.stubEnv('BABYSTACK_CONFIG', missing)
    const error = await provisionStack().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(BabystackError)
    expect((error as BabystackError).code).toBe('CONFIG_NOT_FOUND')
    expect((error as BabystackError).message).toContain(missing)
  })
})
