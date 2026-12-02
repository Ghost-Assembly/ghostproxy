/**
 * Everything that reads or changes ghostproxy's state. Chrome's proxy setting is the source
 * of truth for what is active; health lives in session storage so it survives a service
 * worker restart but not a browser restart.
 *
 * @typedef {import('./profiles.js').Settings} Settings
 * @typedef {import('./proxy-config.js').Active} Active
 * @typedef {import('./proxy-config.js').Control} Control
 * @typedef {import('./proxy-config.js').Flavor} Flavor
 * @typedef {Pick<typeof chrome, 'storage' | 'proxy' | 'alarms' | 'action' | 'extension'>} Api
 * @typedef {{ settings: Settings, active: Active, control: Control, down: boolean,
 *   downAt: number | null, flavor: Flavor }} Status
 */

import { loadSettings, saveLastProfileId, saveSettings } from './profiles.js';
import {
    buildProxyValue,
    controlFor,
    flavorOf,
    indicatorFor,
    matchActive,
} from './proxy-config.js';

export const HEALTH_ALARM = 'health-clear';
const DOWN_KEY = 'downAt';
const SWITCHED_KEY = 'switchedAt';
/** Clear the down state once no proxy error has fired for 30 seconds. */
const HEALTH_DELAY_MINUTES = 0.5;
/** Firefox only lets extensions with private-window access change the proxy. */
const PRIVATE_ACCESS_REASON =
    'Allow Ghost Proxy to run in private windows: about:addons → Ghost Proxy → Run in Private Windows';
/** Errors this soon after a switch come from requests still in flight to the previous proxy. */
const SWITCH_GRACE_MS = 2000;
/** During a burst, restart the quiet-period alarm at most this often. */
const ALARM_RESTART_MS = 1000;

/**
 * @param {Api} api
 * @returns {Promise<Status>}
 */
export async function getStatus(api) {
    const [settings, proxy, { downAt }] = await Promise.all([
        loadSettings(api),
        api.proxy.settings.get({ incognito: false }),
        api.storage.session.get(DOWN_KEY),
    ]);
    const flavor = flavorOf(proxy.value);
    const active = matchActive(proxy.value, settings.profiles, settings.lastProfileId);
    const since = typeof downAt === 'number' ? downAt : null;
    let control = controlFor(proxy.levelOfControl);
    if (
        control.canSwitch &&
        flavor === 'firefox' &&
        !(await api.extension.isAllowedIncognitoAccess())
    ) {
        control = { canSwitch: false, reason: PRIVATE_ACCESS_REASON };
    }
    return {
        settings,
        active,
        control,
        down: since !== null && active.kind === 'profile',
        downAt: since,
        flavor,
    };
}

/**
 * Point the browser at a profile, or at Direct when `profileId` is null.
 * @param {Api} api
 * @param {string | null} profileId
 */
export async function switchTo(api, profileId) {
    await apply(api, await getStatus(api), profileId);
}

/**
 * `switchTo` with a status the caller already read.
 * @param {Api} api
 * @param {Status} status
 * @param {string | null} profileId
 */
async function apply(api, { settings, control, flavor }, profileId) {
    if (!control.canSwitch)
        throw new Error(control.reason ?? 'Proxy settings are unavailable');
    const profile =
        profileId === null ? null : settings.profiles.find(p => p.id === profileId);
    if (profile === undefined) throw new Error('Unknown profile');
    // Record the choice first: matchActive prefers it when profiles share an endpoint, and the
    // proxy change event that follows should already see it.
    if (profile !== null && settings.lastProfileId !== profile.id) {
        await saveLastProfileId(api, profile.id);
    }
    await api.storage.session.set({ [SWITCHED_KEY]: Date.now() });
    // No `scope`: Chrome defaults to 'regular' and Firefox has no such option.
    await api.proxy.settings.set({
        value: /** @type {chrome.proxy.ProxyConfig} */ (
            buildProxyValue(profile, settings.bypassList, flavor)
        ),
    });
    await clearDown(api);
}

/**
 * Last proxy ⇄ Direct. Does nothing when there is nothing to switch to or switching is blocked.
 * @param {Api} api
 */
export async function toggle(api) {
    const status = await getStatus(api);
    const { settings, active, control } = status;
    if (!control.canSwitch) return;
    if (active.kind === 'profile') return apply(api, status, null);
    const target = settings.lastProfileId ?? settings.profiles[0]?.id;
    if (target !== undefined) await apply(api, status, target);
}

/** Serializes markDown: Chrome fires onProxyError once per failed request, often in bursts. */
let healthQueue = Promise.resolve();

/**
 * Record a proxy error against the active proxy and (re)start the quiet-period alarm.
 * Calls run one at a time so a burst records `downAt` once.
 * @param {Api} api
 * @returns {Promise<void>}
 */
