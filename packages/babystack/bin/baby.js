#!/usr/bin/env node
// The flagship's `baby` bin delegates to the CLI implementation in @babystack/cli (a dependency), so
// `pnpm add -D babystack` gives you the `baby` command without a separate install.
import { main } from '@babystack/cli'

await main()
