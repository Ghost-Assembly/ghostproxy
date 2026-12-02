# Working on Ghost Proxy (`ghostproxy`)

A Manifest V3 extension for Chrome/Chromium and Firefox that switches the whole browser between
SOCKS proxies and Direct. One `extension/` folder, one manifest and one zip serve both. README.md
is for humans; the full user and developer docs are the static site in `docs/`, published at
https://ghost-assembly.com/ghostproxy/; this file holds the rules an agent must not break.

## Commands

| Recipe              | Does                                                            |
| ------------------- | --------------------------------------------------------------- |
| `just setup`        | `mise install`, `npm ci`, Playwright Chromium and Firefox       |
| `just fmt`          | Prettier, ESLint fixes, ruff                                    |
| `just lint`         | ESLint (no warnings), Prettier check, ruff                      |
| `just typecheck`    | `tsc` over the extension's JSDoc types                          |
| `just test`         | Vitest unit tests (`tests/unit/`)                               |
| `just test-browser` | Playwright end-to-end suite in Chromium (`tests/e2e/`)          |
| `just security`     | osv-scanner, gitleaks, actionlint, zizmor                       |
| `just build`        | Reproducible `dist/ghostproxy-<version>.zip` and `.sha256`      |
| `just run`          | Chromium with the unpacked extension in a throwaway profile     |
| `just run-firefox`  | Firefox with the extension loaded temporarily (`FIREFOX=` path) |
| `just test-docs`    | Playwright + axe over `docs/` in Chromium and Firefox           |
| `just docs`         | Serve `docs/` at localhost:8000                                 |
| `just icons`        | Regenerate `extension/icons/icon-*.png` from `icon.svg`         |
| `just ci`           | `lint typecheck test security build test-browser test-docs`     |

Run `just ci` before claiming done; CI runs the same recipe.

## Hard constraints

- **Permissions are exactly `proxy`, `storage`, `alarms`.** No host permissions, no content
  scripts, and the extension makes no network request of its own (no probe URLs, no telemetry).
- **Never fall back to Direct without a click.** A proxy failure is reported, not acted on.
- **Generic SOCKS wording.** The extension is for any SOCKS4/SOCKS5 proxy; user-facing text says
  "proxy", never "tunnel" or SSH.
- **The toolbar shows state by color, not text.** `lib/icon.js` fills the icon's tile with the
  active profile's color (slate for Direct); the badge is only for problems (`!` down, `?` set
  elsewhere). Profile colors come from `PALETTE` in `lib/profiles.js`, which has no red.
- **No default keyboard shortcut.** `commands` entries carry no `suggested_key`.
- **All behavior lives in `extension/lib/`.** `background.js`, `popup.js` and `options.js` are
  wiring and rendering only. Library functions take a `chrome`-shaped `api` as their first
  argument so `tests/unit/fake-chrome.js` can drive them; extend that fake rather than mocking
  modules.
- **Chrome's proxy setting is the source of truth** for what is active (`matchActive`); never
  store an "active profile" copy that can drift. Proxy health (`downAt`) lives in
  `chrome.storage.session`.
- **Validate at the boundary.** Everything read from storage or the options form goes through
  `validateProfile` / `parseSettings`.
- **No build step, no runtime dependencies.** The release ZIP is `extension/` as written;
  `scripts/build.py` ships an explicit allowlist and fails on unexpected files.
- **No `innerHTML`** or inline scripts/styles — build DOM with `createElement`/`textContent`
  (MV3 CSP).
- The display name is **Ghost Proxy** (manifest `name`, page titles and headers, toolbar
  tooltips, README prose); identifiers stay `ghostproxy` (repository, npm package, zip, code).
- Keep `version` identical in `package.json` and `extension/manifest.json`; the build and the
  release workflow check it. Keep the one-liner identical in README.md, `package.json` and the
  manifest `description`.
