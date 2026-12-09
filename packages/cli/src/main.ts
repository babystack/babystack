import { run } from './cli'
import { safeString } from './safe-string'

/**
 * The CLI's one I/O entry point, shared by both `baby` bins: runs `argv`, writes the output to stdout and
 * sets `process.exitCode` (never `process.exit`, so a large piped output is flushed before the process
 * ends). A rejected `run` is reported as `baby: <message>` on stderr with exit code 1.
 */
export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  try {
    const result = await run(argv)
    process.stdout.write(result.output)
    process.exitCode = result.code
  } catch (error) {
    process.stderr.write(`baby: ${error instanceof Error ? error.message : safeString(error)}\n`)
    process.exitCode = 1
  }
}
