import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['node_modules/', 'dist/', 'supabase/', 'web/', 'android/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { rules: { '@typescript-eslint/no-explicit-any': 'error' } },
  { files: ['scripts/**/*.{mjs,ts}'], languageOptions: { globals: { process: 'readonly', console: 'readonly' } } },
);
