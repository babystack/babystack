import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Baseline } from '@babystack/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readBaselineSidecar } from '../src/sidecar'

// The baseline sidecar is a file the session layer trusts to name the dump to load, so it is validated, not
// cast. A real temp dir backs it; every rejection must name the sidecar path and the way to recover.

describe('readBaselineSidecar', () => {
  let cacheDir: string
  let sidecar: string

  const valid = (): Baseline => ({
    service: 'db',
    ref: join(cacheDir, 'baselines', 'db', 'dump.sql'),
    checksum: `sha256:${'b'.repeat(64)}`,
    createdAt: '2020-01-01T00:00:00.000Z',
    bytes: 12,
    invalidation: 'h1',
  })
  const write = (content: unknown): Promise<void> =>
    writeFile(sidecar, typeof content === 'string' ? content : JSON.stringify(content), 'utf8')

  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), 'bs-sidecar-'))
    await mkdir(join(cacheDir, 'baselines', 'db'), { recursive: true })
    sidecar = join(cacheDir, 'baselines', 'db', 'baseline.json')
  })
  afterEach(async () => {
    await rm(cacheDir, { recursive: true, force: true })
  })

  it('loads a valid sidecar', async () => {
    await write(valid())
    expect(await readBaselineSidecar(cacheDir, 'db')).toEqual(valid())
  })

  it('loads a sidecar that has only the required fields', async () => {
    const required: Baseline = {
      service: 'db',
      ref: valid().ref,
      checksum: valid().checksum,
      createdAt: valid().createdAt,
    }
    await write(required)
    expect(await readBaselineSidecar(cacheDir, 'db')).toEqual(required)
  })

  it('drops fields it does not know', async () => {
    await write({ ...valid(), extra: 'x' })
    expect(await readBaselineSidecar(cacheDir, 'db')).toEqual(valid())
  })

  it('says the sidecar could not be read, without advising a rebuild, on a read error other than absence', async () => {
    await rm(sidecar, { force: true })
    await mkdir(sidecar) // a directory where the file should be: readFile fails with EISDIR
    const error = await readBaselineSidecar(cacheDir, 'db').catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'BASELINE_CORRUPT' })
    expect((error as Error).message).toContain('could not be read (EISDIR)')
    expect((error as Error).message).toContain(sidecar)
    expect((error as Error).message).not.toContain('--rebuild')
  })

  it('returns undefined when there is no sidecar yet', async () => {
    await rm(join(cacheDir, 'baselines'), { recursive: true })
    expect(await readBaselineSidecar(cacheDir, 'db')).toBeUndefined()
  })

  const bad: [string, () => unknown][] = [
    ['invalid JSON', () => '{ not json'],
    ['a non-object', () => '[1, 2]'],
    ['a missing field', () => ({ ...valid(), createdAt: undefined })],
    ['a wrong type', () => ({ ...valid(), bytes: '12' })],
    ['a checksum not in sha256:<hex> form', () => ({ ...valid(), checksum: 'deadbeef' })],
    ['another service', () => ({ ...valid(), service: 'other' })],
    ['a ref outside the cache folder', () => ({ ...valid(), ref: '/etc/passwd' })],
    [
      'a ref that climbs out of the cache folder',
      () => ({ ...valid(), ref: join(cacheDir, 'baselines', '..', '..', 'elsewhere', 'dump.sql') }),
    ],
    [
      "another service's dump path",
      () => ({ ...valid(), ref: join(cacheDir, 'baselines', 'other', 'dump.sql') }),
    ],
    [
      'a different file inside the cache folder',
      () => ({ ...valid(), ref: join(cacheDir, 'baselines', 'db', 'other.sql') }),
    ],
  ]
  it.each(bad)('throws BASELINE_CORRUPT naming the path for %s', async (_label, make) => {
    await write(make())
    const error = await readBaselineSidecar(cacheDir, 'db').catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'BASELINE_CORRUPT' })
    expect((error as Error).message).toContain(sidecar)
    expect((error as Error).message).toContain('baby wake --rebuild')
  })
})
