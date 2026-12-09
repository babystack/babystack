/** Shown when a thrown value cannot be turned into text at all (a revoked or throwing Proxy). */
const UNPRINTABLE = '[unprintable value]'

/** `String(value)` that never throws: a null-prototype object and a revoked Proxy both make it throw. */
export function safeString(value: unknown): string {
  try {
    return String(value)
  } catch {
    try {
      return Object.prototype.toString.call(value)
    } catch {
      return UNPRINTABLE
    }
  }
}

/** The string `message` of a thrown value, or `undefined` when it has none (reading it never throws). */
export function safeMessage(value: unknown): string | undefined {
  try {
    const message = (value as { message?: unknown } | null)?.message
    return typeof message === 'string' ? message : undefined
  } catch {
    return undefined
  }
}
