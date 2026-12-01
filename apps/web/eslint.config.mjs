import reactHooks from 'eslint-plugin-react-hooks';
import base from '../../eslint.base.mjs';

export default [
  ...base,
  { ignores: ['src/api/*.d.ts', 'dist/**', 'rehearsal/**'] },
  { plugins: { 'react-hooks': reactHooks }, rules: reactHooks.configs.recommended.rules },
];
