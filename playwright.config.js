import { defineConfig } from '@playwright/test';

export default defineConfig({
    testDir: 'tests/e2e',
    timeout: 30_000,
    forbidOnly: Boolean(process.env.CI),
    reporter: process.env.CI ? 'github' : 'list',
    use: { trace: 'retain-on-failure' },
    // Chromium only: this is a Chrome extension, and WebKit is unsupported on this base.
    projects: [{ name: 'chromium' }],
});
