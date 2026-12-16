import ts from '@typescript-eslint/eslint-plugin';
import parser from '@typescript-eslint/parser';
export default [{
  files: ['**/*.ts'],
  languageOptions: {parser}, plugins: {'@typescript-eslint': ts},
  rules: {...ts.configs.recommended.rules, 'no-console': 'error'}
}];
