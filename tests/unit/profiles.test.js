import { describe, expect, test } from 'vitest';
import {
    DEFAULT_BYPASS,
    PALETTE,
    endpointConflict,
    loadSettings,
    moveProfile,
    newProfileId,
    nextColor,
    parseBypassList,
    parseSettings,
    saveLastProfileId,
    saveSettings,
    upsertProfile,
    validateProfile,
} from '../../extension/lib/profiles.js';
import { createFakeChrome } from './fake-chrome.js';

const good = {
    id: 'a',
    name: 'work',
    host: '127.0.0.1',
    port: 1080,
    scheme: 'socks5',
    color: 'blue',
};
const good2 = {
    id: 'b',
    name: 'home',
    host: 'jump.example.org',
    port: 1081,
    scheme: 'socks4',
    color: 'green',
};
const HOST_ERROR = 'Use a hostname or IPv4 address';

describe('validateProfile', () => {
    test('accepts a valid profile and trims the name', () => {
        expect(validateProfile({ ...good, name: ' work ' })).toEqual({ profile: good });
    });

    test.each(['localhost', 'jump.example.org', '10.0.0.1', 'a-b.c'])(
        'accepts host %s',
        host => {
            expect(validateProfile({ ...good, host })).toHaveProperty(
                'profile.host',
                host,
            );
        },
    );

    test.each([
        '',
        '::1',
        '[::1]',
        'bad host',
        'a..b',
        '256.1.1.1',
        'http://x',
        '-a.b',
        '01.2.3.4',
    ])('rejects host %j', host => {
        expect(validateProfile({ ...good, host })).toEqual({
            errors: { host: HOST_ERROR },
        });
    });

    test.each([1, 65535])('accepts port %s', port => {
        expect(validateProfile({ ...good, port })).toHaveProperty('profile.port', port);
    });

    test.each([0, 65536, 1.5, '1080', NaN])('rejects port %j', port => {
        expect(validateProfile({ ...good, port })).toHaveProperty('errors.port');
    });

    test('rejects an unknown scheme', () => {
        expect(validateProfile({ ...good, scheme: 'http' })).toHaveProperty(
            'errors.scheme',
        );
    });

    test.each(['', '   ', 'x'.repeat(41)])('rejects name %j', name => {
        expect(validateProfile({ ...good, name })).toHaveProperty('errors.name');
    });

    test('accepts a 40-character name', () => {
        expect(validateProfile({ ...good, name: 'x'.repeat(40) })).toHaveProperty(
            'profile',
        );
    });

    test('reports every invalid field at once', () => {
        const result = validateProfile({
            id: 'a',
            name: '',
            host: '',
            port: 0,
            scheme: 'x',
        });
        expect(Object.keys(result.errors ?? {}).sort()).toEqual([
            'host',
            'name',
            'port',
            'scheme',
        ]);
    });

    test.each([null, 'str', 42, [], { ...good, id: '' }, { ...good, id: 5 }])(
        'rejects non-profile input %j',
        raw => {
            expect(validateProfile(raw)).toHaveProperty('errors');
        },
    );
});

describe('parseSettings', () => {
    test('returns defaults for missing data', () => {
        expect(parseSettings(undefined)).toEqual({
            profiles: [],
            bypassList: [...DEFAULT_BYPASS],
            lastProfileId: null,
        });
    });

    test('keeps valid profiles in order and drops junk and duplicate ids', () => {
        const parsed = parseSettings({
            profiles: [good, { junk: 1 }, { ...good, name: 'dup' }, good2],
            bypassList: 'x',
            lastProfileId: 'gone',
        });
        expect(parsed).toEqual({
            profiles: [good, good2],
            bypassList: [...DEFAULT_BYPASS],
            lastProfileId: null,
        });
    });

    test('keeps a valid bypass list and a surviving lastProfileId', () => {
        const parsed = parseSettings({
            profiles: [good],
            bypassList: ['a', 7, 'b'],
            lastProfileId: 'a',
        });
        expect(parsed).toEqual({
            profiles: [good],
            bypassList: ['a', 'b'],
            lastProfileId: 'a',
        });
    });

    test('treats a non-array profiles value as empty', () => {
        expect(parseSettings({ profiles: 'nope' }).profiles).toEqual([]);
    });
});

test('parseBypassList splits, trims, drops empties and dedupes in order', () => {
    expect(parseBypassList('a, b\n\n a\n<local>')).toEqual(['a', 'b', '<local>']);
});

test('newProfileId returns distinct ids', () => {
    expect(newProfileId()).not.toBe(newProfileId());
});

test('saveSettings and loadSettings round-trip through storage.local', async () => {
    const api = createFakeChrome();
    const settings = {
        profiles: [good],
        bypassList: ['localhost'],
        lastProfileId: 'a',
    };
    await saveSettings(api, settings);
    await saveLastProfileId(api, 'a');
    expect(await loadSettings(api)).toEqual(settings);
});

