import type { CleanupMode } from '@babystack/runtime'
import { provisionStack } from '@babystack/runtime'
import type { Stack } from '@babystack/core'
import type { ProvidedContext } from 'vitest'
import './provided'

// Vitest 4 stopped exporting `GlobalSetupContext`, so we type the slice we use structurally. The runtime
// object Vitest passes to globalSetup exposes `provide` across the whole `vitest >=2` peer range.
interface GlobalSetupContext {
  provide<K extends keyof ProvidedContext & string>(key: K, value: ProvidedContext[K]): void
}

/**
 * Tear the stack down honoring `test.cleanup`. 'keep' leaves the container up for inspection; 'destroy'
 * (the default) disposes. ('keep-on-failure' needs a run-result hook Vitest's globalSetup teardown doesn't
 * provide — it currently falls through to dispose.) Either way the run's seed-dump folder is then removed:
 * the data lives in the container, and nothing reads the dump after the run. A dispose error propagates; a
 * failed removal only warns and never replaces it. Exported so both branches are unit-testable without a
 * real Docker teardown.
 */
export async function teardown(
  stack: Stack,
  cleanup: CleanupMode,
  removeRunCache: () => Promise<void>,
): Promise<void> {
  try {
    if (cleanup === 'keep') {
      console.log(
        `babystack: keeping the container (test.cleanup: 'keep') — inspect it, then \`docker rm -f ${stack.instance.id}\` (or \`baby sleep\`).`,
      )
    } else {
      await stack.dispose()
    }
  } finally {
    try {
      await removeRunCache()
    } catch {
      console.warn(
        'babystack: could not remove the seed-dump folder under .babystack/cache/runs/; a later run removes it once it is a day old and its container is gone.',
      )
    }
  }
}

/**
 * Vitest `globalSetup` — runs ONCE in the main process. Provisions the seeded stack, hands its coordinates
 * to workers via `provide` (serializable — it crosses the process boundary to `setupFiles` via `inject`),
 * and returns the teardown. Wire it up with:
 *   `test: { globalSetup: ['@babystack/vitest/global-setup'], setupFiles: ['@babystack/vitest/setup'] }`
 */
export default async function babystackGlobalSetup({
  provide,
}: GlobalSetupContext): Promise<() => Promise<void>> {
  const { stack, cleanup, removeRunCache } = await provisionStack()
  provide('babystack', { instance: stack.instance, baseline: stack.baseline })
  return () => teardown(stack, cleanup, removeRunCache)
}
