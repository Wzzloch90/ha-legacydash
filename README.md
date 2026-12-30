# LegacyDash

[![Home Assistant Add-on](https://img.shields.io/badge/Home%20Assistant-Add--on-41BDF5?logo=homeassistant&logoColor=white)](https://www.home-assistant.io/)
[![Compatibility](https://img.shields.io/badge/Targets-iOS%209--12%20%7C%20Android%204.4--7-2ea44f)](#compatibility)

**LegacyDash** is a hybrid Home Assistant add-on and standalone container service that enables older wall-mounted tablets (iOS 9–12 Safari, Android 4.4–7 Chrome / WebView) to display and control Home Assistant dashboards without hitting the *"This Browser is no longer supported"* error.

## Rendering Modes

| Mode | Architecture | Features | Typical Memory |
| --- | --- | --- | --- |
| **`legacy`** *(default)* | Strict ES5 frontend + legacy-safe CSS consuming HA REST & WebSocket APIs | Server-side `@mdi/js` SVG icons, Lovelace sections/headings, per-user visibility filtering, inline controls for lights/covers/climate/media/cameras | ~30 MB (Chromium disabled) |
| **`remote`** *(opt-in)* | Lazy-loaded headless Chromium (`puppeteer-core`) streaming adaptive JPEG frames | Full 1:1 dashboard rendering including custom/HACS cards, MD5 frame deduplication, touch/long-press/scroll/drag forwarding | ~250–350 MB (idle auto-shutdown) |

The `remote` mode is disabled by default (`enable_remote_browser: false`). When disabled, `puppeteer-core` is never loaded and all `/api/remote/*` endpoints return `HTTP 403`.

## Installation

### Home Assistant OS / Supervised (Custom Repository)

1. Open **Settings → Apps → App Store → ⋮ → Repositories**.
2. Add the repository URL:
   ```text
   https://github.com/Wzzloch90/ha-legacydash
   ```
3. Reload the store, select **LegacyDash — Wallboard for Old Tablets**, and click **Install**.

The image is built locally for `amd64` and `aarch64` on top of the Home Assistant Alpine base image.

### Local Add-on Directory

Copy `legacydash/` into `/addons/legacydash/` on the host, refresh the App Store, and install LegacyDash from the *Local apps* section.

### Docker Compose

```bash
HA_URL=http://homeassistant.local:8123 HA_TOKEN=YOUR_LONG_LIVED_TOKEN docker compose up -d --build
```

## Quick Start

1. Start the add-on. In default `legacy` mode, Home Assistant Supervisor authentication is used automatically for API calls.
2. Open the interface from a legacy tablet over plain HTTP:
   ```text
   http://homeassistant.local:8099/
   ```
3. With `respect_user_visibility: true` (default), Ingress sessions resolve the active user automatically; direct port `8099` clients authenticate once against Home Assistant's login flow (`POST /auth/login_flow`).

### URL Query Parameters

| Parameter | Values | Effect |
| --- | --- | --- |
| `mode` | `legacy`, `remote` | Overrides initial mode (`remote` requires `enable_remote_browser: true`). |
| `path` | Relative path (e.g. `/lovelace/0`) | Sets initial dashboard path in `remote` mode. |
| `kiosk` | `1` | Hides Home Assistant sidebar and header in `remote` mode. |

## Security Architecture

- **Trusted Ingress Verification:** `X-Ingress-Path` and `X-Remote-User-Id` headers are honored exclusively when the source IP matches the Supervisor proxy allow-list (`172.30.32.2` / `::ffff:172.30.32.2`).
- **Encrypted Session Storage:** Direct port `8099` logins exchange authorization codes server-side and persist sessions with `AES-256-GCM` encryption (`/data/sessions.enc`, `0600`) behind an HMAC-signed `HttpOnly; SameSite=Lax` cookie. Tokens are never sent to the browser.
- **Per-User Visibility Enforcement:** When `respect_user_visibility` is enabled, dashboard `require_admin` / `show_in_sidebar`, view `visible` lists, and Lovelace `visibility` conditions (`user`, `state`, `numeric_state`, `and`, `or`, `not`) are evaluated server-side.
- **Service Allow-List:** `POST /api/legacy/service` restricts calls to an explicit per-domain service allow-list; administrative domains (`homeassistant`, `lock`, `automation`) are excluded.
- **Remote Browser Containment:** `remote_block_admin_paths: true` blocks `/config`, `/developer-tools`, `/hassio`, `/profile`, `/onboarding`, and `/_my_redirect`, and redirects any navigation leaving the configured Home Assistant origin.
- **HTTP Hardening:** Responses set `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: SAMEORIGIN`, and a strict `Content-Security-Policy`; state-changing `/api/*` requests enforce Same-Origin checks and rate limits on authentication endpoints.
- **Network Exposure:** Port `8099` serves unencrypted HTTP for local LAN tablets only. Do not expose port `8099` directly to the internet; use a VPN for remote access.

## Compatibility

- **JavaScript:** Strict ES5 syntax (`acorn` verified with `ecmaVersion: 5`); no `fetch`, `Promise`, `Object.assign`, or `.includes()`.
- **CSS:** No CSS custom properties, no CSS Grid, and no flexbox `gap`.
- **Self-Contained:** Zero external CDN dependencies; MDI SVG icon paths are bundled and resolved server-side via `@mdi/js`.
- **Ingress-Safe Routing:** All frontend asset and API paths are resolved relative to the active pathname.

## Development & Testing

```bash
cd legacydash/app
npm install
npm test
```

Test suites:
- `test/es5.test.js` — Strict ES5 parsing, legacy CSS constraints, zero-CDN check, and XSS escaping assertions.
- `test/addon-config.test.js` — YAML manifest/schema/translation validation, LF check for `run.sh`, PNG verification, and repository privacy scan.
- `test/server.test.js` — Integration tests against mock Home Assistant HTTP/WebSocket endpoints covering Ingress trust checks, encrypted login/logout, per-user visibility filtering, MDI icon resolution, service allow-lists, CSRF/security headers, and remote browser controls.
