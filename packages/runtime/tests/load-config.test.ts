import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BabystackError } from '@babystack/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/index'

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

  it('an existing config that imports a missing module is not reported as not-found', async () => {
    const file = join(dir, 'imports-missing.mjs')
    await writeFile(file, "import './does-not-exist.mjs'\nexport default {}\n")
    const error = await loadConfig(file).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as { code?: string }).code).not.toBe('CONFIG_NOT_FOUND')
  })
})
