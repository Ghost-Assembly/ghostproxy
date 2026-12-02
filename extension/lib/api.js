/**
 * The extension API: Firefox's promise-based `browser` namespace where it exists, otherwise
 * Chrome's `chrome`. The two share the calls Ghost Proxy uses.
 */
export const api =
    /** @type {{ browser?: typeof chrome }} */ (globalThis).browser ?? chrome;
