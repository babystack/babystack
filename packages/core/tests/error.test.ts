import { describe, expect, it } from 'vitest'
import { BabystackError, isBabystackError } from '../src/index'

describe('BabystackError', () => {
  it('TYPED: carries a code + name + message and is an Error/BabystackError', () => {
    const err = new BabystackError('PROVISION_FAILED', 'boom')
    expect(err).toBeInstanceOf(Error)
    expect(err).toBeInstanceOf(BabystackError)
    expect(err.code).toBe('PROVISION_FAILED')
    expect(err.name).toBe('BabystackError')
    expect(err.message).toBe('boom')
  })

  it('CAUSE: chains an underlying cause', () => {
    const cause = new Error('root')
    const err = new BabystackError('BASELINE_BUILD_FAILED', 'wrap', { cause })
    expect(err.cause).toBe(cause)
  })
})

describe('isBabystackError', () => {
  it('is true for a BabystackError', () => {
    expect(isBabystackError(new BabystackError('LEASE_FAILED', 'x'))).toBe(true)
  })

  it('is true for an error built by a second copy of core (a brand, not instanceof)', () => {
    const otherCopy = Object.assign(new Error('x'), {
      code: 'LEASE_FAILED',
      [Symbol.for('babystack.error')]: true,
    })
    expect(otherCopy).not.toBeInstanceOf(BabystackError)
    expect(isBabystackError(otherCopy)).toBe(true)
  })

  it('is true for a subclass of BabystackError', () => {
    class Sub extends BabystackError {}
    expect(isBabystackError(new Sub('LEASE_FAILED', 'x'))).toBe(true)
  })

  it.each([
    ['a spoofed brand with no code', { [Symbol.for('babystack.error')]: true }],
    ['a spoofed brand with a non-string code', { [Symbol.for('babystack.error')]: true, code: 7 }],
    ['a plain Error', new Error('x')],
    ['an error with a code but no brand', Object.assign(new Error('x'), { code: 'LEASE_FAILED' })],
    ['null', null],
    ['undefined', undefined],
    ['a number', 42],
    ['a string', 'BabystackError'],
  ])('is false for %s', (_label, value) => {
    expect(isBabystackError(value)).toBe(false)
  })

  it('is false, and does not throw, for a revoked Proxy', () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    expect(isBabystackError(proxy)).toBe(false)
  })
})
