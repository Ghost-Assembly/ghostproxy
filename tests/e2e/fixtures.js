import { fileURLToPath } from 'node:url';
import { test as base, chromium } from '@playwright/test';

const extensionPath = fileURLToPath(new URL('../../extension', import.meta.url));

export const test = base.extend({
    // eslint-disable-next-line no-empty-pattern
    context: async ({}, use) => {
        // Playwright's bundled Chromium: branded Chrome ignores --load-extension.
        const context = await chromium.launchPersistentContext('', {
            channel: 'chromium',
            args: [
                `--disable-extensions-except=${extensionPath}`,
                `--load-extension=${extensionPath}`,
                // Keep http:// test navigations on http so the SOCKS server sees port 80.
                '--disable-features=HttpsUpgrades',
            ],
        });
        await use(context);
        await context.close();
    },
    worker: async ({ context }, use) => {
        const worker =
            context.serviceWorkers()[0] ??
            (await context.waitForEvent('serviceworker'));
        await use(worker);
    },
    extensionId: async ({ worker }, use) => {
        await use(new URL(worker.url()).host);
    },
});

export const expect = test.expect;
