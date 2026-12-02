// Open Playwright's Chromium with the unpacked extension in a throwaway profile.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const extension = fileURLToPath(new URL('../extension', import.meta.url));
const profile = await mkdtemp(join(tmpdir(), 'ghostproxy-'));
try {
    const context = await chromium.launchPersistentContext(profile, {
        channel: 'chromium',
        headless: false,
        viewport: null,
        args: [
            `--disable-extensions-except=${extension}`,
            `--load-extension=${extension}`,
        ],
    });
    await context.pages()[0]?.goto('chrome://extensions/');
    await new Promise(resolve => context.on('close', resolve));
} finally {
    await rm(profile, { recursive: true, force: true });
}
