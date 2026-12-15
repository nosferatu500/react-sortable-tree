import { defineConfig, type ViteUserConfig } from 'vitest/config'
import { reactCompilerPlugin } from './react-compiler-plugin.ts'
import base from './vitest.config.ts'

/**
 * The main suite, run against React Compiler output: every module under `src/`
 * goes through the same compiler pass as the build before the tests import it.
 *
 * `npm test` runs the sources as written, so a bug the compiler introduces
 * (6.0.0's `ReferenceError` on an empty tree, for one) passes it. `test:build`
 * catches that class of bug in the real bundle but only has a few smoke tests;
 * this runs the whole suite. Use `npm run test:compiled`.
 */
const config: ViteUserConfig = defineConfig({
  ...base,
  plugins: [reactCompilerPlugin()],
})

export default config
