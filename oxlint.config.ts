/* Lint configuration. oxlint is the only linter in this repo: there is no
 * ESLint config, and `typescript-eslint` is not a dependency.
 *
 * Rules come from three places, in order of preference:
 *
 * 1. oxlint's native (Rust) rules — the `plugins` list. This covers ESLint
 *    core, typescript-eslint (including type-aware rules, via
 *    `oxlint-tsgolint`), react-hooks including the React Compiler rules,
 *    jsx-a11y, import, promise, vitest, and most of unicorn.
 * 2. ESLint plugins run by oxlint — the `jsPlugins` list — for what has no
 *    native port: a curated part of sonarjs, storybook, and the part of
 *    unicorn's recommended set that oxlint has not ported yet.
 * 3. Nothing else. A rule that is in neither is not enforced.
 *
 * JS plugins are alpha in oxlint and not covered by semver, which is why
 * `oxlint` is pinned to an exact version in package.json. Bump it on its own
 * and run `npm run lint`; `eslint-plugin-oxlint` must move in lockstep (its
 * peer range is `~` the oxlint version), because it is what tells this file
 * which unicorn rules oxlint runs natively.
 *
 * A JS-plugin rule that leans on ESLint internals can go quiet under oxlint
 * instead of failing, so check that a plugin bump still reports something.
 * Known case: since 4.2.3, sonarjs recognises a built-in global (`Math`,
 * a global `expect`…) by an undocumented ESLint-only `writeable` flag that
 * oxlint does not set, so a sonarjs rule that matches a call through a
 * global, rather than through an import, never fires. None of the rules
 * picked below does (`sonarjs/pseudo-random` did, and was dropped), and this
 * repo's tests import from `vitest` rather than using its globals.
 */
import oxlintCompat from 'eslint-plugin-oxlint'
import { configs as storybookConfigs } from 'eslint-plugin-storybook'
import unicorn from 'eslint-plugin-unicorn'
import { defineConfig, type OxlintConfig } from 'oxlint'

type Rules = NonNullable<OxlintConfig['rules']>
type WithRules = { rules?: object }

// Throws rather than returning `{}` for a missing preset: a renamed preset
// would otherwise switch a whole plugin off without a word.
const rulesOf = (configs: WithRules[] | WithRules | undefined): Rules => {
  if (!configs) throw new Error('oxlint.config.ts: plugin preset not found')
  const merged: Rules = {}
  for (const config of [configs].flat()) Object.assign(merged, config.rules)
  return merged
}

/* unicorn: native where oxlint has the rule, the ESLint plugin (under the
 * `unicorn-js` alias, since `unicorn` is reserved for the native one)
 * everywhere else. Recomputed on every run, so a rule moves to the native
 * side as soon as an oxlint upgrade ports it. Disable comments have to name
 * the side the rule is on: `unicorn-js/<rule>` for a JS-side rule. */
