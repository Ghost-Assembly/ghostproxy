---
name: upkeep
description: Bump ghostproxy's pinned toolchain, npm dev dependencies, GitHub Action SHAs and Chrome minimum, then verify. Use when asked to update dependencies, refresh pins, or check for drift.
---

# Upkeep

1. **Toolchain** — `mise.toml` pins exact versions. Match them to
   `../quick-template/template/mise.toml` when that repository is present; otherwise
   `mise latest <tool>` and pin the exact result. Then `mise install`.
2. **npm** — every dev dependency is an exact version (no `^`/`~`). For each,
   `npm view <pkg> version time.modified`; reject a package that is deprecated or
   unmaintained. Edit `package.json`, run `npm install --ignore-scripts`, commit the lockfile.
   There are no runtime dependencies; keep it that way.
3. **Actions** — workflows pin actions by full commit SHA with a `# vX.Y.Z` comment.
   Resolve a new tag with `gh api repos/<owner>/<repo>/git/ref/tags/<tag>` (dereference
   annotated tags) and replace both SHA and comment.
4. **Browser minimums** — `minimum_chrome_version` (121: `background.scripts` beside
   `service_worker`) and `browser_specific_settings.gecko.strict_min_version` (140:
   `data_collection_permissions`) stay at the lowest versions that support everything used.
   Raise them only when a new API needs it; `web-ext lint` flags Firefox keys newer than the
   minimum.
5. **Playwright browsers** — after bumping `@playwright/test`, run
   `./node_modules/.bin/playwright install chromium`.
6. Run `just ci`. Commit as `build(deps): ...` or `ci: ...` with the versions in the body.
