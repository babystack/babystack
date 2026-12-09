import { describe, expect, it } from 'vitest'
import { safeMessage, safeString } from '../src/safe-string'

const revokedProxy = (): object => {
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  return proxy
}

describe('safeString', () => {
  it('stringifies a plain value', () => {
    expect(safeString('text')).toBe('text')
    expect(safeString(42)).toBe('42')
  })

  it('falls back to the object tag for an object with no prototype', () => {
    expect(safeString(Object.create(null))).toBe('[object Object]')
  })

  it('returns a constant for a revoked Proxy instead of throwing', () => {
    expect(safeString(revokedProxy())).toBe('[unprintable value]')
  })
})

describe('safeMessage', () => {
  it('returns a string message only', () => {
    expect(safeMessage(new Error('boom'))).toBe('boom')
    expect(safeMessage({ message: 42 })).toBeUndefined()
    expect(safeMessage(null)).toBeUndefined()
  })

  it('treats a throwing getter or a revoked Proxy as no message', () => {
    expect(
      safeMessage({
        get message(): string {
          throw new Error('getter')
        },
      }),
    ).toBeUndefined()
    expect(safeMessage(revokedProxy())).toBeUndefined()
  })
})
