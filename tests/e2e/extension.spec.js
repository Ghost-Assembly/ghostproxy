import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures.js';
import { startSocksServer } from './socks-server.js';

const proxySetting = worker =>
    worker.evaluate(() => chrome.proxy.settings.get({}).then(s => s.value));
const badge = worker =>
    worker.evaluate(async () => ({
        text: await chrome.action.getBadgeText({}),
        color: await chrome.action.getBadgeBackgroundColor({}),
        title: await chrome.action.getTitle({}),
    }));

/** @param {import('@playwright/test').Page} page @param {object} t */
async function addProxy(page, { name, host = '127.0.0.1', port, scheme = 'socks5' }) {
    const form = page.getByRole('form', { name: 'Add proxy' });
    await form.getByLabel('Name').fill(name);
    await form.getByLabel('Host').fill(host);
    await form.getByLabel('Port').fill(String(port));
    await form.getByLabel('Scheme').selectOption(scheme);
    await form.getByRole('button', { name: 'Save proxy' }).click();
}

test('popup shows an empty state on first run', async ({ context, extensionId }) => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.getByText('No proxies yet')).toBeVisible();
    await expect(popup.getByRole('link', { name: 'Add a proxy' })).toBeVisible();
});

test('options rejects an invalid host and lists a valid proxy', async ({
    context,
    extensionId,
}) => {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await addProxy(options, { name: 'bad', host: 'bad host', port: 1080 });
    await expect(options.getByText('Use a hostname or IPv4 address')).toBeVisible();
    await expect(options.getByLabel('Host')).toHaveAttribute('aria-invalid', 'true');
    await addProxy(options, { name: 't1', port: 1080 });
    await expect(options.getByRole('listitem')).toContainText(
        't1socks5 127.0.0.1:1080',
    );
});

test('switching routes traffic and DNS through the proxy, and a dead proxy is flagged', async ({
    context,
    extensionId,
    worker,
}) => {
    const server = await startSocksServer();
    try {
        const options = await context.newPage();
        await options.goto(`chrome-extension://${extensionId}/options.html`);
        await addProxy(options, { name: 't1', port: server.port });

        const popup = await context.newPage();
        await popup.goto(`chrome-extension://${extensionId}/popup.html`);
        await popup.getByRole('radio', { name: 't1' }).check();

        await expect
            .poll(() => proxySetting(worker))
            .toMatchObject({
                mode: 'fixed_servers',
                rules: {
                    singleProxy: {
                        scheme: 'socks5',
                        host: '127.0.0.1',
                        port: server.port,
                    },
                },
            });
        await expect
            .poll(() => badge(worker))
            .toMatchObject({
                text: '',
                title: `Ghost Proxy — t1 (socks5 127.0.0.1:${server.port})`,
            });

        const page = await context.newPage();
        await page.goto('http://ghostproxy.test/');
        await expect(page.locator('body')).toHaveText('via-proxy');
        // The proxy received the name, not an address: DNS did not leak.
        expect(server.requests).toContainEqual({
            host: 'ghostproxy.test',
            atyp: 'domain',
            port: 80,
        });

        await server.close();
        // Failures in the first two seconds after a switch are treated as stragglers from the
        // previous proxy, so keep loading, as a user would, until the warning appears.
        await expect(async () => {
            await expect(page.goto('http://ghostproxy.test/again')).rejects.toThrow();
            await expect(popup.getByRole('alert')).toHaveText(/Proxy down/, {
                timeout: 500,
            });
        }).toPass({ timeout: 10_000 });
        await expect
            .poll(() => badge(worker))
            .toMatchObject({ text: '!', color: [207, 34, 46, 255] });

        await popup.getByRole('button', { name: 'Switch to Direct' }).click();
        await expect.poll(() => proxySetting(worker)).toEqual({ mode: 'direct' });
        await expect(popup.getByRole('alert')).toBeHidden();
        await expect(popup.getByRole('radio', { name: 'Direct' })).toBeChecked();
    } finally {
        await server.close();
    }
});

test('popup and options have no accessibility violations', async ({
    context,
    extensionId,
}) => {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await addProxy(options, { name: 'a11y', port: 1080 });
    await expect(options.getByRole('listitem')).toHaveCount(1);
    expect((await new AxeBuilder({ page: options }).analyze()).violations).toEqual([]);

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.getByRole('radio', { name: 'a11y' })).toBeVisible();
    expect((await new AxeBuilder({ page: popup }).analyze()).violations).toEqual([]);
});

test('bypass list saves and is re-applied to the active proxy', async ({
    context,
    extensionId,
    worker,
}) => {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await addProxy(options, { name: 'b1', port: 1080 });
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup.getByRole('radio', { name: 'b1' }).check();

    await options.bringToFront();
    await options
        .getByRole('textbox', { name: 'Bypass list' })
        .fill('localhost\n*.corp.example');
    await options.getByRole('button', { name: 'Save bypass list' }).click();
    await expect
        .poll(() => proxySetting(worker))
        .toMatchObject({ rules: { bypassList: ['localhost', '*.corp.example'] } });
});

