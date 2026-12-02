import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { saveLastProfileId, saveSettings } from '../../extension/lib/profiles.js';
import {
    clearDown,
    createCoalescer,
    deletePrompt,
    getStatus,
    isRelevantChange,
    markDown,
    refreshBadge,
    saveAndReapply,
    switchTo,
    toggle,
} from '../../extension/lib/state.js';
import { createFakeChrome } from './fake-chrome.js';

const a = {
    id: 'a',
    name: 'alpha',
    host: '127.0.0.1',
    port: 1080,
    scheme: 'socks5',
    color: 'blue',
};
const b = {
    id: 'b',
    name: 'bravo',
    host: '127.0.0.1',
    port: 1081,
    scheme: 'socks5',
    color: 'green',
};
const c = {
    id: 'c',
    name: 'charlie',
    host: 'jump.example.org',
    port: 1082,
    scheme: 'socks4',
    color: 'orange',
};
const bypassList = ['localhost'];

/** @param {object} [settings] @param {object} [options] */
async function setup(settings = {}, options = {}) {
    const api = createFakeChrome(options);
    const seeded = { profiles: [a, b], bypassList, lastProfileId: null, ...settings };
    await saveSettings(api, seeded);
    if (seeded.lastProfileId !== null)
        await saveLastProfileId(api, seeded.lastProfileId);
    return api;
}

const fixedFor = p => ({
    mode: 'fixed_servers',
    rules: {
        singleProxy: { scheme: p.scheme, host: p.host, port: p.port },
        bypassList,
    },
});

beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => vi.useRealTimers());

describe('switchTo', () => {
    test('applies a profile with the stored bypass list and remembers it', async () => {
        const api = await setup();
        await switchTo(api, 'b');
        expect(api.proxy.state.value).toEqual(fixedFor(b));
        const status = await getStatus(api);
        expect(status.active).toEqual({ kind: 'profile', profile: b });
        expect(status.settings.lastProfileId).toBe('b');
    });

    test('a profile saved while a switch is in flight is not lost', async () => {
        const api = await setup();
        const realSet = api.proxy.settings.set.bind(api.proxy.settings);
        api.proxy.settings.set = async details => {
            // The options page saves a new proxy while switchTo awaits Chrome.
            await saveSettings(api, {
                profiles: [a, b, c],
                bypassList,
                lastProfileId: null,
            });
            return realSet(details);
        };
        await switchTo(api, 'b');
        const { settings } = await getStatus(api);
        expect(settings.profiles.map(p => p.id)).toEqual(['a', 'b', 'c']);
        expect(settings.lastProfileId).toBe('b');
    });

    test('null switches to direct and keeps the last profile', async () => {
        const api = await setup({ lastProfileId: 'a' });
        await switchTo(api, null);
        expect(api.proxy.state.value).toEqual({ mode: 'direct' });
        expect((await getStatus(api)).settings.lastProfileId).toBe('a');
    });

    test('rejects an unknown profile', async () => {
        const api = await setup();
        await expect(switchTo(api, 'nope')).rejects.toThrow('Unknown profile');
        expect(api.proxy.state.value).toEqual({ mode: 'system' });
    });

    test('refuses when another extension controls the proxy', async () => {
        const api = await setup(
            {},
            { levelOfControl: 'controlled_by_other_extensions' },
        );
        await expect(switchTo(api, 'a')).rejects.toThrow(
            'Another extension controls the proxy',
        );
        expect(api.proxy.state.value).toEqual({ mode: 'system' });
    });
});

describe('toggle', () => {
    test('from a profile goes direct', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        await toggle(api);
        expect(api.proxy.state.value).toEqual({ mode: 'direct' });
    });

    test('from direct returns to the last profile', async () => {
        const api = await setup();
        await switchTo(api, 'b');
        await switchTo(api, null);
        await toggle(api);
        expect(api.proxy.state.value).toEqual(fixedFor(b));
    });

    test('with no last profile picks the first one', async () => {
        const api = await setup({ profiles: [b, c] });
        await toggle(api);
        expect(api.proxy.state.value).toEqual(fixedFor(b));
    });

    test('with no profiles does nothing', async () => {
        const api = await setup({ profiles: [] });
        await toggle(api);
        expect(api.proxy.state.value).toEqual({ mode: 'system' });
    });

    test('does nothing when another extension controls the proxy', async () => {
        const api = await setup(
            {},
            { levelOfControl: 'controlled_by_other_extensions' },
        );
        await toggle(api);
        expect(api.proxy.state.value).toEqual({ mode: 'system' });
    });
});

