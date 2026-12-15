import { defineConfig, type UserConfig } from 'tsdown'
import { reactCompilerPlugin } from './react-compiler-plugin.ts'

/**
 * CSS is emitted as a real stylesheet (`lib/styles.css`) by @tsdown/css, which
 * is installed purely to claim the `.css` imports in src/ — no configuration of
 * its own is needed.
 *
 * v5 instead rewrote each `.css` import into a JS module that appended a <style>
 * tag at import time. That was dropped in v6: it forced ~14 kB of stylesheet
 * into every consumer's JS bundle even when they only imported a tree utility,
 * required `style-src 'unsafe-inline'` under a strict CSP, emitted nothing
 * during SSR (so server HTML flashed unstyled at hydration), and gave consumers
 * no deterministic way to win the cascade. Consumers now import
 * `@nosferatu500/react-sortable-tree/styles.css` themselves.
 */

const config: UserConfig = defineConfig({
  entry: 'src/index.ts',
  outDir: 'lib',
  format: 'esm',
  target: 'es2025',
  sourcemap: true,
  clean: true,
  dts: true,
  // Emit lib/index.js + lib/index.d.ts rather than .mjs/.d.mts. Plain .js is
  // already unambiguous ESM because package.json sets "type": "module", and it
  // keeps the paths in the "exports" map stable.
  outExtensions: () => ({ js: '.js', dts: '.d.ts' }),
  // React Compiler; see react-compiler-plugin.ts.
  plugins: [reactCompilerPlugin()],
})

export default config
