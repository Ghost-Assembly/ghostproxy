import { api } from './lib/api.js';
import { arch, byId, errorText } from './lib/dom.js';
import {
    PALETTE,
    endpointConflict,
    loadSettings,
    moveProfile,
    newProfileId,
    nextColor,
    parseBypassList,
    upsertProfile,
    validateProfile,
} from './lib/profiles.js';
import {
    createCoalescer,
    deletePrompt,
    getStatus,
    isRelevantChange,
    saveAndReapply,
} from './lib/state.js';

/** @typedef {import('./lib/profiles.js').Profile} Profile */
/** @typedef {import('./lib/profiles.js').Settings} Settings */
/** @typedef {import('./lib/profiles.js').ColorId} ColorId */

const GREY = '#6e7781';
const HEX = new Map(PALETTE.map(c => [c.id, c.hex]));

/** @type {HTMLFormElement} */
const form = byId('proxy-form');
const proxies = byId('proxies');
const noProxies = byId('no-proxies');
const formHeading = byId('form-heading');
const cancelEdit = byId('cancel-edit');
const swatches = byId('swatches');
/** @type {HTMLTextAreaElement} */
const bypass = byId('bypass');
const status = byId('status');
/** @type {Record<'name' | 'host' | 'port', HTMLInputElement>} */
const inputs = { name: byId('name'), host: byId('host'), port: byId('port') };
/** @type {HTMLSelectElement} */
const scheme = byId('scheme');
/** Form controls by validation field, for error display. @type {ReadonlyMap<string, HTMLElement>} */
const CONTROLS = new Map(
    /** @type {[string, HTMLElement][]} */ ([
        ...Object.entries(inputs),
        ['scheme', scheme],
    ]),
);

byId('logo').append(arch('#3fb950', 40));

/** One radio per palette color, drawn as the arch in that color. */
const colorInputs = PALETTE.map(c => {
    const label = document.createElement('label');
    label.className = 'swatch';
    label.style.setProperty('--c', c.hex);
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'color';
    input.value = c.id;
    input.className = 'cover';
    const name = document.createElement('span');
    name.className = 'sr-only';
    name.textContent = c.name;
    label.append(input, arch(c.hex, 20), name);
    swatches.append(label);
    input.addEventListener('change', () => (colorTouched = true));
    return input;
});

/** @type {string | null} id of the profile being edited, null when adding */
let editing = null;
/** @type {readonly Profile[]} profiles as last rendered, for the default color */
let shown = [];
/** Whether the user picked a color since the form was last reset. */
let colorTouched = false;
/** Whether the bypass textarea holds edits not yet saved; render then leaves it alone. */
let bypassDirty = false;

/** @param {ColorId} id */
function selectColor(id) {
    for (const input of colorInputs) input.checked = input.value === id;
}

/** @param {string} text @param {string} label @param {() => unknown} onClick */
function button(text, label, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', onClick);
    return b;
}

/** @param {(settings: Settings) => Settings} change @param {string} message */
async function commit(change, message) {
    try {
        await saveAndReapply(api, change(await loadSettings(api)));
        status.textContent = message;
    } catch (error) {
        status.textContent = errorText(error);
    }
    await render();
}

/** @param {Profile} p */
function startEdit(p) {
    editing = p.id;
    inputs.name.value = p.name;
    inputs.host.value = p.host;
    inputs.port.value = String(p.port);
    scheme.value = p.scheme;
    selectColor(p.color);
    colorTouched = true;
    formHeading.textContent = `Edit ${p.name}`;
    cancelEdit.hidden = false;
    showErrors({});
    inputs.name.focus();
}

function resetForm() {
    editing = null;
    form.reset();
    colorTouched = false;
    selectColor(nextColor(shown));
    formHeading.textContent = 'Add proxy';
    cancelEdit.hidden = true;
    showErrors({});
}

/** @param {Partial<Record<string, string>>} errors */
function showErrors(errors) {
    const messages = new Map(Object.entries(errors));
    for (const [field, control] of CONTROLS) {
        const message = messages.get(field) ?? '';
        byId(`${field}-error`).textContent = message;
        control.setAttribute('aria-invalid', String(message !== ''));
    }
}

