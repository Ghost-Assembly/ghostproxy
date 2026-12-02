// Render extension/icons/icon.svg to the PNG sizes the manifest names, using Playwright's Chromium.
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const dir = new URL('../extension/icons/', import.meta.url);
const svg = await readFile(new URL('icon.svg', dir), 'utf8');
const browser = await chromium.launch();
try {
    for (const size of [16, 32, 48, 128]) {
        const page = await browser.newPage({ viewport: { width: size, height: size } });
        await page.setContent(
            `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
        );
        await page.screenshot({
            path: new URL(`icon-${size}.png`, dir).pathname,
            omitBackground: true,
        });
        await page.close();
    }
} finally {
    await browser.close();
}
