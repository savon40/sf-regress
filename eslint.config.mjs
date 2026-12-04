import tsconfigs from 'eslint-config-salesforce-typescript';
import plugin from 'eslint-plugin-sf-plugin';
import { defineConfig } from 'eslint/config';

export default defineConfig([
  {
    extends: [...tsconfigs, ...plugin.configs.recommended],
    rules: {
      'header/header': 'off',
    },
  },
  {
    // The engine also runs inside the Chrome extension: no Node, Playwright or sf CLI code.
    // Node-only adapters live in src/node/, the Playwright driver in src/browser/.
    files: ['src/engine/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(node:|fs$|path$|os$|crypto$|util$|child_process$)',
              message: 'The engine must run in a browser. Put Node code in src/node/.',
            },
            {
              regex: '^(playwright|@salesforce/|@oclif/|mammoth$)',
              message: 'The engine must run in a browser. Use the BrowserPage / OrgClient interfaces instead.',
            },
          ],
        },
      ],
    },
  },
]);
