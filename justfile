set shell := ["bash", "-euo", "pipefail", "-c"]

bin := "./node_modules/.bin"

# List project commands
default:
    @just --list

# Install the exact toolchain, dependencies, Chromium and Firefox
setup:
    mise install
    npm ci --ignore-scripts
    {{bin}}/playwright install chromium firefox

# Format all source
fmt:
    {{bin}}/prettier --write .
    {{bin}}/eslint --fix .
    ruff format scripts
    ruff check --fix scripts

# Check formatting and lint rules
lint:
    {{bin}}/eslint --max-warnings=0 .
    {{bin}}/prettier --check .
    {{bin}}/web-ext lint --source-dir extension
    ruff check scripts
    ruff format --check scripts

# Type-check extension code from its JSDoc
typecheck:
    {{bin}}/tsc -p tsconfig.json

# Run unit tests
test:
    {{bin}}/vitest run

# Scan dependencies, Git history and workflows
security:
    osv-scanner scan source --lockfile=package-lock.json
    gitleaks git --redact --no-banner .
    @if compgen -G '.github/workflows/*.yml' >/dev/null; then actionlint && zizmor --offline --persona auditor .github/workflows/; fi

# Build the release ZIP and its SHA-256 into dist/
build:
    python3 scripts/build.py

# Open Chromium with the unpacked extension in a throwaway profile
run:
    node scripts/run.mjs

# Open Firefox with the extension loaded temporarily (FIREFOX=path to choose a binary)
run-firefox:
    {{bin}}/web-ext run --source-dir extension --firefox "${FIREFOX:-firefox}" --start-url about:addons

# Everything CI runs
ci: lint typecheck test security build test-browser test-docs

# Remove generated output
[confirm("Remove generated test and build output?")]
clean:
    rm -rf dist test-results playwright-report coverage

# Run the end-to-end suite in Playwright's Chromium with the unpacked extension
test-browser:
    {{bin}}/playwright test

# Check the documentation site in Chromium and Firefox, including axe audits
test-docs:
    {{bin}}/playwright test --config playwright.docs.config.js

# Serve the documentation site at localhost:8000
docs:
    python3 -m http.server 8000 --bind 127.0.0.1 --directory docs

# Regenerate the PNG icons from extension/icons/icon.svg
icons:
    node scripts/icons.mjs
