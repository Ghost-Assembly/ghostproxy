/** In-memory stand-in for the parts of the `chrome` API ghostproxy uses. */

function createEvent() {
    const listeners = new Set();
    return {
        addListener: fn => listeners.add(fn),
        removeListener: fn => listeners.delete(fn),
        /** @param {...unknown} args */
        fire: (...args) => listeners.forEach(fn => fn(...args)),
    };
}

/** @param {string} areaName @param {ReturnType<typeof createEvent>} onChanged */
function createArea(areaName, onChanged) {
    const data = new Map();
    return {
        data,
        /** @param {string | string[] | null} [keys] */
        async get(keys) {
            const wanted = keys == null ? [...data.keys()] : [keys].flat();
            return Object.fromEntries(
                wanted
                    .filter(key => data.has(key))
                    .map(key => [key, structuredClone(data.get(key))]),
            );
        },
        /** @param {Record<string, unknown>} items */
        async set(items) {
            const entries = Object.entries(items);
            const changes = Object.fromEntries(
                entries.map(([key, value]) => [
                    key,
                    { oldValue: data.get(key), newValue: structuredClone(value) },
                ]),
            );
            for (const [key, value] of entries) data.set(key, structuredClone(value));
            onChanged.fire(changes, areaName);
        },
        /** @param {string | string[]} keys */
        async remove(keys) {
            const present = [keys].flat().filter(key => data.has(key));
            const changes = Object.fromEntries(
                present.map(key => [key, { oldValue: data.get(key) }]),
            );
            present.forEach(key => data.delete(key));
            onChanged.fire(changes, areaName);
        },
    };
}

/**
 * @param {{ levelOfControl?: string, firefox?: boolean, privateAccess?: boolean }} [options]
 *   `firefox` switches the proxy setting to Firefox's shape; `privateAccess` is Firefox's
 *   "Run in Private Windows" permission.
 */
export function createFakeChrome({
    levelOfControl = 'controllable_by_this_extension',
    firefox = false,
    privateAccess = true,
} = {}) {
    const onChanged = createEvent();
    const proxyOnChange = createEvent();
    /** @type {{ value: unknown, levelOfControl: string }} */
    const proxyState = {
        value: firefox ? { proxyType: 'system' } : { mode: 'system' },
        levelOfControl,
    };
    const alarms = new Map();
    const badge = {
        text: '',
        color: '',
        title: '',
        icon: /** @type {unknown} */ (null),
    };
    return {
        extension: {
            isAllowedIncognitoAccess: async () => privateAccess,
        },
        storage: {
            onChanged,
            local: createArea('local', onChanged),
            session: createArea('session', onChanged),
        },
        proxy: {
            state: proxyState,
            onProxyError: createEvent(),
            settings: {
                onChange: proxyOnChange,
                async get() {
                    return structuredClone(proxyState);
                },
                /** @param {{ value: unknown, scope?: string }} details */
                async set({ value }) {
                    if (firefox && !privateAccess) {
                        throw new Error(
                            'proxy.settings requires private browsing permission',
                        );
                    }
                    proxyState.value = structuredClone(value);
                    if (
                        proxyState.levelOfControl === 'controllable_by_this_extension'
                    ) {
                        proxyState.levelOfControl = 'controlled_by_this_extension';
                    }
                    proxyOnChange.fire(structuredClone(proxyState));
                },
            },
        },
        alarms: {
            all: alarms,
            onAlarm: createEvent(),
            /** @param {string} name @param {object} info */
            async create(name, info) {
                alarms.set(name, info);
            },
            /** @param {string} name */
            async clear(name) {
                return alarms.delete(name);
            },
        },
        action: {
            badge,
            /** @param {{ text: string }} details */
            async setBadgeText({ text }) {
                badge.text = text;
            },
            /** @param {{ color: string }} details */
            async setBadgeBackgroundColor({ color }) {
                badge.color = color;
            },
            /** @param {{ imageData: unknown }} details */
            async setIcon({ imageData }) {
                badge.icon = imageData;
            },
            /** @param {{ title: string }} details */
            async setTitle({ title }) {
                badge.title = title;
            },
        },
    };
}
