/** @type {import('@storybook/react-vite').StorybookConfig} */

export default {
  stories: ['../src/**/*.stories.tsx'],

  addons: ['@storybook/addon-links', '@storybook/addon-docs'],

  framework: {
    name: '@storybook/react-vite',
    options: {},
  },

  docs: {},

  // Props come from Storybook 11's server-side docgen, the default for
  // @storybook/react-vite, which replaces `typescript.reactDocgen`. It reads
  // TypeScript types and does not support TypeScript 7 yet, which is one of
  // the things keeping this repo on TypeScript 6.
  storySorts: [{ order: ['Themes', 'Basics', 'Advanced', 'Accessibility'] }],
}
