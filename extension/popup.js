import { api } from './lib/api.js';
import { arch, byId, errorText } from './lib/dom.js';
import { PALETTE } from './lib/profiles.js';
import { createCoalescer, getStatus, isRelevantChange, switchTo } from './lib/state.js';

/** @typedef {import('./lib/state.js').Status} Status */

const GREY = '#6e7781';
const HEX = new Map(PALETTE.map(c => [c.id, c.hex]));

const list = byId('list');
const empty = byId('empty');
const banner = byId('banner');
const control = byId('control');
const status = byId('status');
const current = byId('current');
byId('logo').append(arch('#3fb950', 20));

/**
 * @param {{ value: string, name: string, endpoint: string, tooltip?: string, color: string,
 *   checked: boolean, disabled: boolean }} c
 */
function choice({ value, name, endpoint, tooltip, color, checked, disabled }) {
    const label = document.createElement('label');
    label.className = 'choice';
    label.style.setProperty('--c', color);
    if (tooltip) label.title = tooltip;
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'proxy';
    input.className = 'cover';
    input.value = value;
    input.checked = checked;
    input.disabled = disabled;
    const text = document.createElement('span');
    text.className = 'name';
    text.textContent = name;
    label.append(input, arch(color), text);
    if (endpoint) {
        const detail = document.createElement('span');
        detail.className = 'endpoint';
        detail.textContent = endpoint;
        label.append(detail);
    }
    return label;
}

/** @param {Status['active']} active */
function describe(active) {
    switch (active.kind) {
        case 'profile':
            return active.profile.name;
        case 'direct':
            return 'Direct';
        case 'system':
            return 'System settings';
        default:
            return 'Set elsewhere';
    }
}

/** @param {Status} s */
function render({ settings, active, control: ctl, down }) {
    const disabled = !ctl.canSwitch;
    const activeId = active.kind === 'profile' ? active.profile.id : null;
    list.replaceChildren(
        ...settings.profiles.map(p =>
            choice({
                value: p.id,
                name: p.name,
                endpoint: `${p.host}:${p.port}`,
                tooltip: `${p.scheme} ${p.host}:${p.port}`,
                color: HEX.get(p.color) ?? GREY,
                checked: p.id === activeId,
                disabled,
            }),
        ),
        choice({
            value: '',
            name: 'Direct',
            endpoint: '',
            color: GREY,
            checked: active.kind === 'direct',
            disabled,
        }),
    );
    empty.hidden = settings.profiles.length > 0;
    banner.hidden = !down;
    control.hidden = ctl.reason === null;
    control.textContent = ctl.reason ?? '';
    current.textContent = describe(active);
}

const refresh = createCoalescer(async () => render(await getStatus(api)));

/** @param {string | null} profileId */
async function select(profileId) {
    try {
        await switchTo(api, profileId);
    } catch (error) {
        await refresh();
        status.textContent = errorText(error);
        return;
    }
    // On success Chrome's proxy change event re-renders the popup.
    status.textContent = '';
}

list.addEventListener('change', event => {
    const input = /** @type {HTMLInputElement} */ (event.target);
    void select(input.value === '' ? null : input.value);
});

byId('go-direct').addEventListener('click', () => void select(null));

for (const link of document.querySelectorAll('.open-options')) {
    link.addEventListener('click', event => {
        event.preventDefault();
        void api.runtime.openOptionsPage();
    });
}

// Keep the popup live: the banner appears when the worker records a proxy error, and the
// selection follows the toggle shortcut or another extension taking control.
api.storage.onChanged.addListener((changes, area) => {
    if (isRelevantChange(changes, area)) void refresh();
});
api.proxy.settings.onChange.addListener(() => void refresh());

void refresh();
