/**
 * Proxy profiles and settings: validation at the storage and form boundary.
 *
 * @typedef {'socks5' | 'socks4'} Scheme
 * @typedef {'blue' | 'green' | 'orange' | 'purple' | 'pink' | 'yellow' | 'teal' | 'silver'} ColorId
 * @typedef {{ id: ColorId, name: string, hex: string }} Color
 * @typedef {{ id: string, name: string, host: string, port: number, scheme: Scheme,
 *   color: ColorId }} Profile
 * @typedef {{ profiles: Profile[], bypassList: string[], lastProfileId: string | null }} Settings
 * @typedef {'id' | 'name' | 'host' | 'port' | 'scheme'} Field
 * @typedef {{ profile: Profile } | { errors: Partial<Record<Field, string>> }} Validation
 */

/** @type {readonly Scheme[]} */
export const SCHEMES = Object.freeze(['socks5', 'socks4']);

/** @type {readonly string[]} */
export const DEFAULT_BYPASS = Object.freeze([
    'localhost',
    '127.0.0.1',
    '::1',
    '<local>',
]);

/**
 * Profile colors, chosen to read on the icon's dark tile. No red: red means "proxy down".
 * @type {readonly Color[]}
 */
export const PALETTE = Object.freeze([
    { id: 'blue', name: 'Blue', hex: '#4493f8' },
    { id: 'green', name: 'Green', hex: '#3fb950' },
    { id: 'orange', name: 'Orange', hex: '#f0883e' },
    { id: 'purple', name: 'Purple', hex: '#ab7df8' },
    { id: 'pink', name: 'Pink', hex: '#f778ba' },
    { id: 'yellow', name: 'Yellow', hex: '#e3b341' },
    { id: 'teal', name: 'Teal', hex: '#39c5cf' },
    { id: 'silver', name: 'Silver', hex: '#c9d1d9' },
]);

/** @param {number} index @returns {ColorId} */
const colorAt = index => /** @type {Color} */ (PALETTE[index % PALETTE.length]).id;

/**
 * The first palette color no profile uses yet; cycles once all are taken.
 * @param {readonly Profile[]} profiles
 * @returns {ColorId}
 */
export function nextColor(profiles) {
    const used = new Set(profiles.map(p => p.color));
    return PALETTE.find(c => !used.has(c.id))?.id ?? colorAt(profiles.length);
}

const NAME_MAX = 40;
const STORAGE_KEY = 'settings';
const LAST_KEY = 'lastProfileId';
const LABEL_CHARS = /^[A-Za-z0-9-]+$/;
const OCTET = /^(?:0|[1-9]\d{0,2})$/;

/** @param {string} host */
function isIPv4(host) {
    const parts = host.split('.');
    return parts.length === 4 && parts.every(p => OCTET.test(p) && Number(p) <= 255);
}