export function markDown(api) {
    const run = healthQueue.then(() => recordDown(api));
    healthQueue = run.catch(() => {});
    return run;
}

/** When the alarm was last (re)started, per api, so a burst does not restart it per error. */
const alarmStarted = new WeakMap();

/** @param {Api} api */
async function recordDown(api) {
    const now = Date.now();
    const { downAt, switchedAt } = await api.storage.session.get([
        DOWN_KEY,
        SWITCHED_KEY,
    ]);
    if (typeof switchedAt === 'number' && now - switchedAt < SWITCH_GRACE_MS) return;
    if (typeof downAt !== 'number') {
        const { active } = await getStatus(api);
        if (active.kind !== 'profile') return;
        await api.storage.session.set({ [DOWN_KEY]: now });
    } else if (now - (alarmStarted.get(api) ?? 0) < ALARM_RESTART_MS) {
        return;
    }
    alarmStarted.set(api, now);
    await api.alarms.create(HEALTH_ALARM, { delayInMinutes: HEALTH_DELAY_MINUTES });
}

/** @param {Api} api */
export async function clearDown(api) {
    await Promise.all([
        api.storage.session.remove(DOWN_KEY),
        api.alarms.clear(HEALTH_ALARM),
    ]);
}

/** The last indicator drawn, per api, so unchanged state costs no toolbar calls. */
const drawn = new WeakMap();

/**
 * Draw the toolbar state. `renderIcon` turns a tint (or null) into `setIcon` image data; it is a
 * parameter so this stays testable outside a browser (see lib/icon.js for the real one).
 * @param {Api} api
 * @param {(tint: string | null) => Record<number, ImageData>} renderIcon
 */
export async function refreshBadge(api, renderIcon) {
    const { active, down } = await getStatus(api);
    const indicator = indicatorFor(active, down);
    const key = JSON.stringify(indicator);
    if (drawn.get(api) === key) return;
    drawn.set(api, key);
    const { tint, badgeText, badgeColor, title } = indicator;
    await Promise.all([
        api.action.setIcon({ imageData: renderIcon(tint) }),
        api.action.setBadgeText({ text: badgeText }),
        api.action.setBadgeBackgroundColor({ color: badgeColor }),
        api.action.setTitle({ title }),
    ]);
}

/**
 * Whether a storage change can affect what the toolbar or popup shows.
 * @param {Record<string, unknown>} changes
 * @param {string} area
 */
export function isRelevantChange(changes, area) {
    if (area === 'local') return 'settings' in changes || 'lastProfileId' in changes;
    if (area === 'session') return DOWN_KEY in changes;
    return false;
}

/**
 * Wrap an async task so overlapping calls coalesce: while it runs, any number of further calls
 * schedule exactly one more run afterwards.
 * @param {() => Promise<unknown>} task
 * @returns {() => Promise<void>}
 */
export function createCoalescer(task) {
    /** @type {Promise<void> | null} */
    let running = null;
    let again = false;
    const start = () => {
        running = (async () => {
            try {
                do {
                    again = false;
                    await task();
                } while (again);
            } finally {
                running = null;
            }
        })();
        return running;
    };
    return () => {
        if (running) {
            again = true;
            return running;
        }
        return start();
    };
}

/**
 * The confirmation to show before deleting a profile, or null when none is needed. Only the
 * profile in use, and only when this extension can actually switch away from it.
 * @param {Status} status
 * @param {string} profileId
 * @returns {string | null}
 */
export function deletePrompt({ active, control }, profileId) {
    if (
        active.kind !== 'profile' ||
        active.profile.id !== profileId ||
        !control.canSwitch
    ) {
        return null;
    }
    return `${active.profile.name} is in use. Delete it and switch to Direct?`;
}

/**
 * Save edited settings; if the active proxy's endpoint or the bypass list changed, re-apply
 * it, and if the active proxy was deleted, switch to Direct.
 * @param {Api} api
 * @param {Settings} next
 */
export async function saveAndReapply(api, next) {
    const before = await getStatus(api);
    await saveSettings(api, next);
    if (before.active.kind !== 'profile' || !before.control.canSwitch) return;
    const old = before.active.profile;
    const updated = next.profiles.find(p => p.id === old.id);
    const status = {
        ...before,
        settings: { ...next, lastProfileId: before.settings.lastProfileId },
    };
    if (updated === undefined) return apply(api, status, null);
    const endpointChanged =
        updated.scheme !== old.scheme ||
        updated.host !== old.host ||
        updated.port !== old.port;
    const bypassChanged =
        next.bypassList.join('\n') !== before.settings.bypassList.join('\n');
    if (endpointChanged || bypassChanged) await apply(api, status, old.id);
}
