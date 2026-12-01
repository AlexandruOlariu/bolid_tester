// ESLint 10 flat config (plan 36; replaces .eslintrc.cjs).
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import eslintReact from '@eslint-react/eslint-plugin';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'coverage/**',
      'android/**',
      'ios/**',
      '.expo/**',
      'web-build/**',
      '**/*.config.js',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  // Type-aware React rules (e.g. no-leaked-conditional-rendering: `{count && <X/>}` renders a bare
  // `0`, which React Native rejects outside <Text>).
  eslintReact.configs['recommended-type-checked'],
  // Hooks and React Compiler rules come from the official plugin, so the two plugins do not report
  // the same thing twice and the existing `react-hooks/...` suppressions stay valid. (The preset
  // `disable-conflict-eslint-plugin-react-hooks` does the opposite: it turns the official ones off.)
  reactHooks.configs.flat.recommended,
  {
    rules: {
      '@eslint-react/rules-of-hooks': 'off',
      '@eslint-react/exhaustive-deps': 'off',
      '@eslint-react/set-state-in-effect': 'off',
      '@eslint-react/set-state-in-render': 'off',
      '@eslint-react/static-components': 'off',
      '@eslint-react/purity': 'off',
      '@eslint-react/use-memo': 'off',
      '@eslint-react/unsupported-syntax': 'off',
      '@eslint-react/error-boundaries': 'off',
    },
  },
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.jest, ...globals.browser, ...globals.es2021 },
      parserOptions: {
        // tsconfig.eslint.json covers every linted file, the `*.test.ts` ones included.
        project: './tsconfig.eslint.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // TypeScript already checks these; keep the net practical for an app-wide sweep.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // `no-undef` is redundant (and noisy) under TypeScript — the compiler resolves every
      // identifier, and this rule false-positives on RN/DOM globals.
      'no-undef': 'off',

      // A rejected promise nobody awaits becomes an unhandled rejection; mark a deliberate
      // fire-and-forget with `void` (plan 36).
      '@typescript-eslint/no-floating-promises': 'error',
      // An async function where React or an API expects a void callback (onPress, setTimeout,
      // subscribe listeners) drops its rejection; wrap it so failures are handled. JSX attributes
      // are checked too: an `onPress={async () => …}` that throws is an unhandled rejection.
      '@typescript-eslint/no-misused-promises': 'error',
      // A union gaining a member must be handled everywhere it is switched on.
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true },
      ],

      // The flagged lists are static notes and messages that never reorder, where React's own
      // guidance is that an index key is correct; a content key could collide on duplicate lines.
      '@eslint-react/no-array-index-key': 'off',

      // The rules that matter for hooks correctness: illegal hook placement is an error; stale or
      // missing deps are a warning (fix real bugs, silence documented false positives inline).
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',

      // react-native-web's Alert.alert is an empty stub, so a confirm routed through it silently
      // does nothing in the browser build (plan 28). `appAlert` (shared/ui) shows an in-app dialog.
      'no-restricted-properties': [
        'error',
        {
          object: 'Alert',
          property: 'alert',
          message: "Use appAlert from '@/shared/ui' — Alert.alert is a no-op on the web.",
        },
      ],
    },
  },
  {
    // The layering rule (docs/architecture.md → UI: feature-sliced): a feature imports only
    // `@/shared/*`, and shared code never imports a feature. The four composition points (engine-host,
    // backup, report, history) and the routes in src/app are the sanctioned exceptions; tests may
    // reach into other slices to set up state (plan 36).
    files: ['src/features/**/*.{ts,tsx}', 'src/shared/**/*.{ts,tsx}'],
    ignores: [
      'src/features/engine-host/**',
      'src/features/backup/**',
      'src/features/report/**',
      'src/features/history/**',
      '**/*.test.ts',
      '**/*.test.tsx',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/features/*', '@/features/**'],
              message:
                'Features import only @/shared/* (promote shared code, or compose in the route). See docs/architecture.md.',
            },
          ],
        },
      ],
    },
  },
  {
    // Mocks stand in for real hooks (useRouter, useIsFocused…), so they keep the `use` names.
    files: ['**/*.test.ts', '**/*.test.tsx', 'test/**'],
    rules: { '@eslint-react/no-unnecessary-use-prefix': 'off' },
  },
  prettier,
);
