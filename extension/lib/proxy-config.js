/**
 * Translate between profiles and the browser's proxy setting, and describe what is active.
 * Chrome and Firefox store the setting in different shapes; everything else is shared.
 *
 * @typedef {import('./profiles.js').Profile} Profile
 * @typedef {'chrome' | 'firefox'} Flavor
 * @typedef {{ kind: 'direct' } | { kind: 'system' } | { kind: 'profile', profile: Profile }
 *   | { kind: 'other' }} Active
 * @typedef {{ canSwitch: boolean, reason: string | null }} Control
 * @typedef {{ tint: string | null, badgeText: string, badgeColor: string, title: string }} Indicator
 * @typedef {{ scheme: string, host: string, port: number }} Endpoint
 * @typedef {{ proxyType?: string, socks?: string, socksVersion?: number, proxyDNS?: boolean,
 *   passthrough?: string, http?: string, ssl?: string }} FirefoxProxy
 */

import { PALETTE } from './profiles.js';

const RED = '#cf222e';
const GREY = '#6e7781';

/**
 * Which browser wrote a proxy setting, from its shape: Firefox's has `proxyType`.
 * @param {unknown} value  the `value` from `proxy.settings.get`
 * @returns {Flavor}
 */
export function flavorOf(value) {
    return typeof value === 'object' && value !== null && 'proxyType' in value
        ? 'firefox'
        : 'chrome';
}

/**
 * @param {Profile | null} profile  null for Direct
 * @param {readonly string[]} bypassList
 * @param {Flavor} [flavor]
 * @returns {object}
 */
export function buildProxyValue(profile, bypassList, flavor = 'chrome') {
    if (flavor === 'firefox') {
        if (profile === null) return { proxyType: 'none' };
        const socks5 = profile.scheme === 'socks5';
        return {
            proxyType: 'manual',
            socks: `${profile.host}:${profile.port}`,
            socksVersion: socks5 ? 5 : 4,
            // SOCKS4 cannot carry names, so DNS stays local; SOCKS5 resolves at the proxy.
            proxyDNS: socks5,
            passthrough: bypassList.join(', '),
        };
    }
    if (profile === null) return { mode: 'direct' };
    const { scheme, host, port } = profile;
    return {
        mode: 'fixed_servers',
        rules: { singleProxy: { scheme, host, port }, bypassList: [...bypassList] },
    };
}

/**
 * Reduce either browser's setting to direct, system, other, or the SOCKS endpoint in use.
 * @param {unknown} value
 * @returns {{ kind: 'direct' | 'system' | 'other' } | { kind: 'endpoint', endpoint: Endpoint }}
 */
function readSetting(value) {
    if (flavorOf(value) === 'firefox') {
        const v = /** @type {FirefoxProxy} */ (value);
        if (v.proxyType === 'none') return { kind: 'direct' };
        if (v.proxyType === 'system') return { kind: 'system' };
        if (v.proxyType !== 'manual' || v.http || v.ssl || !v.socks)
            return { kind: 'other' };
        const address = v.socks.replace(/^socks\w*:\/\//, '');
        const colon = address.lastIndexOf(':');
        const port = Number(address.slice(colon + 1));
        if (colon < 1 || !Number.isInteger(port)) return { kind: 'other' };
        const scheme = v.socksVersion === 4 ? 'socks4' : 'socks5';
        return {
            kind: 'endpoint',
            endpoint: { scheme, host: address.slice(0, colon), port },
        };
    }
    const v = /** @type {Partial<chrome.proxy.ProxyConfig> | undefined} */ (value);
    if (v?.mode === 'direct') return { kind: 'direct' };
    if (v?.mode === undefined || v.mode === 'system') return { kind: 'system' };
    const proxy = v.mode === 'fixed_servers' ? v.rules?.singleProxy : undefined;
    if (!proxy?.scheme || proxy.port === undefined) return { kind: 'other' };
    return {
        kind: 'endpoint',
        endpoint: { scheme: proxy.scheme, host: proxy.host, port: proxy.port },
    };
}

/**
 * Work out what the browser's proxy setting corresponds to.
 * @param {unknown} value  the `value` from `proxy.settings.get`
 * @param {readonly Profile[]} profiles
 * @param {string | null} [preferredId]  wins when several profiles share the endpoint
 * @returns {Active}
 */
export function matchActive(value, profiles, preferredId = null) {
    const setting = readSetting(value);
    if (setting.kind !== 'endpoint') return { kind: setting.kind };
    const { scheme, host, port } = setting.endpoint;
    const matches = profiles.filter(
        p => p.scheme === scheme && p.host === host && p.port === port,
    );
    const profile = matches.find(p => p.id === preferredId) ?? matches[0];
    return profile ? { kind: 'profile', profile } : { kind: 'other' };
}

const CAN_SWITCH = new Set([
    'controllable_by_this_extension',
    'controlled_by_this_extension',
]);
const BLOCKED = new Map([
    ['controlled_by_other_extensions', 'Another extension controls the proxy'],
    ['not_controllable', 'Proxy settings are managed by policy'],
]);

/**
 * @param {string} levelOfControl
 * @returns {Control}
 */
export function controlFor(levelOfControl) {
    if (CAN_SWITCH.has(levelOfControl)) return { canSwitch: true, reason: null };
    return {
        canSwitch: false,
        reason: BLOCKED.get(levelOfControl) ?? 'Proxy settings are unavailable',
    };
}

/**
 * What the toolbar shows: the icon's tile takes the active profile's color (`tint`; null for
 * the plain icon); the badge appears
 * only for problems ("!" proxy down, "?" proxy set elsewhere), so nothing is ever clipped.
 * @param {Active} active
 * @param {boolean} down
 * @returns {Indicator}
 */
export function indicatorFor(active, down) {
    switch (active.kind) {
        case 'profile': {
            const { name, scheme, host, port, color } = active.profile;
            const title = `Ghost Proxy — ${name} (${scheme} ${host}:${port})`;
            return {
                tint: PALETTE.find(c => c.id === color)?.hex ?? null,
                badgeText: down ? '!' : '',
                badgeColor: RED,
                title: down ? `${title} — proxy down` : title,
            };
        }
        case 'direct':
            return {
                tint: null,
                badgeText: '',
                badgeColor: GREY,
                title: 'Ghost Proxy — Direct',
            };
        case 'system':
            return {
                tint: null,
                badgeText: '',
                badgeColor: GREY,
                title: 'Ghost Proxy — System settings',
            };
        default:
            return {
                tint: null,
                badgeText: '?',
                badgeColor: GREY,
                title: 'Ghost Proxy — Proxy set elsewhere',
            };
    }
}
