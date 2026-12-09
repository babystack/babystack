import { run } from './cli'
import { safeMessage, safeString } from './safe-string'

/**
 * Ignores `EPIPE` on stdout (a reader such as `head` closed the pipe early, so there is nothing to report) and
 * rethrows any other stream error.
 */
export function ignoreEpipe(error: NodeJS.ErrnoException): void {
  if (error.code !== 'EPIPE') throw error
}

/**
 * The CLI's one I/O entry point, shared by both `baby` bins: runs `argv`, writes the output to stdout and
 * sets `process.exitCode` (never `process.exit`, so a large piped output is flushed before the process
 * ends). A rejected `run` is reported as `baby: <message>` on stderr with exit code 1.
 */
export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  process.stdout.off('error', ignoreEpipe) // once per process, even if main is called again
  process.stdout.on('error', ignoreEpipe)
  try {
    const result = await run(argv)
    process.stdout.write(result.output)
    process.exitCode = result.code
  } catch (error) {
    process.stderr.write(`baby: ${safeMessage(error) ?? safeString(error)}\n`)
    process.exitCode = 1
  }
}
