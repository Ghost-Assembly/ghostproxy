import js from '@eslint/js';
import globals from 'globals';
import security from 'eslint-plugin-security';

export default [
    {
        ignores: [
            'node_modules/',
            'coverage/',
            'dist/',
            'test-results/',
            'playwright-report/',
        ],
    },
    js.configs.recommended,
    security.configs.recommended,
    {
        // Extension code runs in Chrome: extension pages and the service worker.
        files: ['extension/**/*.js'],
        languageOptions: {
            ecmaVersion: 2025,
            sourceType: 'module',
            globals: { ...globals.browser, ...globals.webextensions },
        },
    },
    {
        // Tooling and tests run on Node; Playwright callbacks run in the browser.
        files: ['tests/**/*.js', 'scripts/**/*.mjs', '*.config.js'],
        languageOptions: {
            ecmaVersion: 2025,
            sourceType: 'module',
            globals: { ...globals.node, ...globals.browser, ...globals.webextensions },
        },
    },
    {
        // Build tooling reads and writes fixed repository paths built from import.meta.url.
        files: ['scripts/**/*.mjs'],
        rules: { 'security/detect-non-literal-fs-filename': 'off' },
    },
];