/** @param {string} host */
function isValidHost(host) {
    if (host.length === 0 || host.length > 253) return false;
    const labels = host.split('.');
    // All-numeric dotted names are IPv4 or nothing: never accept "256.1.1.1" as a hostname.
    if (labels.every(l => /^\d+$/.test(l))) return isIPv4(host);
    return labels.every(
        l =>
            l.length <= 63 &&
            LABEL_CHARS.test(l) &&
            !l.startsWith('-') &&
            !l.endsWith('-'),
    );
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate untrusted profile input from storage or the options form. A missing or unknown
 * color is replaced with `fallbackColor` rather than rejected.
 * @param {unknown} raw
 * @param {ColorId} [fallbackColor]
 * @returns {Validation}
 */
export function validateProfile(raw, fallbackColor = 'blue') {
    const r = isRecord(raw) ? raw : {};
    /** @type {Partial<Record<Field, string>>} */
    const errors = {};
    const id = typeof r.id === 'string' ? r.id : '';
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    // Chrome lowercases the host it stores; match that so matchActive can find the profile.
    const host = typeof r.host === 'string' ? r.host.trim().toLowerCase() : '';
    const port = r.port;
    const scheme = SCHEMES.find(s => s === r.scheme);
    const color = PALETTE.find(c => c.id === r.color)?.id ?? fallbackColor;

    if (id.length === 0) errors.id = 'Missing id';
    if (name.length === 0 || name.length > NAME_MAX) {
        errors.name = `Use 1 to ${NAME_MAX} characters`;
    }
    if (!isValidHost(host)) errors.host = 'Use a hostname or IPv4 address';
    if (
        typeof port !== 'number' ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
    ) {
        errors.port = 'Use a port from 1 to 65535';
    }
    if (!scheme) errors.scheme = 'Choose SOCKS5 or SOCKS4';
    if (Object.keys(errors).length > 0 || typeof port !== 'number' || !scheme)
        return { errors };
    return { profile: { id, name, host, port, scheme, color } };
}

/**
 * Sanitize stored settings: drop invalid entries, keep the valid ones in order.
 * @param {unknown} raw
 * @returns {Settings}
 */
export function parseSettings(raw) {
    const r = isRecord(raw) ? raw : {};
    /** @type {Profile[]} */
    const profiles = [];
    const seen = new Set();
    for (const entry of Array.isArray(r.profiles) ? r.profiles : []) {
        const result = validateProfile(entry, colorAt(profiles.length));
        if ('profile' in result && !seen.has(result.profile.id)) {
            seen.add(result.profile.id);
            profiles.push(result.profile);
        }
    }
    const bypassList = Array.isArray(r.bypassList)
        ? [...new Set(r.bypassList.filter(x => typeof x === 'string'))]
        : [...DEFAULT_BYPASS];
    const lastProfileId =
        typeof r.lastProfileId === 'string' && seen.has(r.lastProfileId)
            ? r.lastProfileId
            : null;
    return { profiles, bypassList, lastProfileId };
}

/**
 * Another profile with the same scheme, host and port. Chrome's setting only records the
 * endpoint, so two such profiles could not be told apart.
 * @param {readonly Profile[]} profiles
 * @param {Profile} profile
 * @returns {Profile | null}
 */
export function endpointConflict(profiles, profile) {
    return (
        profiles.find(
            p =>
                p.id !== profile.id &&
                p.scheme === profile.scheme &&
                p.host === profile.host &&
                p.port === profile.port,
        ) ?? null
    );
}

/**
 * Replace the profile with the same id, or append it (a new profile, or one another tab
 * deleted while it was being edited: the edit is kept rather than lost).
 * @param {readonly Profile[]} profiles
 * @param {Profile} profile
 * @returns {Profile[]}
 */
export function upsertProfile(profiles, profile) {
    const at = profiles.findIndex(p => p.id === profile.id);
    return at < 0 ? [...profiles, profile] : profiles.with(at, profile);
}

/**
 * Move a profile one place by id. Returns the same array when there is nothing to move.
 * @template {readonly Profile[]} T
 * @param {T} profiles
 * @param {string} id
 * @param {-1 | 1} step
 * @returns {T | Profile[]}
 */
export function moveProfile(profiles, id, step) {
    const from = profiles.findIndex(p => p.id === id);
    const to = from + step;
    if (from < 0 || to < 0 || to >= profiles.length) return profiles;
    return profiles
        .toSpliced(from, 1)
        .toSpliced(to, 0, ...profiles.slice(from, from + 1));
}

/**
 * Parse the options page's bypass textarea.
 * @param {string} text
 * @returns {string[]}
 */
export function parseBypassList(text) {
    const entries = text
        .split(/[\n,]/)
        .map(s => s.trim())
        .filter(Boolean);
    return [...new Set(entries)];
}

/** @returns {string} */
export function newProfileId() {
    return crypto.randomUUID();
}

/**
 * @typedef {{ storage: { local: {
 *   get(keys: string[]): Promise<Record<string, unknown>>,
 *   set(items: Record<string, unknown>): Promise<void> } } }} StorageApi
 */

/**
 * `lastProfileId` lives under its own key so recording a switch never rewrites (and can never
 * overwrite) the profile list another page may be saving at the same moment.
 * @param {StorageApi} api
 * @returns {Promise<Settings>}
 */
export async function loadSettings(api) {
    const { settings, lastProfileId } = await api.storage.local.get([
        STORAGE_KEY,
        LAST_KEY,
    ]);
    return parseSettings(
        isRecord(settings) ? { ...settings, lastProfileId } : { lastProfileId },
    );
}

/**
 * Save the profile list and bypass list. `settings.lastProfileId` is ignored; see
 * {@link saveLastProfileId}.
 * @param {StorageApi} api
 * @param {Settings} settings
 */
export async function saveSettings(api, { profiles, bypassList }) {
    await api.storage.local.set({ [STORAGE_KEY]: { profiles, bypassList } });
}

/**
 * @param {StorageApi} api
 * @param {string} profileId
 */
export async function saveLastProfileId(api, profileId) {
    await api.storage.local.set({ [LAST_KEY]: profileId });
}
