import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { BabystackError, type BabystackErrorCode } from '@babystack/core'
import { DockerBackend, NodeCommandRunner, SystemClock } from '@babystack/docker'
import {
  ensureEnv,
  findRunning,
  leaseEnv,
  loadConfig,
  resolveMysqlService,
  sleep,
  wake,
} from '@babystack/runtime'
import { safeMessage, safeString } from './safe-string'

/** Canonical `baby` commands (friendly aliases below). All support `--json` for CI/agents. */
export const COMMANDS = ['doctor', 'wake', 'home', 'reset', 'sleep'] as const
export type Command = (typeof COMMANDS)[number]

/** Friendly aliases → canonical command. */
const ALIASES: Readonly<Record<string, Command>> = { up: 'wake', down: 'sleep', env: 'home' }

/** The CLI's single lease key — one seeded DB per project session (what `baby reset` re-freshens). */
const AGENT_KEY = 'agent'

/**
 * The `code` of a `--json` failure: a `BabystackError` code, or one of the CLI-only codes (not core error
 * codes): `UNEXPECTED` for any other thrown value, `NOT_AWAKE` when nothing is running, `CHECKS_FAILED` for a
 * failing `baby doctor`, `UNKNOWN_COMMAND` for a command that does not exist, `UNKNOWN_ARGUMENT` for a flag
 * or word the command does not accept.
 */
type CliErrorCode =
  | BabystackErrorCode
  | 'UNEXPECTED'
  | 'NOT_AWAKE'
  | 'CHECKS_FAILED'
  | 'UNKNOWN_COMMAND'
  | 'UNKNOWN_ARGUMENT'

export interface RunResult {
  readonly code: number
  readonly output: string
}

const HELP = [
  'baby — babystack CLI',
  '',
  'Usage: baby <command> [--json] [--help]',
  '',
  'Commands:',
  '  doctor         check Docker, Node, and your babystack.config.ts',
  '  wake   (up)    provision + seed a real MySQL and leave it running (--rebuild forces a fresh baseline)',
  '  home   (env)   print an eval-able DATABASE_URL for the running stack',
  '  reset          reload a pristine DB from the baseline (the agent’s undo)',
  '  sleep  (down)  dispose this project’s running stack',
  '',
  '  eval "$(baby home)"   # then your app/tests just read DATABASE_URL',
  '',
].join('\n')

const asJsonText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`
/** Single-quote a value for safe `eval` in a POSIX shell. */
const shellQuote = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`

/** Flags every command accepts; `--rebuild` is accepted only by the commands in `REBUILD_COMMANDS`. */
const GLOBAL_FLAGS: readonly string[] = ['--json', '--help', '-h']
const REBUILD_COMMANDS: readonly Command[] = ['wake']

/** The first argument the command does not accept, or `undefined` when every argument is known. */
function findUnknownArgument(
  argv: readonly string[],
  wordIndex: number,
  cmd: Command,
): string | undefined {
  return argv.find(
    (arg, index) =>
      index !== wordIndex &&
      !GLOBAL_FLAGS.includes(arg) &&
      !(arg === '--rebuild' && REBUILD_COMMANDS.includes(cmd)),
  )
}

/** `instanceof` that is false instead of throwing for a revoked Proxy. */
function instanceOfBabystackError(error: unknown): error is BabystackError {
  try {
    return error instanceof BabystackError
  } catch {
    return false
  }
}

/** The canonical command for a command word or alias, or `undefined` when there is none. */
function toCommand(word: string): Command | undefined {
  const candidate = Object.hasOwn(ALIASES, word) ? ALIASES[word] : word
  return COMMANDS.find((command) => command === candidate)
}

/**
 * argv → result (`main` handles process I/O). Async: every real command talks to Docker. Help, unknown
 * commands and unknown arguments are Docker-free (unit-tested); the rest are covered by the integration test.
 */
