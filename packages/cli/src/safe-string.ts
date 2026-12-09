/** `String(value)` that never throws (an object with no prototype has no `toString`). */
export function safeString(value: unknown): string {
  try {
    return String(value)
  } catch {
    return Object.prototype.toString.call(value)
  }
}
