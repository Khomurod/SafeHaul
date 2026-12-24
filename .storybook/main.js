import path, { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';
import catalogTailwindConfig from './tailwind.config.js';

const currentDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, '..');

/**
 * The application build's own plugins: they shape the app's files (one module
 * per glyph, the Firebase config fetched early, the OCR engine's files under
 * `/ocr/`, pdf.js's image decoders under `/pdf/`), and the catalog has no
 * Firebase config to fetch and ships no OCR and no PDF viewer.
 */
const APP_BUILD_ONLY_PLUGINS = [
  'safehaul:split-glyph-registry', 'safehaul:preload-firebase-config', 'safehaul:ocr-assets',
  'safehaul:pdf-decoders',
];

/**
 * SafeHaul component catalog.
 *
 * The catalog documents the *design system* and business-neutral page patterns.
 * It deliberately does not load feature screens, so nothing here can reach
 * Firebase, Cloud Functions, Storage, application context, or production data.
 * Every story renders from a local fixture.
 *
 * `@storybook/react-vite` loads the project's own `vite.config.js`, so stories
 * resolve `@`, `@design-system`, `@shared` and friends exactly the way the
 * application does, and PostCSS/Tailwind run from the same root config. The
 * `viteFinal` hook below strips the few application-build-only settings that do
 * not belong in a catalog build (see the comments there).
 *
 * @type {import('@storybook/react-vite').StorybookConfig}
 */
const config = {
  // One glob. `Modal` and `ConfirmDialog` used to need a second one pointing at
  // `src/shared/components/modals`, because the design system may not depend on
  // `shared` and they had not moved yet. They now live in
  // `design-system/patterns/modal`, so the exception is gone.
  stories: [
    '../src/design-system/stories/**/*.mdx',
    '../src/design-system/**/*.stories.@(js|jsx)',
  ],

  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],

  framework: {
    name: '@storybook/react-vite',
    options: {},
  },

  core: {
    disableTelemetry: true,
    disableWhatsNewNotifications: true,
  },

  docs: {
    defaultName: 'Documentation',
  },

  // The components are plain JavaScript. Storybook 11's default reader takes
  // props from TypeScript types and leaves 27 of the 45 props tables short or
  // empty; `react-docgen` reads them from the code. Storybook 12 removes this
  // switch.
  features: {
    docgenServer: false,
  },

  viteFinal: async (viteConfig) => {
    // The application build pins a single `index.html` entry; Storybook
    // supplies its own, so that is dropped rather than inherited. Sourcemaps
    // stay off, as in the application build.
    if (viteConfig.build?.rolldownOptions?.input) {
      delete viteConfig.build.rolldownOptions.input;
    }
    if (viteConfig.build) {
      viteConfig.build.sourcemap = false;
    }
    // The application's chunking (the vendor chunk) and its build-only plugins
    // are dropped too: the catalog keeps the bundler's defaults, and does not
    // carry the OCR engine's files or pdf.js's decoders.
    if (viteConfig.build?.rolldownOptions?.output) {
      delete viteConfig.build.rolldownOptions.output.codeSplitting;
    }
    viteConfig.plugins = (viteConfig.plugins || []).flat(Infinity)
      .filter((plugin) => !APP_BUILD_ONLY_PLUGINS.includes(plugin?.name));

    // `vite.config.js` pins the app dev server to port 5000 with
    // `strictPort: true`. Inheriting that would make `npm run storybook` fight
    // the app dev server (and the Playwright suite) for the same port.
    viteConfig.server = {
      ...viteConfig.server,
      port: undefined,
      strictPort: false,
    };

    // Tailwind runs from `.storybook/tailwind.config.js` — the application's
    // config plus the story files the application deliberately excludes from its
    // own stylesheet. Declaring the PostCSS plugins here replaces the root
    // `postcss.config.js` for the catalog build only; the application's PostCSS
    // pipeline is untouched.
    viteConfig.css = {
      ...viteConfig.css,
      postcss: {
        plugins: [tailwindcss(catalogTailwindConfig), autoprefixer()],
      },
    };

    // Aliases are inherited from `vite.config.js`, a list since it also swaps in
    // pdf.js's legacy build; restating the source folders after them keeps the
    // catalog resolvable even if the app config is ever reorganised. The first
    // entry that matches wins, so the inherited ones still come first.
    const inherited = viteConfig.resolve?.alias ?? [];
    viteConfig.resolve = {
      ...viteConfig.resolve,
      alias: [
        ...(Array.isArray(inherited)
          ? inherited
          : Object.entries(inherited).map(([find, replacement]) => ({ find, replacement }))),
        { find: '@', replacement: path.resolve(projectRoot, 'src') },
        { find: '@app', replacement: path.resolve(projectRoot, 'src/app') },
        { find: '@features', replacement: path.resolve(projectRoot, 'src/features') },
        { find: '@shared', replacement: path.resolve(projectRoot, 'src/shared') },
        { find: '@design-system', replacement: path.resolve(projectRoot, 'src/design-system') },
        { find: '@lib', replacement: path.resolve(projectRoot, 'src/lib') },
      ],
    };

    return viteConfig;
  },
};

export default config;
