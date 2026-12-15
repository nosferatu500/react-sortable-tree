import type { BabelFileResult } from '@babel/core'

/**
 * Runs babel-plugin-react-compiler over the TypeScript sources. Shared by the
 * build (tsdown.config.ts) and by `npm run test:compiled`
 * (vitest.compiled.config.ts), so the suite exercises exactly the compiler
 * output that ships.
 *
 * As of v6 this always runs — there is no un-compiled build path. The compiled
 * output imports `react/compiler-runtime`, which React 19 exports; the React 18
 * peer range was dropped in v6, so no polyfill is needed.
 *
 * This calls @babel/core directly instead of going through
 * @rollup/plugin-babel: that plugin peers on `rollup` (no longer a dependency
 * since the move to tsdown) and on `@babel/core@^7`, and it is CJS, so it
 * cannot load the ESM-only @babel/core 8.
 *
 * Babel parses TypeScript and JSX itself here and prints them back out
 * unchanged; rolldown/oxc (or Vite, under vitest) still does the actual TS
 * stripping and JSX lowering afterwards. Running before JSX is lowered is what
 * React Compiler wants — it produces better output from real JSX than from
 * already-lowered _jsx() calls. `enforce: 'pre'` is what puts it first under
 * Vite; rolldown runs plugins before its own transform anyway.
 *
 * Stay on @babel/core 7 for now. Under Babel 8 (last checked: 8.1.7, with
 * babel-plugin-react-compiler 1.0.0 and the 2026-05-07 experimental build) the
 * compiler gives up on every component that destructures props with defaults,
 * `({ a = 1 })`: Babel 8 no longer counts the default's `AssignmentPattern` as
 * an LVal, which the compiler requires. NodeRendererDefault, TreeNodeComponent,
 * PlaceholderRendererDefault and TreePlaceholder come out unmemoized, and the
 * bundle shrinks ~10 kB. Forcing the compiler onto @babel/types 8 does not
 * help. The `panicThreshold` below turns this into a build failure; without it
 * the build succeeds and the loss shows only in the output. To retest, bump
 * @babel/core and run `npm run build`.
 */
export interface ReactCompilerPlugin {
  name: string
  enforce: 'pre'
  transform: {
    filter: { id: RegExp }
    handler: (
      code: string,
      id: string
    ) => Promise<{ code: string; map: BabelFileResult['map'] } | null>
  }
}

export const reactCompilerPlugin = (): ReactCompilerPlugin => ({
  name: 'rst:react-compiler',
  enforce: 'pre',
  transform: {
    filter: { id: /\.tsx?$/ },
    async handler(code, id) {
      // Library code only. The build never hands this a test or a dependency;
      // vitest hands it both, and compiling the tests' own components would
      // change what they measure.
      if (id.includes('/node_modules/') || /\.test\.tsx?$/.test(id)) return null

      const { transformAsync } = await import('@babel/core')
      // `jsx` must only be enabled for .tsx. In a plain .ts file `<T>(...)` is
      // a generic parameter, and the JSX parser reads the `<` as a tag.
      const parserPlugins: ('typescript' | 'jsx')[] = id.endsWith('.tsx')
        ? ['typescript', 'jsx']
        : ['typescript']

      const result = await transformAsync(code, {
        filename: id,
        babelrc: false,
        configFile: false,
        browserslistConfigFile: false,
        sourceMaps: true,
        parserOpts: { plugins: parserPlugins },
        // Fail on any function the compiler gives up on, instead of shipping it
        // unmemoized without a word. Opting out with 'use no memo' is a skip,
        // not an error, so the deliberate opt-outs in dnd-manager still build.
        plugins: [
          ['babel-plugin-react-compiler', { panicThreshold: 'all_errors' }],
        ],
      })

      return result?.code ? { code: result.code, map: result.map } : null
    },
  },
})
