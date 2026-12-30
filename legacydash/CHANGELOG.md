# Changelog

All notable changes to this project are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.2.2] - 2026-12-30

### Fixed
- Routed REST API requests carrying a user OAuth `tokenOverride` (direct port `8099` login sessions) directly to `haBrowserUrl` instead of the Supervisor proxy (`http://supervisor/core`), resolving `HTTP 401 on /api/states` after login in add-on mode.

## [1.2.1] - 2026-12-30

### Fixed
- Disabled HTTP caching (`ETag: false`, `Cache-Control: no-store, no-cache, must-revalidate, private`) on all `/api/*` endpoints and appended cache-busting timestamps to `GET` XHR calls to prevent iOS 9–12 Safari from serving stale `/api/config` responses after login.
- Replaced CSP-incompatible `action="javascript:void(0)"` attributes on `#pin-form`, `#login-form`, and `#keyboard-form` with `method="post" action="#"`.
- Removed `SameSite=Lax` from `Set-Cookie` headers to avoid iOS 12 WebKit cookie persistence issues (CSRF protection remains enforced via Same-Origin `Origin` header validation).
- Added explicit user feedback when authentication succeeds but the session cookie is rejected by the browser.
- Bound click and submit handlers with an in-flight guard and loading label on the login form.
- Handled Home Assistant `step_id: "mfa"` responses explicitly (`HTTP 403`) and accepted both `result` and `code` fields for the authorization code.

### Changed
- Added non-sensitive server log diagnostics (`status`, `type`, `step_id`, `errors`) when Home Assistant login flow steps fail.

## [1.2.0] - 2026-12-30

### Added
- `respect_user_visibility` option (default: `true`) to mirror Home Assistant per-user dashboard visibility.
- Server-side visibility evaluation for dashboards (`require_admin`, `show_in_sidebar`), views (`visible`), and Lovelace `visibility` conditions (`user`, `state`, `numeric_state`, `and`, `or`, `not`).
- Automatic user detection via trusted Supervisor Ingress headers (`X-Remote-User-Id`).
- Strict-ES5 login and logout flow for direct port `8099` access backed by Home Assistant's `/auth/login_flow` API, with `AES-256-GCM` encrypted session persistence (`/data/sessions.enc`), automatic token refresh, and per-IP rate limiting.
- Header user indicator pill and logout control for authenticated direct-port sessions.
- Unit and integration tests covering per-user filtering, Ingress header spoofing rejection, and login/logout lifecycle.

### Changed
- When `respect_user_visibility` is enabled and at least one Lovelace tab is visible to the active user, supplemental auto-generated `Räume` and `Kategorien` tabs are omitted to match the standard Home Assistant UI.

## [1.1.0] - 2026-12-30

### Added
- Server-side Material Design Icon (`mdi:*`) resolution via `@mdi/js`, delivered as inline SVG paths with Home Assistant priority ordering (card override, entity attribute, entity registry, domain/device-class/state fallback).
- Structured Lovelace card extraction preserving `sections`, `heading` titles, custom card `name`/`icon` overrides, and view/area icons.
- Dynamic `entityIcons` and `icons` dictionaries on `/api/legacy/dashboards` and `/api/legacy/state`.
- Header live active-entity summary pill, inline reload button, and theme toggle; graceful camera snapshot fallback UI.
- Inline climate temperature adjustment controls (`-0.5°` / `+0.5°`) and slim brightness/position bars.

### Changed
- Redesigned legacy-safe CSS layout with wrapped view tabs (removing horizontal overflow scrollbars), aligned 4-/3-/2-column responsive tracks, uniform card heights, and HA Tile-style circular icon badges.
- Filtered `entity_category: diagnostic` and `config` entities out of auto-generated `Räume` and `Kategorien` tabs; compacted raw JSON/dict sensor states.
- Hidden redundant floating menu FAB when `enable_remote_browser` is `false`.
- Shortened duplicate-free Lovelace tab labels.

## [1.0.3] - 2026-12-30

### Fixed
- Fixed Supervisor REST API URL resolution in `HaClient._buildApiUrl()` where leading slashes dropped the `/core/` base path (`HTTP 403 on /api/states`).
- Added regression tests for Supervisor proxy and standard Home Assistant API/WebSocket URL builders.

## [1.0.2] - 2026-12-30

### Changed
- Disabled headless Chromium and 1:1 remote browser mode by default (`enable_remote_browser: false`, `default_mode: "legacy"`).
- Lazy-loaded `puppeteer-core` only when a remote browser session is started.
- Updated frontend toolbar to hide remote controls and force `legacy` mode when remote mode is disabled.

### Fixed
- Fixed Supervisor WebSocket URL resolution to `ws://supervisor/core/websocket`.

### Security
- Guarded all `/api/remote/*` endpoints to return `HTTP 403` when `enable_remote_browser` is `false`.

## [1.0.1] - 2026-12-30

### Fixed
- Migrated `Dockerfile` from Debian (`apt-get`) to Alpine (`apk add`) to match Home Assistant Supervisor base images (`ghcr.io/home-assistant/*-base:latest`), including `/usr/bin/chromium` symlink.
- Updated `build.yaml` to reference `ghcr.io/home-assistant/amd64-base:latest` and `ghcr.io/home-assistant/aarch64-base:latest`.
- Updated `puppeteer-core` v26 launch option from `headless: 'new'` to `headless: true`.

## [1.0.0] - 2026-12-30

### Added
- Initial release of LegacyDash as a Home Assistant add-on and Docker Compose service.
- Hybrid architecture combining a strict-ES5 `legacy` dashboard and an opt-in headless Chromium `remote` browser streamer.
- Optional HMAC-signed `kiosk_pin` protection with trusted Supervisor Ingress verification, strict per-domain service allow-list, admin path blocking, CSRF Same-Origin checks, and security headers (`CSP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
- Automated test suite validating ES5 syntax (`acorn`), legacy CSS constraints, zero external CDN usage, YAML manifests/translations, LF line endings, privacy scan, and backend integration tests.
