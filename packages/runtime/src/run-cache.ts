import { randomBytes } from 'node:crypto'
import { lstat, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

// A Vitest run keeps its plaintext seed dump in `.babystack/cache/runs/<runId>/`. The folder is removed when
// the run ends; this module also clears the ones that interrupted runs left behind.

/** A run folder must be older than this before the sweep considers it abandoned. */
const RUN_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000

const RUN_ID_PATTERN = /^bs_[0-9a-f]{12}$/

/** A fresh run id; the only shape the sweep will ever remove. */
export function newRunId(): string {
  return `bs_${randomBytes(6).toString('hex')}`
}

/** The runs folder, under the directory Vitest runs from. */
function runsRoot(): string {
  return resolve('.babystack/cache', 'runs')
}

/** The absolute folder for a run id. */
export function runCachePath(runId: string, root: string = runsRoot()): string {
  return join(root, runId)
}

/** Remove one run folder by its absolute path (the path is fixed when the run starts, never re-resolved). */
export async function removeRunCacheDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

export interface SweepOptions {
  readonly nowMs: number
  /** True when the run still has a running container (its dump may be re-read). Throwing keeps the folder. */
  readonly isRunLive: (runId: string) => Promise<boolean>
  readonly root?: string
}

/**
 * Remove abandoned run folders. A folder goes only if it is named like a run id, is a real directory (not a
 * symlink), is more than 24 hours old, and its run has no running container. A watch-mode session re-reads
 * its dump for as long as its container lives, so age alone is not enough. Best effort: nothing here throws.
 */
export async function sweepStaleRunCaches(options: SweepOptions): Promise<void> {
  const root = options.root ?? runsRoot()
  let names: string[]
  try {
    names = await readdir(root)
  } catch {
    return
  }
  for (const name of names) {
    if (!RUN_ID_PATTERN.test(name)) continue
    const dir = join(root, name)
    try {
      const info = await lstat(dir)
      if (!info.isDirectory() || options.nowMs - info.mtimeMs <= RUN_CACHE_MAX_AGE_MS) continue
      if (await options.isRunLive(name)) continue
      await removeRunCacheDir(dir)
    } catch {
      // best effort: leave it for the next sweep
    }
  }
}