const nativeUnicorn = new Set(
  Object.keys(rulesOf(oxlintCompat.configs['flat/unicorn']))
)
const unicornName = (rule: string): string =>
  nativeUnicorn.has(rule) ? rule : rule.replace(/^unicorn\//, 'unicorn-js/')
const unicornRules = (rules: Rules): Rules =>
  Object.fromEntries(
    Object.entries(rules).map(([rule, setting]) => [unicornName(rule), setting])
  )

const storybookRules = (files: string): Rules => {
  const preset = storybookConfigs['flat/recommended'].find((config) =>
    config.files?.some((glob) => glob.includes(files))
  )
  return Object.fromEntries(
    Object.entries(preset?.rules ?? {}).filter(([rule]) =>
      rule.startsWith('storybook/')
    )
  )
}

// Annotated because tsconfig has `isolatedDeclarations` on.
const config: OxlintConfig = defineConfig({
  plugins: [
    'typescript',
    'unicorn',
    'react',
    'jsx-a11y',
    'import',
    'promise',
    'vitest',
    'oxc',
  ],
  jsPlugins: [
    'eslint-plugin-sonarjs',
    'eslint-plugin-storybook',
    { name: 'unicorn-js', specifier: 'eslint-plugin-unicorn' },
  ],

  // `.gitignore` is honoured too (lib, storybook-static, coverage…).
  // `benchmark/` is its own npm package — own dependencies, own harness,
  // vendored builds — and is not part of what this repo lints or ships.
  ignorePatterns: ['benchmark/**'],

  options: {
    // Type-aware rules (`no-floating-promises` and friends), run by
    // `oxlint-tsgolint` against tsconfig.json.
    typeAware: true,
  },

  categories: {
    correctness: 'error',
    suspicious: 'warn',
    perf: 'warn',
  },

  // `builtin` is what defines `Math`, `JSON`, `Promise`…: the `es20xx` sets
  // only add that year's globals. Without it, rules that resolve a global by
  // name silently never match.
  env: {
    builtin: true,
    es2025: true,
    browser: true,
    node: true,
  },

  rules: {
    // ── unicorn recommended, minus what this codebase opts out of ──────────
    ...unicornRules(rulesOf(unicorn.configs.recommended)),
    ...unicornRules({
      'unicorn/prevent-abbreviations': 'off',
      'unicorn/name-replacements': 'off',
      'unicorn/consistent-boolean-name': 'off',
      'unicorn/no-non-function-verb-prefix': 'off',
      'unicorn/prefer-simple-condition-first': 'off',
      'unicorn/filename-case': 'off',
      'unicorn/no-null': 'off',
      'unicorn/prefer-module': 'off',
      'unicorn/no-useless-undefined': 'off',
      'unicorn/single-line-block-comment-style': 'off',
      // Keep conventional ` * `-prefixed JSDoc blocks (also what the formatter
      // and TSDoc tooling expect).
      'unicorn/no-asterisk-prefix-in-documentation-comments': 'off',
      // Formatting is oxfmt's job; these four fight it.
      'unicorn/empty-brace-spaces': 'off',
      'unicorn/no-nested-ternary': 'off',
      'unicorn/number-literal-case': 'off',
      'unicorn/template-indent': 'off',
    }),

    // ── sonarjs: what nothing native covers ───────────────────────────────
    // Picked from its `recommended` preset, which spends most of its 230
    // rules elsewhere: duplicates of rules above, rules that need type
    // information (which oxlint does not give JS plugins, so they half-run),
    // AWS / Express / cookie / SQL / crypto checks that cannot apply to a
    // browser component, and Lodash, jQuery, Vue, Angular, Mocha, Chai and
    // Cypress rules. Before adding one back, check `plugins` above has no
    // equivalent: sonarjs is the slowest part of the run.
    //
    // Logic and dead code
    'sonarjs/cognitive-complexity': 'error',
    'sonarjs/no-identical-functions': 'error',
    'sonarjs/no-identical-expressions': 'error',
    'sonarjs/no-gratuitous-expressions': 'error',
    'sonarjs/no-inverted-boolean-check': 'error',
    'sonarjs/no-nested-conditional': 'error',
    'sonarjs/no-nested-functions': 'error',
    'sonarjs/no-nested-template-literals': 'error',
    'sonarjs/no-nested-assignment': 'error',
    'sonarjs/no-dead-store': 'error',
    'sonarjs/no-redundant-assignments': 'error',
    'sonarjs/no-element-overwrite': 'error',
    'sonarjs/no-unused-collection': 'error',
    'sonarjs/no-empty-collection': 'error',
    'sonarjs/no-invariant-returns': 'error',
    'sonarjs/no-use-of-empty-return-value': 'error',
    'sonarjs/no-ignored-exceptions': 'error',
    'sonarjs/no-extra-arguments': 'error',
    'sonarjs/inconsistent-function-call': 'error',
    'sonarjs/no-floating-point-equality': 'error',
    'sonarjs/non-existent-operator': 'error',
    'sonarjs/no-useless-increment': 'error',
    'sonarjs/misplaced-loop-counter': 'error',
    'sonarjs/for-loop-increment-sign': 'error',
    'sonarjs/updated-loop-counter': 'error',
    'sonarjs/no-equals-in-for-termination': 'error',
    'sonarjs/prefer-type-guard': 'error',
    'sonarjs/redundant-type-aliases': 'error',
    'sonarjs/todo-tag': 'warn',
    'sonarjs/fixme-tag': 'warn',
    // React and accessibility
    'sonarjs/no-useless-react-setstate': 'error',
    'sonarjs/no-uniq-key': 'error',
    'sonarjs/table-header': 'error',
    'sonarjs/table-header-reference': 'error',
    'sonarjs/no-table-as-layout': 'error',
    'sonarjs/object-alt-content': 'error',
    // Regular expressions
    'sonarjs/slow-regex': 'error',
    'sonarjs/super-linear-regex': 'error',
    'sonarjs/stateful-regex': 'error',
    'sonarjs/empty-string-repetition': 'error',
    'sonarjs/anchor-precedence': 'error',
    'sonarjs/duplicates-in-character-class': 'error',
    'sonarjs/no-empty-after-reluctant': 'error',
    'sonarjs/no-empty-alternatives': 'error',
    'sonarjs/no-empty-group': 'error',
    'sonarjs/concise-regex': 'error',
    'sonarjs/single-char-in-character-classes': 'error',
    'sonarjs/single-character-alternation': 'error',
    // Test rules are in the `*.test.*` override below.

    // Native rules that replace sonarjs ones with the same check.
    'no-loop-func': 'error',
    'no-param-reassign': 'error',
    'no-new-wrappers': 'error',
    'no-labels': 'error',
    'no-useless-return': 'error',
    'default-case-last': 'error',
    'vitest/no-identical-title': 'error',
    'vitest/prefer-hooks-on-top': 'error',

    // ── ESLint core and typescript-eslint `recommended` rules that oxlint's
    //    categories above leave out ─────────────────────────────────────────
    'no-array-constructor': 'error',
    'no-case-declarations': 'error',
    'no-empty': 'error',
    'no-fallthrough': 'error',
    'no-prototype-builtins': 'error',
    'no-regex-spaces': 'error',
    'no-var': 'error',
    'prefer-const': 'error',
    'prefer-rest-params': 'error',
    'prefer-spread': 'error',
    'typescript/ban-ts-comment': 'error',
    'typescript/no-empty-object-type': 'error',
    'typescript/no-explicit-any': 'error',
    'typescript/no-namespace': 'error',
    'typescript/no-require-imports': 'error',
    'typescript/no-unsafe-function-type': 'error',
    'no-unused-vars': [
      'error',
      {
        varsIgnorePattern: '^_',
        argsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
      },
    ],
    'no-console': ['warn', { allow: ['warn', 'error'] }],
    // Formatting is oxfmt's job.
    curly: 'off',
    'no-unexpected-multiline': 'off',

    // ── typescript-eslint `recommended-type-checked` rules that oxlint
    //    files under `pedantic` (three more are in the ratchet below) ───────
    'typescript/no-misused-promises': 'error',
    'typescript/no-unsafe-call': 'error',
    'typescript/no-unsafe-return': 'error',
    'typescript/only-throw-error': 'error',
    'typescript/prefer-promise-reject-errors': 'error',
    'typescript/require-await': 'error',
    'typescript/restrict-plus-operands': 'error',

    // ── Ratchet: rules with findings in library code ───────────────────────
    // Each one was left off rather than suppressed line by line, when type-
    // aware linting arrived, because fixing them changes library code (and
    // removing a "useless" default changes behaviour for untyped callers).
    // Fix a rule's findings, then set it to 'error' — not delete the line:
    // the `no-unsafe-*` three are `pedantic`, which no category turns on.
    // Counts are findings when this was set up (`src` = library code).
    'typescript/no-base-to-string': 'off', //  1 in src, 23 in all
    'typescript/no-redundant-type-constituents': 'off', //  4 in src,  6 in all
    'typescript/no-unnecessary-type-assertion': 'off', //  1 in src,  5 in all
    'typescript/no-unsafe-argument': 'off', //  3 in src,  3 in all
    'typescript/no-unsafe-assignment': 'off', // 12 in src, 24 in all
    'typescript/no-unsafe-member-access': 'off', //  8 in src, 31 in all
    'typescript/no-unsafe-type-assertion': 'off', // 24 in src, 61 in all
    'typescript/no-useless-default-assignment': 'off', // 19 in src, 26 in all
    'typescript/unbound-method': 'off', //  1 in src,  4 in all

    // ── React ──────────────────────────────────────────────────────────────
    // react-hooks `recommended-latest`, React Compiler rules included, is
    // native; most of it is in `correctness`. These two are not.
    'react/rules-of-hooks': 'error',
    'react/unsupported-syntax': 'warn',
    // A second, newer take on `exhaustive-deps` that reports the same lines
    // under another name, so every deliberate omission would need two
    // disable comments.
    'react/exhaustive-effect-dependencies': 'off',
    'react/react-in-jsx-scope': 'off',
    'react/no-unstable-nested-components': ['warn', { allowAsProps: true }],
    'react/function-component-definition': [
      'warn',
      {
        namedComponents: 'arrow-function',
        unnamedComponents: 'arrow-function',
      },
    ],
    'react/jsx-filename-extension': ['warn', { extensions: ['.tsx', '.jsx'] }],
    'react/no-array-index-key': 'warn',

    // ── Imports ────────────────────────────────────────────────────────────
    // Unresolved imports are `tsc --noEmit`'s job. Import order is oxfmt's:
    // `sortImports` in .oxfmtrc.jsonc sorts on format, and `format:check`
    // enforces it. oxfmt orders the import lines but not the names inside
    // one (`{ a, type B, c }`), so this checks only those, alphabetically and
    // ignoring `type`; `oxlint --fix` sorts them.
    'sort-imports': [
      'error',
      { ignoreDeclarationSort: true, ignoreCase: true },
    ],
    'import/no-unassigned-import': 'off',
  },

  overrides: [
    {
      files: ['**/*.stories.tsx'],
      rules: {
        ...storybookRules('stories'),
        // Story render functions call hooks; storybook's own preset turns
        // this off for the same reason.
        'react/rules-of-hooks': 'off',
      },
    },
    {
      files: ['.storybook/main.*'],
      rules: storybookRules('.storybook/main'),
    },
    {
      files: ['src/stories/**'],
      rules: {
        'no-console': 'off',
      },
    },
    {
      // sonarjs test rules (Vitest + Testing Library). Scoped here, not set
      // globally: some, like `no-empty-test-file`, assume they only ever see
      // test files and report every other file.
      files: ['**/*.test.{ts,tsx}'],
      rules: {
        'sonarjs/no-empty-test-file': 'error',
        'sonarjs/no-trivial-assertions': 'error',
        'sonarjs/prefer-specific-assertions': 'error',
        'sonarjs/no-interpolation-in-inline-snapshots': 'error',
        'sonarjs/no-empty-parameterized-test-dataset': 'error',
        'sonarjs/no-duplicate-parameterized-test-case': 'error',
        'sonarjs/testing-library-query-assertion': 'error',
        'sonarjs/testing-library-prefer-query-by-disappearance': 'error',
      },
    },
    {
      files: ['**/*.test.{ts,tsx}', 'vitest.setup.ts'],
      rules: {
        // Test-local components are deliberate: hoisting them would share one
        // component identity across tests, which is exactly what several of
        // these tests are measuring.
        [unicornName('unicorn/consistent-function-scoping')]: 'off',
        // Harnesses for different scenarios legitimately look alike.
        'sonarjs/no-identical-functions': 'off',
        'no-console': 'off',
      },
    },
    {
      // Ratchet, as above, for rules the library code already passes: on
      // for `src`, off here until these files catch up.
      files: [
        '**/*.test.{ts,tsx}',
        'vitest.setup.ts',
        'test/**',
        'src/stories/**',
      ],
      rules: {
        'vitest/require-mock-type-parameters': 'off', // 41
        'vitest/no-conditional-expect': 'off', // 1
        'typescript/no-unsafe-call': 'off', // 5
        'typescript/require-await': 'off', // 9
        'typescript/restrict-template-expressions': 'off', // 2
        'typescript/prefer-promise-reject-errors': 'off', // 1
        'typescript/no-unnecessary-type-conversion': 'off', // 1
      },
    },
  ],
})

export default config
