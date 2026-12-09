import type { Baseline, Instance } from '@babystack/core'
import { readBaselineSidecar } from './sidecar'

/** What {@link findRunningWith} needs: an engine that can rediscover a container, the project's name and
 * cache folder. Structural, so a fake works without Docker. */
export interface FindRunningDeps {
  readonly adapter: { discover(service: string): Promise<Instance | undefined> }
  readonly name: string
  readonly cacheDir: string
}

/**
 * The `findRunning` logic over an injected engine, so it is unit-testable like `wakeWith`. `currentHash`
 * computes the invalidation hash of the current inputs; it runs only once a baseline is found. A corrupt
 * sidecar throws `BASELINE_CORRUPT` rather than reading as "nothing is awake".
 */
export async function findRunningWith(
  deps: FindRunningDeps,
  currentHash: () => Promise<string>,
): Promise<{ instance: Instance; baseline: Baseline; stale: boolean } | undefined> {
  const { adapter, name, cacheDir } = deps
  const instance = await adapter.discover(name)
  if (instance === undefined) return undefined
  const baseline = await readBaselineSidecar(cacheDir, name)
  if (baseline === undefined) return undefined
  // `home`/`reset` do NOT rebuild (only `wake` does), so a changed migration/seed can't be fixed here — but
  // it MUST be signalled, or the agent loop keeps serving stale seed silently (the trust cliff). Compare the
  // current inputs' hash to the one this baseline was stamped with; the CLI surfaces `stale` as a warning.
  const stale = baseline.invalidation !== (await currentHash())
  return { instance, baseline, stale }
}
