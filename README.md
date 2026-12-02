# Ghost Proxy

Switch your browser between SOCKS proxies and Direct in one click, without touching system
proxy settings.

Point Ghost Proxy at any SOCKS4 or SOCKS5 proxy: a local forwarder, a proxy on your network, or
one on a remote host. It sends the whole browser through the proxy you pick, tints the toolbar
icon with that proxy's color, and tells you when the proxy stops answering, so a dead proxy
never looks like a broken internet connection. It never falls back to Direct on its own.

**Documentation:** [ghost-assembly.com/ghostproxy](https://ghost-assembly.com/ghostproxy/) —
[install](https://ghost-assembly.com/ghostproxy/#install),
[toolbar states](https://ghost-assembly.com/ghostproxy/#toolbar),
[troubleshooting](https://ghost-assembly.com/ghostproxy/#troubleshooting).

## Install

Download `ghostproxy-<version>.zip` from the
[latest release](https://github.com/Ghost-Assembly/ghostproxy/releases/latest). The same zip
works in both browsers.

**Chrome or Chromium 121+:** unzip it, open `chrome://extensions`, turn on **Developer mode**,
choose **Load unpacked** and select the folder.

**Firefox 140+:** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**
and select the zip. Firefox removes temporary add-ons when it restarts, until Ghost Proxy is
signed. Then, in `about:addons` → Ghost Proxy, turn on **Run in Private Windows**: Firefox only
lets extensions with private-window access change the proxy, and the proxy then applies to
private windows too. Until you do, the popup says so and switching is disabled.

## Use

Open Ghost Proxy's options (right-click the toolbar icon → **Options** in Chrome, **Manage
Extension** → **Preferences** in Firefox) and add a proxy: a name, its host and port, SOCKS5 or
SOCKS4, and a color. Then pick it from the toolbar popup. Pick **Direct** to stop using it.

- **Toolbar icon** — the whole icon takes the color of the proxy in use; it is slate for
  Direct. A red **!** badge means the browser could not reach the proxy (Chrome only); the popup
  then offers **Switch to Direct**. The warning clears after 30 seconds without errors or when
  you switch. A grey **?** means another program or extension set the browser's proxy.
- **Keyboard shortcut** — "Toggle between the last proxy and Direct" has no default key; set one
  at `chrome://extensions/shortcuts` or in Firefox's `about:addons` → ⚙ → **Manage Extension
  Shortcuts**.
- **Bypass list** — hosts that always connect directly. The default is `localhost`, `127.0.0.1`,
  `::1` and `<local>` (names without a dot). Neither browser sends `localhost` through a proxy;
  in Chrome, add `<-loopback>` to change that.

### DNS

With **SOCKS5**, host names go to the proxy, so DNS lookups happen at the proxy and do not
leak. With **SOCKS4**, names are resolved on this machine. Prefer SOCKS5.

### Limits

- The whole browser uses one proxy at a time; there are no per-site rules.
- SOCKS username/password authentication is not supported.
- Ghost Proxy cannot start or check proxies itself. In Chrome it learns that a proxy is down
  when a connection through it fails. Firefox reports no such event to extensions without
  access to every website, so Firefox shows no down warning.
- Chrome's incognito windows follow the setting only if you allow Ghost Proxy in incognito
  (`chrome://extensions` → Details).
- If another extension or a policy controls the proxy, the popup says so and switching is
  disabled.

## Permissions

`proxy` to change the browser's proxy setting, `storage` to remember your proxies, `alarms` to
clear the proxy-down warning. Ghost Proxy reads no pages and makes no network requests of its
own.

## Development

Requires [mise](https://mise.jdx.dev/) and [just](https://just.systems/).

```sh
just setup         # toolchain, npm dev dependencies, Playwright Chromium and Firefox
just run           # Chromium with the unpacked extension in a throwaway profile
just run-firefox   # Firefox with the extension loaded temporarily (FIREFOX=/path/to/firefox)
just docs          # serve the documentation site at localhost:8000
just ci            # everything CI runs
```

See [AGENTS.md](AGENTS.md) for the full command list and project rules.

## License

[MIT](LICENSE)