export async function run(argv: readonly string[]): Promise<RunResult> {
  const json = argv.includes('--json')
  const rebuild = argv.includes('--rebuild')
  const rawIndex = argv.findIndex((arg) => !arg.startsWith('-'))
  const raw = argv[rawIndex]
  const wantsHelp = argv.includes('--help') || argv.includes('-h')
  if (wantsHelp || raw === undefined || raw === 'help') return { code: 0, output: HELP }

  const cmd = toCommand(raw)
  if (cmd === undefined) {
    return json
      ? jsonFailure('UNKNOWN_COMMAND', `unknown command "${raw}"`)
      : { code: 1, output: `baby: unknown command "${raw}"\n\n${HELP}` }
  }
  const unknown = findUnknownArgument(argv, rawIndex, cmd)
  if (unknown !== undefined) {
    const message = `unknown argument "${unknown}" for baby ${cmd}`
    return json
      ? jsonFailure('UNKNOWN_ARGUMENT', message)
      : { code: 1, output: `baby: ${message}\n\n${HELP}` }
  }
  try {
    switch (cmd) {
      case 'doctor':
        return await doctor(json)
      case 'wake':
        return await wakeCommand(json, rebuild)
      case 'home':
        return await homeCommand(json)
      case 'reset':
        return await resetCommand(json)
      case 'sleep':
        return await sleepCommand(json)
    }
  } catch (error) {
    if (instanceOfBabystackError(error)) {
      return failure(json, error.code, error.message, `${error.code}: ${error.message}`)
    }
    return failure(json, 'UNEXPECTED', safeMessage(error) ?? safeString(error))
  }
}

/** The one shape of a `--json` failure: `{ ok: false, code, error, ...extra }`, exit code 1. */
function jsonFailure(
  code: CliErrorCode,
  message: string,
  extra: Record<string, unknown> = {},
): RunResult {
  return { code: 1, output: asJsonText({ ok: false, code, error: message, ...extra }) }
}

/**
 * The one builder of every failure. `--json`: `{ ok: false, code, error }` with the bare message; human:
 * `baby: <humanText>` (defaults to the message). Exit code is always 1.
 */
function failure(
  json: boolean,
  code: CliErrorCode,
  message: string,
  humanText: string = message,
): RunResult {
  return json ? jsonFailure(code, message) : { code: 1, output: `baby: ${humanText}\n` }
}

function notAwake(json: boolean): RunResult {
  return failure(json, 'NOT_AWAKE', 'nothing is awake — run `baby wake` first')
}

async function wakeCommand(json: boolean, rebuild: boolean): Promise<RunResult> {
  const { instance, alreadyRunning } = await wake(undefined, undefined, { rebuild })
  if (json) {
    return {
      code: 0,
      output: asJsonText({
        ok: true,
        alreadyRunning,
        container: instance.id,
        host: instance.host,
        port: instance.port,
      }),
    }
  }
  return {
    code: 0,
    output: `baby: ${alreadyRunning ? 'already awake' : 'awake'} — real MySQL on ${instance.host}:${instance.port}. Run \`baby home\` for a connection URL.\n`,
  }
}

