import { describe, expect, it } from 'vitest'
import { BabystackError } from '../src/index'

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

  it('NOT_AWAKE: is a valid code for the CLI to report when nothing is running', () => {
    const err = new BabystackError('NOT_AWAKE', 'nothing is awake')
    expect(err.code).toBe('NOT_AWAKE')
  })
})