test('saveSettings does not overwrite the stored lastProfileId', async () => {
    const api = createFakeChrome();
    await saveSettings(api, {
        profiles: [good, good2],
        bypassList: [],
        lastProfileId: null,
    });
    await saveLastProfileId(api, 'b');
    await saveSettings(api, {
        profiles: [good, good2],
        bypassList: ['x'],
        lastProfileId: 'a',
    });
    expect((await loadSettings(api)).lastProfileId).toBe('b');
});

test('loadSettings sanitizes corrupt stored data', async () => {
    const api = createFakeChrome();
    await api.storage.local.set({
        settings: { profiles: [good, { id: 'x' }], lastProfileId: 7 },
    });
    expect(await loadSettings(api)).toEqual({
        profiles: [good],
        bypassList: [...DEFAULT_BYPASS],
        lastProfileId: null,
    });
});

test('validateProfile lowercases and trims the host, as Chrome stores it', () => {
    expect(validateProfile({ ...good, host: ' Jump.Example.ORG ' })).toHaveProperty(
        'profile.host',
        'jump.example.org',
    );
});

test('parseSettings normalizes stored mixed-case hosts', () => {
    expect(
        parseSettings({ profiles: [{ ...good, host: 'LocalHost' }] }).profiles[0]?.host,
    ).toBe('localhost');
});

describe('colors', () => {
    test('the palette has eight named colors and no red', () => {
        expect(PALETTE.map(c => c.id)).toEqual([
            'blue',
            'green',
            'orange',
            'purple',
            'pink',
            'yellow',
            'teal',
            'silver',
        ]);
        for (const c of PALETTE) {
            expect(c.hex).toMatch(/^#[0-9a-f]{6}$/);
            expect(c.name).toMatch(/^[A-Z][a-z]+$/);
        }
    });

    test('validateProfile keeps a palette color', () => {
        expect(validateProfile({ ...good, color: 'teal' })).toHaveProperty(
            'profile.color',
            'teal',
        );
    });

    test.each([undefined, 'red', '#ff0000', 7])(
        'validateProfile replaces color %j with the fallback',
        color => {
            expect(validateProfile({ ...good, color }, 'pink')).toHaveProperty(
                'profile.color',
                'pink',
            );
        },
    );

    test('validateProfile falls back to blue by default', () => {
        expect(validateProfile({ ...good, color: undefined })).toHaveProperty(
            'profile.color',
            'blue',
        );
    });

    test('parseSettings gives colorless stored profiles colors by position', () => {
        const parsed = parseSettings({
            profiles: [
                JSON.parse(JSON.stringify({ ...good, color: undefined })),
                { ...good2, color: undefined },
            ],
        });
        expect(parsed.profiles.map(p => p.color)).toEqual(['blue', 'green']);
    });

    test('nextColor picks the first unused color', () => {
        expect(nextColor([])).toBe('blue');
        expect(nextColor([good, { ...good2, color: 'blue' }])).toBe('green');
        expect(nextColor([{ ...good, color: 'green' }])).toBe('blue');
    });

    test('nextColor cycles when every color is used', () => {
        const all = PALETTE.map((c, i) => ({ ...good, id: String(i), color: c.id }));
        expect(nextColor(all)).toBe('blue');
    });
});

describe('endpointConflict', () => {
    test('finds another profile with the same scheme, host and port', () => {
        expect(endpointConflict([good, good2], { ...good, id: 'new' })).toBe(good);
    });

    test('ignores the profile itself and different endpoints', () => {
        expect(endpointConflict([good, good2], good)).toBeNull();
        expect(endpointConflict([good], { ...good, id: 'new', port: 9 })).toBeNull();
        expect(
            endpointConflict([good], { ...good, id: 'new', scheme: 'socks4' }),
        ).toBeNull();
    });
});

describe('upsertProfile', () => {
    test('replaces a profile in place', () => {
        const edited = { ...good, port: 2000 };
        expect(upsertProfile([good, good2], edited)).toEqual([edited, good2]);
    });

    test('appends a profile that is not there (new, or deleted elsewhere while editing)', () => {
        expect(upsertProfile([good2], good)).toEqual([good2, good]);
    });
});

describe('moveProfile', () => {
    const c = { ...good, id: 'c', name: 'c' };
    test('moves by id', () => {
        expect(moveProfile([good, good2, c], 'b', -1).map(p => p.id)).toEqual([
            'b',
            'a',
            'c',
        ]);
        expect(moveProfile([good, good2, c], 'b', 1).map(p => p.id)).toEqual([
            'a',
            'c',
            'b',
        ]);
    });

    test('leaves the list alone at the edges or for an unknown id', () => {
        const list = [good, good2];
        expect(moveProfile(list, 'a', -1)).toBe(list);
        expect(moveProfile(list, 'b', 1)).toBe(list);
        expect(moveProfile(list, 'zz', 1)).toBe(list);
    });
});