- **Share everything between browsers.** Code calls the `api` object from `lib/api.js`
  (`browser` in Firefox, `chrome` in Chrome), never `chrome.` directly. The only
  browser-specific logic is the proxy setting's shape in `lib/proxy-config.js`
  (`buildProxyValue`/`matchActive`), chosen by `flavorOf` from the setting the browser returns —
  no user-agent sniffing. Firefox needs private-window access to change the proxy
  (`getStatus` reports it as a control reason); Firefox has no `proxy.onProxyError`, so no down
  warning there.
- Extension browser tests run in Chromium only (Playwright cannot load extensions into Firefox,
  and WebKit is unsupported on this base); the docs tests run in Chromium and Firefox. The
  extension in Firefox is covered by unit tests, `web-ext lint`, and a manual `just run-firefox`
  check.

## Docs site

- `docs/` is static HTML and CSS with **no JavaScript**; `tests/docs/docs.spec.js` fails on any
  script, external request, axe violation or sideways scroll at 360 px.
- `docs/style.css`, `docs/assets/fonts/`, `emblem.webp`, `favicon.png`, `apple-touch-icon.png`
  and `og-image.png` are the shared Ghost Assembly docs template, byte-identical with the
  quick\* sites (e.g. `Ghost-Assembly/quicktiler`). Never edit them here; site-only styling goes
  in `docs/project.css`.
- The page's version, minimum browser versions, permission list and tagline are checked against
  `extension/manifest.json`; a release bumps `.version` and the tag example in `docs/index.html`.
  README.md's links into the page by `#fragment` are a contract the tests check.
- CI uploads `docs/` as the Pages artifact on main; the `docs` job deploys it only after `ci`
  passes.

## Gotchas

- Branded Google Chrome ignores `--load-extension`; tests and `just run` use Playwright's bundled
  Chromium with `channel: 'chromium'`.
- Chrome never proxies loopback addresses, so the end-to-end test browses to
  `http://ghostproxy.test/` — a name the test SOCKS server answers itself, which also proves DNS
  went through the proxy. Chromium runs with `--disable-features=HttpsUpgrades` so that http
  navigation stays on port 80.
- Chrome keeps failing requests that were in flight to the previous proxy after a switch; proxy
  errors within 2 s of a switch (`switchedAt` in session storage) are ignored so they do not
  mark the new proxy down. End-to-end tests must retry until the warning appears.
- Two profiles must never share an endpoint (the form rejects it): Chrome's setting records only
  the endpoint. For older data, `matchActive` prefers `lastProfileId`.
- Toolbar and popup refreshes are filtered (`isRelevantChange`), coalesced (`createCoalescer`)
  and skipped when the indicator is unchanged; keep new listeners on the same path.
- `minimum_chrome_version` is 121: the first Chrome that accepts `background.scripts` next to
  `service_worker`. Firefox ignores `service_worker` (a `web-ext lint` warning, expected) and
  needs 140 for `data_collection_permissions`.
- `proxy.settings.set` is called without `scope`: Chrome defaults to `regular`, and Firefox has
  no such option.
- `just test` takes no arguments: a variadic recipe swallowed the next recipe name in
  `just test security`. Run `./node_modules/.bin/vitest run <filter>` directly to filter.

## Cross-repo duties

- The one-liner — "Switch your browser between SOCKS proxies and Direct in one click, without
  touching system proxy settings." — must read identically in README.md, `package.json`, the
  manifest `description`, the docs tagline, this repo's GitHub About, the hub repo's
  (`Ghost-Assembly/ghost-assembly.github.io`) card for Ghost Proxy and the ghost-assembly.com
  profile row. Changing what Ghost Proxy does or how it is pitched means updating all of them.

## Conventions

Conventional Commits, imperative subject, no trailing period. American English. Third-party
GitHub Actions pinned by commit SHA (see the `upkeep` skill in `.agents/skills/`). Nothing
personal in code, tests, fixtures or docs. No plans, specs or decision records in the repository.
