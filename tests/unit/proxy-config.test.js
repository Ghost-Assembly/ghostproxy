import { describe, expect, test } from 'vitest';
import {
    buildProxyValue,
    controlFor,
    flavorOf,
    indicatorFor,
    matchActive,
} from '../../extension/lib/proxy-config.js';

const a = {
    id: 'a',
    name: 'work-jump',
    host: '127.0.0.1',
    port: 1080,
    scheme: 'socks5',
    color: 'blue',
};
const b = {
    id: 'b',
    name: 'home',
    host: '127.0.0.1',
    port: 1081,
    scheme: 'socks4',
    color: 'green',
};
const fixed = (p, bypassList = []) => ({
    mode: 'fixed_servers',
    rules: {
        singleProxy: { scheme: p.scheme, host: p.host, port: p.port },
        bypassList,
    },
});

describe('buildProxyValue', () => {
    test('null builds direct mode', () => {
        expect(buildProxyValue(null, ['localhost'])).toEqual({ mode: 'direct' });
    });

    test('a profile builds fixed_servers with a copy of the bypass list', () => {
        const bypass = ['localhost', '<local>'];
        const value = buildProxyValue(a, bypass);
        expect(value).toEqual(fixed(a, bypass));
        expect(value.rules?.bypassList).not.toBe(bypass);
    });
});

describe('matchActive', () => {
    test('direct mode', () => {
        expect(matchActive({ mode: 'direct' }, [a])).toEqual({ kind: 'direct' });
    });

    test.each([{ mode: 'system' }, undefined, {}])('system for %j', value => {
        expect(matchActive(value, [a])).toEqual({ kind: 'system' });
    });

    test('matches a profile by scheme, host and port', () => {
        expect(matchActive(fixed(b), [a, b])).toEqual({ kind: 'profile', profile: b });
    });

    test('a preferred profile wins when several share an endpoint', () => {
        const twin = { ...a, id: 'twin', name: 'twin' };
        expect(matchActive(fixed(a), [a, twin], 'twin')).toEqual({
            kind: 'profile',
            profile: twin,
        });
    });

    test('first profile wins when two share an endpoint', () => {
        const twin = { ...a, id: 'twin', name: 'twin' };
        expect(matchActive(fixed(a), [a, twin])).toEqual({
            kind: 'profile',
            profile: a,
        });
    });

    test.each([
        ['a different port', fixed({ ...a, port: 9 })],
        ['a different scheme', fixed({ ...a, scheme: 'socks4' })],
        ['a different host', fixed({ ...a, host: 'other' })],
        ['a PAC script', { mode: 'pac_script', pacScript: { data: 'x' } }],
        [
            'per-scheme proxies',
            { mode: 'fixed_servers', rules: { proxyForHttp: { host: 'x' } } },
        ],
        ['auto-detect', { mode: 'auto_detect' }],
    ])('other for %s', (_label, value) => {
        expect(matchActive(value, [a])).toEqual({ kind: 'other' });
    });
});

describe('controlFor', () => {
    test.each(['controllable_by_this_extension', 'controlled_by_this_extension'])(
        '%s can switch',
        level => {
            expect(controlFor(level)).toEqual({ canSwitch: true, reason: null });
        },
    );

    test.each([
        ['controlled_by_other_extensions', 'Another extension controls the proxy'],
        ['not_controllable', 'Proxy settings are managed by policy'],
        ['something_new', 'Proxy settings are unavailable'],
    ])('%s cannot switch', (level, reason) => {
        expect(controlFor(level)).toEqual({ canSwitch: false, reason });
    });
});

describe('indicatorFor', () => {
    test('active profile: icon tinted with its color, no badge, endpoint in title', () => {
        expect(indicatorFor({ kind: 'profile', profile: a }, false)).toEqual({
            tint: '#4493f8',
            badgeText: '',
            badgeColor: '#cf222e',
            title: 'Ghost Proxy — work-jump (socks5 127.0.0.1:1080)',
        });
    });

    test('active profile that is down keeps its color and adds a red "!"', () => {
        expect(indicatorFor({ kind: 'profile', profile: b }, true)).toEqual({
            tint: '#3fb950',
            badgeText: '!',
            badgeColor: '#cf222e',
            title: 'Ghost Proxy — home (socks4 127.0.0.1:1081) — proxy down',
        });
    });

    test.each([
        [{ kind: 'direct' }, '', 'Ghost Proxy — Direct'],
        [{ kind: 'system' }, '', 'Ghost Proxy — System settings'],
        [{ kind: 'other' }, '?', 'Ghost Proxy — Proxy set elsewhere'],
    ])('%j: untinted icon, ignores the down flag', (active, badgeText, title) => {
        expect(indicatorFor(active, true)).toEqual({
            tint: null,
            badgeText,
            badgeColor: '#6e7781',
            title,
        });
    });
});

describe('Firefox', () => {
    const manual = (p, passthrough = '') => ({
        proxyType: 'manual',
        socks: `${p.host}:${p.port}`,
        socksVersion: p.scheme === 'socks5' ? 5 : 4,
        proxyDNS: p.scheme === 'socks5',
        passthrough,
    });

    test('flavorOf tells the two setting shapes apart', () => {
        expect(flavorOf({ proxyType: 'system' })).toBe('firefox');
        expect(flavorOf({ mode: 'system' })).toBe('chrome');
        expect(flavorOf(undefined)).toBe('chrome');
    });

    test('direct is proxyType none', () => {
        expect(buildProxyValue(null, ['x'], 'firefox')).toEqual({ proxyType: 'none' });
    });

    test('SOCKS5 sends DNS through the proxy; SOCKS4 cannot', () => {
        expect(buildProxyValue(a, ['localhost', '<local>'], 'firefox')).toEqual(
            manual(a, 'localhost, <local>'),
        );
        expect(buildProxyValue(b, [], 'firefox')).toEqual(manual(b));
    });

    test.each([
        [{ proxyType: 'none' }, { kind: 'direct' }],
        [{ proxyType: 'system' }, { kind: 'system' }],
        [{ proxyType: 'autoDetect' }, { kind: 'other' }],
        [{ proxyType: 'manual', http: 'proxy.example:8080' }, { kind: 'other' }],
    ])('matchActive(%j)', (value, expected) => {
        expect(matchActive(value, [a, b])).toEqual(expected);
    });

    test('matchActive finds the profile by socks address and version', () => {
        expect(matchActive(manual(b), [a, b])).toEqual({ kind: 'profile', profile: b });
        expect(matchActive({ ...manual(a), socksVersion: 4 }, [a, b])).toEqual({
            kind: 'other',
        });
        expect(
            matchActive({ ...manual(a), socks: 'socks://127.0.0.1:1080' }, [a]),
        ).toEqual({
            kind: 'profile',
            profile: a,
        });
    });

    test('matchActive ignores manual settings that also send HTTP elsewhere', () => {
        expect(matchActive({ ...manual(a), http: 'proxy.example:8080' }, [a])).toEqual({
            kind: 'other',
        });
    });
});