test('options follows a switch made in the popup and confirms deleting the active proxy', async ({
    context,
    extensionId,
}) => {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await addProxy(options, { name: 'one', port: 1080 });
    await addProxy(options, { name: 'two', port: 1081 });
    await expect(options.getByRole('listitem')).toHaveCount(2);

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup.getByRole('radio', { name: 'two' }).check();

    await options.bringToFront();
    await expect(options.getByRole('listitem').nth(1)).toContainText('In use');

    const dialogs = [];
    options.on('dialog', dialog => {
        dialogs.push(dialog.message());
        void dialog.dismiss();
    });
    await options.getByRole('button', { name: 'Delete two' }).click();
    await expect
        .poll(() => dialogs)
        .toEqual(['two is in use. Delete it and switch to Direct?']);
    await expect(options.getByRole('listitem')).toHaveCount(2);
});

test('the toolbar icon fills its tile with the tint color, or stays plain', async ({
    context,
    extensionId,
}) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    const result = await page.evaluate(async () => {
        const { drawIcon, renderIcon } = await import('./lib/icon.js');
        /** @param {ImageData} img @param {number} x @param {number} y */
        const pixel = (img, x, y) => {
            const i = (y * img.width + x) * 4;
            return [...img.data.slice(i, i + 4)];
        };
        const tinted = drawIcon('#4493f8', 32);
        const plain = drawIcon(null, 32);
        const icons = renderIcon('#4493f8');
        // Points in the 128-unit design: tile below the arches (64,108), inner arch leg (48,90).
        return {
            size: [tinted.width, tinted.height],
            tintedTile: pixel(tinted, 16, 27),
            tintedArch: pixel(tinted, 12, 22),
            plainTile: pixel(plain, 16, 27),
            corner: pixel(tinted, 0, 0),
            sizes: Object.keys(icons),
            cached: renderIcon('#4493f8') === icons,
        };
    });
    expect(result.size).toEqual([32, 32]);
    expect(result.tintedTile).toEqual([0x44, 0x93, 0xf8, 255]);
    expect(result.tintedArch.slice(0, 3)).toEqual([0x24, 0x29, 0x2f]);
    expect(result.plainTile).toEqual([0x24, 0x29, 0x2f, 255]);
    expect(result.corner[3]).toBe(0);
    expect(result.sizes).toEqual(['16', '32']);
    expect(result.cached).toBe(true);
});

test('new proxies default to the next free color and a picked color is saved', async ({
    context,
    extensionId,
    worker,
}) => {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    const form = options.getByRole('form', { name: 'Add proxy' });
    await expect(form.getByRole('radio', { name: 'Blue' })).toBeChecked();
    await addProxy(options, { name: 'first', port: 1080 });
    await expect(options.getByRole('listitem')).toHaveCount(1);
    await expect(form.getByRole('radio', { name: 'Green' })).toBeChecked();

    await form.getByLabel('Name').fill('second');
    await form.getByLabel('Port').fill('1081');
    await form.getByRole('radio', { name: 'Teal' }).check();
    await form.getByRole('button', { name: 'Save proxy' }).click();
    await expect(options.getByRole('listitem')).toHaveCount(2);

    const colors = await worker.evaluate(() =>
        chrome.storage.local
            .get('settings')
            .then(s => s.settings.profiles.map(p => p.color)),
    );
    expect(colors).toEqual(['blue', 'teal']);
});

test('unsaved bypass edits survive saving a proxy', async ({
    context,
    extensionId,
}) => {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    const bypass = options.getByRole('textbox', { name: 'Bypass list' });
    await bypass.fill('localhost\n*.typed.example');
    await addProxy(options, { name: 'p1', port: 1080 });
    await expect(options.getByRole('listitem')).toHaveCount(1);
    await expect(bypass).toHaveValue('localhost\n*.typed.example');
});

test('a second proxy on the same address is rejected', async ({
    context,
    extensionId,
}) => {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await addProxy(options, { name: 'first', port: 1080 });
    await expect(options.getByRole('listitem')).toHaveCount(1);
    await addProxy(options, { name: 'again', port: 1080 });
    await expect(options.getByText('first already uses this address')).toBeVisible();
    await expect(options.getByRole('listitem')).toHaveCount(1);
});

test('popup rows show the full address', async ({ context, extensionId }) => {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await addProxy(options, { name: 'full', host: '10.0.0.2', port: 1080 });
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.getByRole('radio', { name: 'full' })).toBeVisible();
    await expect(popup.getByText('10.0.0.2:1080')).toBeVisible();
    await expect(popup.getByTitle('socks5 10.0.0.2:1080')).toBeVisible();
});