/**
 * @param {Profile} p
 * @param {number} index
 * @param {number} count
 * @param {boolean} inUse
 */
function row(p, index, count, inUse) {
    const color = HEX.get(p.color) ?? GREY;
    const li = document.createElement('li');
    li.className = inUse ? 'proxy in-use' : 'proxy';
    li.style.setProperty('--c', color);
    const who = document.createElement('div');
    who.className = 'who';
    const name = document.createElement('strong');
    name.textContent = p.name;
    const endpoint = document.createElement('span');
    endpoint.className = 'endpoint';
    endpoint.textContent = `${p.scheme} ${p.host}:${p.port}`;
    who.append(name, endpoint);
    li.append(arch(color, 22), who);
    if (inUse) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'In use';
        li.append(tag);
    }
    const up = button('↑', `Move up ${p.name}`, () =>
        commit(
            s => ({ ...s, profiles: moveProfile(s.profiles, p.id, -1) }),
            'Order saved',
        ),
    );
    const down = button('↓', `Move down ${p.name}`, () =>
        commit(
            s => ({ ...s, profiles: moveProfile(s.profiles, p.id, 1) }),
            'Order saved',
        ),
    );
    up.disabled = index === 0;
    down.disabled = index === count - 1;
    const edit = button('Edit', `Edit ${p.name}`, () => startEdit(p));
    const remove = button('Delete', `Delete ${p.name}`, async () => {
        // Ask Chrome now rather than trusting the render: the popup may have switched since.
        const prompt = deletePrompt(await getStatus(api), p.id);
        if (prompt !== null && !confirm(prompt)) return;
        if (editing === p.id) resetForm();
        void commit(
            s => ({ ...s, profiles: s.profiles.filter(x => x.id !== p.id) }),
            `Deleted ${p.name}`,
        );
    });
    const tools = document.createElement('div');
    tools.className = 'tools';
    tools.append(edit, up, down, remove);
    li.append(tools);
    return li;
}

const render = createCoalescer(async () => {
    const { settings, active } = await getStatus(api);
    const activeId = active.kind === 'profile' ? active.profile.id : null;
    const count = settings.profiles.length;
    shown = settings.profiles;
    proxies.replaceChildren(
        ...settings.profiles.map((p, i) => row(p, i, count, p.id === activeId)),
    );
    noProxies.hidden = count > 0;
    if (editing === null && !colorTouched) selectColor(nextColor(shown));
    if (!bypassDirty) bypass.value = settings.bypassList.join('\n');
});

form.addEventListener('submit', event => {
    event.preventDefault();
    const port = inputs.port.value.trim();
    const result = validateProfile({
        id: editing ?? newProfileId(),
        name: inputs.name.value,
        host: inputs.host.value,
        port: port === '' ? NaN : Number(port),
        scheme: scheme.value,
        color: colorInputs.find(i => i.checked)?.value,
    });
    if ('errors' in result) {
        showErrors(result.errors);
        return;
    }
    const { profile } = result;
    const conflict = endpointConflict(shown, profile);
    if (conflict !== null) {
        showErrors({ host: `${conflict.name} already uses this address` });
        return;
    }
    resetForm();
    void commit(
        s => ({ ...s, profiles: upsertProfile(s.profiles, profile) }),
        `Saved ${profile.name}`,
    );
});

cancelEdit.addEventListener('click', resetForm);

bypass.addEventListener('input', () => (bypassDirty = true));

byId('save-bypass').addEventListener('click', () => {
    const bypassList = parseBypassList(bypass.value);
    bypassDirty = false;
    void commit(s => ({ ...s, bypassList }), 'Bypass list saved');
});

// Follow changes made elsewhere: the popup, the toggle shortcut, another options tab.
api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && isRelevantChange(changes, area)) void render();
});
api.proxy.settings.onChange.addListener(() => void render());

void render();