describe('health', () => {
    test('a burst of errors keeps the first timestamp and one alarm', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        vi.advanceTimersByTime(2001); // past the post-switch grace period
        await markDown(api);
        vi.advanceTimersByTime(5000);
        await markDown(api);
        await markDown(api);
        expect(api.storage.session.data.get('downAt')).toBe(1_002_001);
        expect([...api.alarms.all.keys()]).toEqual(['health-clear']);
        expect(api.alarms.all.get('health-clear')).toEqual({ delayInMinutes: 0.5 });
        expect((await getStatus(api)).down).toBe(true);
    });

    test('concurrent errors write downAt once', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        vi.advanceTimersByTime(2001); // past the post-switch grace period
        const set = vi.spyOn(api.storage.session, 'set');
        await Promise.all([markDown(api), markDown(api), markDown(api), markDown(api)]);
        expect(set).toHaveBeenCalledTimes(1);
        expect([...api.alarms.all.keys()]).toEqual(['health-clear']);
    });

    test('errors while direct are ignored', async () => {
        const api = await setup();
        await switchTo(api, null);
        await markDown(api);
        expect(api.storage.session.data.has('downAt')).toBe(false);
        expect(api.alarms.all.size).toBe(0);
    });

    test('clearDown clears the down state', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        await markDown(api);
        await clearDown(api);
        expect((await getStatus(api)).down).toBe(false);
    });

    test('switching clears the down state and its alarm', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        await markDown(api);
        await switchTo(api, 'b');
        expect((await getStatus(api)).down).toBe(false);
        expect(api.alarms.all.size).toBe(0);
    });

    test('down is false when the active setting is not a profile', async () => {
        const api = await setup();
        await api.storage.session.set({ downAt: 1 });
        expect((await getStatus(api)).down).toBe(false);
    });
});

describe('refreshBadge', () => {
    /** Stand-in renderer: records which tint the icon was drawn with. */
    const render = tint => ({ 16: `icon:${tint ?? 'plain'}` });

    test('tints the icon with the active profile color and shows no badge', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        await refreshBadge(api, render);
        expect(api.action.badge).toEqual({
            text: '',
            color: '#cf222e',
            title: 'Ghost Proxy — alpha (socks5 127.0.0.1:1080)',
            icon: { 16: 'icon:#4493f8' },
        });
    });

    test('direct draws the plain icon', async () => {
        const api = await setup();
        await switchTo(api, null);
        await refreshBadge(api, render);
        expect(api.action.badge.icon).toEqual({ 16: 'icon:plain' });
    });

    test('restores the red "!" from session state after a worker restart', async () => {
        const api = await setup();
        await switchTo(api, 'b');
        vi.advanceTimersByTime(2001); // past the post-switch grace period
        await markDown(api);
        api.action.badge.text = '';
        await refreshBadge(api, render);
        expect(api.action.badge).toMatchObject({
            text: '!',
            color: '#cf222e',
            icon: { 16: 'icon:#3fb950' },
        });
    });
});

describe('getStatus', () => {
    test('reports control and the matched profile', async () => {
        const api = await setup({}, { levelOfControl: 'not_controllable' });
        const status = await getStatus(api);
        expect(status.control).toEqual({
            canSwitch: false,
            reason: 'Proxy settings are managed by policy',
        });
        expect(status.active).toEqual({ kind: 'system' });
    });
});

describe('saveAndReapply', () => {
    test('editing the active profile re-applies its new endpoint', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        const moved = { ...a, port: 2080 };
        await saveAndReapply(api, {
            profiles: [moved, b],
            bypassList,
            lastProfileId: 'a',
        });
        expect(api.proxy.state.value).toEqual(fixedFor(moved));
    });

    test('changing the bypass list while a proxy is active re-applies it', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        await saveAndReapply(api, {
            profiles: [a, b],
            bypassList: ['x'],
            lastProfileId: 'a',
        });
        expect(api.proxy.state.value).toEqual({
            ...fixedFor(a),
            rules: { ...fixedFor(a).rules, bypassList: ['x'] },
        });
    });

    test('deleting the active profile switches to direct', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        await saveAndReapply(api, { profiles: [b], bypassList, lastProfileId: null });
        expect(api.proxy.state.value).toEqual({ mode: 'direct' });
    });

    test('editing an inactive profile leaves Chrome untouched', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        const set = vi.spyOn(api.proxy.settings, 'set');
        await saveAndReapply(api, {
            profiles: [a, { ...b, port: 3000 }],
            bypassList,
            lastProfileId: 'a',
        });
        expect(set).not.toHaveBeenCalled();
        expect((await getStatus(api)).settings.profiles[1]?.port).toBe(3000);
    });

    test('saves even when another extension controls the proxy', async () => {
        const api = await setup(
            {},
            { levelOfControl: 'controlled_by_other_extensions' },
        );
        await saveAndReapply(api, { profiles: [c], bypassList, lastProfileId: null });
        expect((await getStatus(api)).settings.profiles).toEqual([c]);
    });
});

describe('errors right after a switch', () => {
    test('are ignored for two seconds: they belong to the previous proxy', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        vi.advanceTimersByTime(2500);
        await switchTo(api, 'b');
        await markDown(api);
        expect((await getStatus(api)).down).toBe(false);
        vi.advanceTimersByTime(2001);
        await markDown(api);
        expect((await getStatus(api)).down).toBe(true);
    });
});

