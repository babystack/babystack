import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  // Build-only tsconfig with `ignoreDeprecations: '6.0'` — tsup's dts emit injects the deprecated
  // `baseUrl`, which TS 6.0 errors on. It is kept out of tsconfig.json so the TS 7 `typecheck:next`
  // check, which rejects that option, still runs against the plain config.
  tsconfig: './tsconfig.build.json',
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'node22',
})