async function homeCommand(json: boolean): Promise<RunResult> {
  const running = await findRunning()
  if (running === undefined) return notAwake(json)
  // NON-DESTRUCTIVE: create + seed the agent DB only if it doesn't exist yet; otherwise just return its
  // URL. The DB name is stable, so re-running `home` is safe (it never wipes work) — only `reset` wipes.
  const env = await ensureEnv(running.instance, running.baseline, AGENT_KEY)
  // `home` can't rebuild (only `wake` does), but if the seed inputs changed it MUST say so — else the agent
  // loop keeps consuming stale seed silently (the trust cliff).
  const warn = running.stale
    ? 'babystack: seed inputs changed since `baby wake` — this URL may serve STALE seed; run `baby wake` to refresh.'
    : undefined
  if (json) {
    return {
      code: 0,
      output: asJsonText({ ok: true, env, ...(warn ? { stale: true, warning: warn } : {}) }),
    }
  }
  const exports = Object.entries(env)
    .map(([key, value]) => `export ${key}=${shellQuote(value)}`)
    .join('\n')
  // A leading `#` line is inert under `eval "$(baby home)"` yet visible when run directly.
  return { code: 0, output: `${warn ? `# ${warn}\n` : ''}${exports}\n` }
}

async function resetCommand(json: boolean): Promise<RunResult> {
  const running = await findRunning()
  if (running === undefined) return notAwake(json)
  // Re-lease the SAME key: drop + recreate + reload the baseline → pristine, with no container re-provision.
  // The connection URL is unchanged, so an agent can reset between attempts and keep using its DATABASE_URL.
  await leaseEnv(running.instance, running.baseline, AGENT_KEY)
  // Reset reloads the CURRENT baseline — which is stale if inputs changed since `baby wake`. Say so.
  const warn = running.stale
    ? 'seed inputs changed since `baby wake` — reset restored the OLD baseline; run `baby wake` to rebuild.'
    : undefined
  if (json) {
    return {
      code: 0,
      output: asJsonText({
        ok: true,
        reset: true,
        ...(warn ? { stale: true, warning: warn } : {}),
      }),
    }
  }
  return {
    code: 0,
    output: `${warn ? `baby: ⚠ ${warn}\n` : ''}baby: reset — the database is back to the pristine baseline.\n`,
  }
}

async function sleepCommand(json: boolean): Promise<RunResult> {
  const disposed = await sleep()
  if (json) return { code: 0, output: asJsonText({ ok: true, disposed }) }
  return {
    code: 0,
    output: disposed > 0 ? 'baby: asleep — container disposed.\n' : 'baby: nothing was awake.\n',
  }
}

export interface Check {
  readonly name: string
  readonly ok: boolean
  readonly detail: string
  /** A warning is shown but does NOT fail the preflight (heuristics live here). */
  readonly warn?: boolean
}

/** The real Docker-reachability probe (shells out to `docker info`). */
function dockerReachable(): Promise<boolean> {
  return new DockerBackend({
    runner: new NodeCommandRunner(),
    clock: new SystemClock(),
  }).isAvailable()
}

/** Run every preflight check (node · docker · config · env-read) and return them in display order.
 * Exported so the check set + verdicts are testable without going through the formatted `doctor` output; the
 * Docker probe is injectable so unit tests stay deterministic (no real `docker info` I/O). */
export async function doctorChecks(
  dockerAvailable: () => Promise<boolean> = dockerReachable,
): Promise<Check[]> {
  const nodeMajor = Number(process.versions.node.split('.')[0])
  const dockerOk = await dockerAvailable()
  return [
    {
      name: 'node',
      ok: nodeMajor >= 22, // engines: >=22 (Node 20 is EOL); CI tests on 22 & 24
      detail: `v${process.versions.node} (needs >=22; tested on 22, 24)`,
    },
    {
      name: 'docker',
      ok: dockerOk,
      detail: dockerOk ? 'engine reachable' : 'not reachable — is Docker running?',
    },
    await configCheck(),
    await baselineCacheCheck(),
    await envReadCheck(),
  ]
}

async function doctor(json: boolean): Promise<RunResult> {
  const checks = await doctorChecks()
  const failed = checks.some((c) => !c.ok && c.warn !== true)
  if (json) {
    if (!failed) return { code: 0, output: asJsonText({ ok: true, checks }) }
    const names = checks.filter((c) => !c.ok && c.warn !== true).map((c) => c.name)
    return jsonFailure('CHECKS_FAILED', `failed checks: ${names.join(', ')}`, { checks })
  }
  const mark = (c: Check): string => (c.ok ? '✔' : c.warn ? '⚠' : '✗')
  const lines = checks.map((c) => `  ${mark(c)} ${c.name.padEnd(9)} ${c.detail}`)
  return {
    code: failed ? 1 : 0,
    output: `baby doctor\n\n${lines.join('\n')}\n\n${failed ? 'some checks failed.' : 'all good.'}\n`,
  }
}

async function configCheck(): Promise<Check> {
  try {
    const { name, service } = resolveMysqlService(await loadConfig())
    return {
      name: 'config',
      ok: true,
      detail: `1 service: ${name} → ${service.image ?? 'mysql:8.4'}`,
    }
  } catch (error) {
    return { name: 'config', ok: false, detail: (error as Error).message }
  }
}

/** Warn (never fail) when a service runs `build` commands but declares no `invalidateWhenChanged` globs:
 * `baby wake` then can't detect edited migrations/seeds, so it rebuilds every run rather than risk serving
 * stale seed (the trust cliff). Declaring the globs re-enables fast, safe cross-run reuse. */
async function baselineCacheCheck(): Promise<Check> {
  try {
    const { service } = resolveMysqlService(await loadConfig())
    const build = service.baseline?.build ?? []
    const watched = service.baseline?.invalidateWhenChanged ?? []
    if (build.length > 0 && watched.length === 0) {
      return {
        name: 'cache',
        ok: false,
        warn: true,
        detail:
          'baseline.build set but invalidateWhenChanged empty — `baby wake` rebuilds every run (cross-run caching off, so it never serves stale seed). Add migration/seed globs to enable fast, safe reuse.',
      }
    }
    return {
      name: 'cache',
      ok: true,
      detail: watched.length > 0 ? `watches ${watched.length} input glob(s)` : 'no build step',
    }
  } catch {
    return { name: 'cache', ok: true, detail: '(see config check above)' }
  }
}

// A MODULE-LEVEL binding that reads DATABASE_URL at import — before babystack's setup injects it (the #1
// footgun). Best-effort + warn-only: catches the common single-line assignment and destructured forms and
// ignores comment text; a real lazy getter (RHS starting with a function/arrow) is NOT flagged. Known miss:
// a read buried inside multi-line call arguments (that needs a parser) — see docs/guide/getting-started.md.
const ASSIGN_READ =
  /^(?:export\s+)?(?:const|let|var)\s+\w+\s*=(?![ \t]*(?:async\b|function\b|\([^)]*\)\s*=>|[\w$]+\s*=>))[^\n]*\bDATABASE_URL\b/