describe('profiles sharing an endpoint', () => {
    test('the last selected one is reported active', async () => {
        const twin = { ...a, id: 'twin', name: 'twin', color: 'pink' };
        const api = await setup({ profiles: [a, twin] });
        await switchTo(api, 'twin');
        expect((await getStatus(api)).active).toEqual({
            kind: 'profile',
            profile: twin,
        });
    });
});

describe('alarm restarts during a burst', () => {
    test('are limited to one per second once the proxy is marked down', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        vi.advanceTimersByTime(3000);
        await markDown(api);
        const create = vi.spyOn(api.alarms, 'create');
        await markDown(api);
        await markDown(api);
        expect(create).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1001);
        await markDown(api);
        expect(create).toHaveBeenCalledTimes(1);
    });
});

describe('reads', () => {
    test("toggle reads Chrome's proxy setting once", async () => {
        const api = await setup();
        const get = vi.spyOn(api.proxy.settings, 'get');
        await toggle(api);
        expect(get).toHaveBeenCalledTimes(1);
    });

    test("saveAndReapply reads Chrome's proxy setting once", async () => {
        const api = await setup();
        await switchTo(api, 'a');
        const get = vi.spyOn(api.proxy.settings, 'get');
        await saveAndReapply(api, {
            profiles: [{ ...a, port: 2080 }, b],
            bypassList,
            lastProfileId: 'a',
        });
        expect(get).toHaveBeenCalledTimes(1);
    });
});

describe('refreshBadge skips unchanged state', () => {
    test('a second refresh with the same state makes no toolbar calls', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        const render = tint => ({ 16: `icon:${tint}` });
        await refreshBadge(api, render);
        const setIcon = vi.spyOn(api.action, 'setIcon');
        await refreshBadge(api, render);
        expect(setIcon).not.toHaveBeenCalled();
        await switchTo(api, 'b');
        await refreshBadge(api, render);
        expect(setIcon).toHaveBeenCalledTimes(1);
    });
});

describe('deletePrompt', () => {
    test('asks before deleting the proxy in use', async () => {
        const api = await setup();
        await switchTo(api, 'a');
        expect(deletePrompt(await getStatus(api), 'a')).toBe(
            'alpha is in use. Delete it and switch to Direct?',
        );
        expect(deletePrompt(await getStatus(api), 'b')).toBeNull();
    });

    test('does not promise a switch it cannot make', async () => {
        const api = await setup(
            {},
            { levelOfControl: 'controlled_by_other_extensions' },
        );
        api.proxy.state.value = {
            mode: 'fixed_servers',
            rules: { singleProxy: { scheme: 'socks5', host: '127.0.0.1', port: 1080 } },
        };
        expect(deletePrompt(await getStatus(api), 'a')).toBeNull();
    });
});

describe('isRelevantChange', () => {
    test.each([
        [{ settings: {} }, 'local', true],
        [{ lastProfileId: {} }, 'local', true],
        [{ downAt: {} }, 'session', true],
        [{ switchedAt: {} }, 'session', false],
        [{ other: {} }, 'local', false],
        [{ settings: {} }, 'sync', false],
    ])('%j in %s → %s', (changes, area, expected) => {
        expect(isRelevantChange(changes, area)).toBe(expected);
    });
});

describe('createCoalescer', () => {
    test('calls during a run cause exactly one more run', async () => {
        vi.useRealTimers();
        let runs = 0;
        /** @type {(() => void)[]} */
        const release = [];
        const run = createCoalescer(
            () =>
                new Promise(resolve => {
                    runs++;
                    release.push(resolve);
                }),
        );
        const first = run();
        run();
        run();
        run();
        expect(runs).toBe(1);
        release.shift()?.();
        await new Promise(r => setTimeout(r, 0));
        expect(runs).toBe(2);
        release.shift()?.();
        await first;
        expect(runs).toBe(2);
        run();
        expect(runs).toBe(3);
        release.shift()?.();
    });
});

describe('Firefox', () => {
    test("switching writes Firefox's setting shape and reads it back as active", async () => {
        const api = await setup({}, { firefox: true });
        await switchTo(api, 'b');
        expect(api.proxy.state.value).toEqual({
            proxyType: 'manual',
            socks: '127.0.0.1:1081',
            socksVersion: 5,
            proxyDNS: true,
            passthrough: 'localhost',
        });
        expect((await getStatus(api)).active).toEqual({ kind: 'profile', profile: b });
        await switchTo(api, null);
        expect(api.proxy.state.value).toEqual({ proxyType: 'none' });
    });

    test('without private-window access switching is blocked with directions', async () => {
        const api = await setup({}, { firefox: true, privateAccess: false });
        const { control } = await getStatus(api);
        expect(control).toEqual({
            canSwitch: false,
            reason: 'Allow Ghost Proxy to run in private windows: about:addons → Ghost Proxy → Run in Private Windows',
        });
        await expect(switchTo(api, 'a')).rejects.toThrow(
            'Allow Ghost Proxy to run in private windows',
        );
    });

    test('Chrome never asks about private windows', async () => {
        const api = await setup({}, { privateAccess: false });
        expect((await getStatus(api)).control.canSwitch).toBe(true);
    });
});
