import { describe, expect, it } from 'vitest'
import { redactSecrets } from '../src/index'

describe('redactSecrets', () => {
  it('redacts credentials embedded in a URL', () => {
    expect(redactSecrets('connect mysql://root:s3cr3tpw@127.0.0.1:3306/db failed')).toBe(
      'connect mysql://root:***@127.0.0.1:3306/db failed',
    )
  })

  it('redacts key=value / key: value secret shapes', () => {
    expect(redactSecrets('password=hunter2 rest')).toBe('password=*** rest')
    expect(redactSecrets('token: abc123def')).toBe('token: ***')
    expect(redactSecrets('api_key="zzz-999"')).toBe('api_key=***')
  })

  it('redacts AWS access key ids', () => {
    expect(redactSecrets('leaked AKIAIOSFODNN7EXAMPLE here')).toBe('leaked *** here')
  })

  it('redacts Bearer tokens (which the `auth` keyword rule misses)', () => {
    expect(redactSecrets('Authorization: Bearer abc123.DEF-456_ghi failed')).toBe(
      'Authorization: Bearer *** failed',
    )
  })

  it('redacts JSON Web Tokens by their distinctive prefix', () => {
    expect(
      redactSecrets('token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.dozjgNryP4J3jVmNHl0w5N here'),
    ).toBe('token *** here')
  })

  it('redacts provider tokens with a distinctive prefix (GitHub, Slack)', () => {
    expect(redactSecrets('ghp_abcdefghij1234567890 and xoxb-1234567890-abcdEFGH')).toBe(
      '*** and ***',
    )
  })

  it('does not over-redact ordinary output (checksums, table names, ids)', () => {
    const benign = 'sha256:deadbeefcafe table `orders` id=42 rows=1000'
    expect(redactSecrets(benign)).toBe(benign)
  })

  it('redacts known literal secrets passed in', () => {
    expect(redactSecrets('the password is bs_9f3a2c1e0011', ['bs_9f3a2c1e0011'])).toBe(
      'the password is ***',
    )
  })

  it('ignores trivially short literals (which would blanket the whole message)', () => {
    expect(redactSecrets('a b a', ['a'])).toBe('a b a')
  })

  it('leaves non-secret text untouched', () => {
    expect(redactSecrets('table `users` does not exist')).toBe('table `users` does not exist')
  })

  it('redacts URL credentials in linear time on a long crafted input', () => {
    const crafted = 'a://b:'.repeat(40_000) // quadratic before: several seconds
    const started = performance.now()
    redactSecrets(crafted)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('redacts a URL password longer than 1024 characters, even with no @ after it', () => {
    const long = 'p'.repeat(2000)
    expect(redactSecrets(`mysql://root:${long}@h`)).toBe('mysql://root:***@h')
    expect(redactSecrets(`mysql://root:${long}`)).toBe('mysql://root:***')
  })

  it('fails closed on a URL with a port and over 1024 characters before any space', () => {
    expect(redactSecrets(`https://host:443/${'p'.repeat(1100)} done`)).toBe('https://host:*** done')
  })

  it('redacts a JWT that follows a hyphen', () => {
    expect(redactSecrets('x-eyJhbGci.eyJzdWIi.c2ln')).toBe('x-***')
  })

  it('redacts JSON Web Tokens in linear time on a long crafted input', () => {
    const crafted = 'eyJ-'.repeat(60_000) // quadratic before: tens of seconds
    const started = performance.now()
    redactSecrets(crafted)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('still redacts a URL password that contains a slash', () => {
    expect(redactSecrets('mysql://root:pa/ss@127.0.0.1:3306/db')).toBe(
      'mysql://root:***@127.0.0.1:3306/db',
    )
  })
})
