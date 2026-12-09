import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { BabystackError, type Baseline } from '@babystack/core'

// The baseline metadata sidecar — {ref, checksum, …}, NO secrets — so a later `baby home` can reload +
// integrity-check the baseline without re-running the seed. Lives beside the dump in the project cache dir.

const CHECKSUM_FORMAT = /^sha256:[0-9a-f]{64}$/

function baselineSidecarPath(cacheDir: string, service: string): string {
  return resolve(cacheDir, 'baselines', service, 'baseline.json')
}

/** The dump path the MySQL adapter writes for `service` under `cacheDir`; the only `ref` a sidecar may hold. */
function expectedDumpRef(cacheDir: string, service: string): string {
  return join(resolve(cacheDir), 'baselines', service, 'dump.sql')
}

export async function writeBaselineSidecar(
  cacheDir: string,
  service: string,
  baseline: Baseline,
): Promise<void> {
  // Write through the SAME path helper that readBaselineSidecar reads from — one derivation, so the write
  // and read can never diverge (a divergence would be a silent permanent cache miss, or a read of the wrong
  // file). It resolves to `<cacheDir>/baselines/<service>/baseline.json`, beside the adapter's dump.
  const path = baselineSidecarPath(cacheDir, service)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(baseline, null, 2), 'utf8')
}

/**
 * Read the baseline sidecar: `undefined` when there is none yet, the validated baseline otherwise. The
 * sidecar is a file on disk that later code trusts (it names the dump to load), so it is checked rather than
 * cast: valid JSON, every required field present with the right type, the checksum in the `sha256:<hex>`
 * form the adapter writes, `service` matching this service, and `ref` equal to exactly the dump path the
 * adapter writes for it. Fields it does not know are dropped. Invalid content throws `BASELINE_CORRUPT`
 * naming the file; a file that cannot be read for another reason (permissions, say) throws the same code
 * with a message that says so and does not advise a rebuild.
 */
export async function readBaselineSidecar(
  cacheDir: string,
  service: string,
): Promise<Baseline | undefined> {
  const path = baselineSidecarPath(cacheDir, service)
  const corrupt = (why: string, cause?: unknown): BabystackError =>
    new BabystackError(
      'BASELINE_CORRUPT',
      `baseline sidecar ${path} is unusable (${why}) — run "baby wake --rebuild" to rebuild it.`,
      cause === undefined ? undefined : { cause },
    )
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return undefined // no baseline yet
    throw new BabystackError(
      'BASELINE_CORRUPT',
      `baseline sidecar ${path} could not be read (${code ?? 'unknown error'}); check its permissions.`,
      { cause: error },
    )
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw corrupt('invalid JSON', error)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw corrupt('not a JSON object')
  }
  const f = parsed as Record<string, unknown>
  const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v !== ''
  if (!isNonEmptyString(f.service) || f.service !== service) {
    throw corrupt('"service" is missing or wrong')
  }
  if (!isNonEmptyString(f.ref)) throw corrupt('"ref" is missing or not a string')
  if (typeof f.checksum !== 'string' || !CHECKSUM_FORMAT.test(f.checksum)) {
    throw corrupt('"checksum" is missing or not sha256:<hex>')
  }
  if (!isNonEmptyString(f.createdAt)) throw corrupt('"createdAt" is missing or not a string')
  if (f.bytes !== undefined && typeof f.bytes !== 'number') throw corrupt('"bytes" is not a number')
  if (f.invalidation !== undefined && typeof f.invalidation !== 'string') {
    throw corrupt('"invalidation" is not a string')
  }
  if (f.ref !== expectedDumpRef(cacheDir, service)) {
    throw corrupt('"ref" is not this service\'s dump in the cache folder')
  }
  return {
    service: f.service,
    ref: f.ref,
    checksum: f.checksum,
    createdAt: f.createdAt,
    ...(f.bytes !== undefined && { bytes: f.bytes }),
    ...(f.invalidation !== undefined && { invalidation: f.invalidation }),
  }
}