// `const { … } = <rest>`: one linear match; the DATABASE_URL and process.env tests run on its parts, so no two
// open-ended repeats compete for the same characters (which made the old single pattern quadratic).
const DESTRUCTURE = /^(?:export\s+)?(?:const|let|var)\s*\{([^}]*)\}\s*=([^\n]*)/
const destructuresEnvTooEarly = (line: string): boolean => {
  const match = DESTRUCTURE.exec(line)
  return (
    match !== null &&
    /\bDATABASE_URL\b/.test(match[1] ?? '') &&
    /\bprocess\.env\b/.test(match[2] ?? '')
  )
}
/** The line with any `//` comment removed (indexOf, not a regex, so a long line stays linear). */
const withoutLineComment = (line: string): string => {
  const start = line.indexOf('//')
  return start === -1 ? line : line.slice(0, start)
}
export function readsEnvTooEarly(source: string): boolean {
  return source
    .split('\n')
    .map(withoutLineComment) // ignore line-comment text (avoids false positives)
    .some((line) => ASSIGN_READ.test(line) || destructuresEnvTooEarly(line))
}

async function envReadCheck(): Promise<Check> {
  const offenders: string[] = []
  const walk = async (dir: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return // no such dir (e.g. no ./src) — nothing to scan
    }
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && entry.name !== 'dist') await walk(path)
      } else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) {
        const content = await readFile(path, 'utf8').catch(() => '')
        if (readsEnvTooEarly(content)) offenders.push(path)
      }
    }
  }
  await walk('src')
  return offenders.length === 0
    ? { name: 'env-read', ok: true, detail: 'no import-time DATABASE_URL reads found in src/' }
    : {
        name: 'env-read',
        ok: false,
        warn: true,
        detail: `DATABASE_URL may be read at import in: ${offenders.join(', ')} — read it lazily`,
      }
}
