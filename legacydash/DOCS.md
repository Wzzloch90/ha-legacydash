# LegacyDash Documentation

LegacyDash provides a hybrid rendering backend and strict-ES5 web interface for older tablets (iOS 9–12 Safari, Android 4.4–7 Chrome / WebView) that are no longer supported by the standard Home Assistant frontend.

## Rendering Modes

1. **`legacy` (default):** Lightweight ES5 dashboard communicating directly with the Home Assistant REST and WebSocket APIs. Material Design Icons (`mdi:*`) are resolved server-side via `@mdi/js` and served as inline SVGs. Uses ~30 MB RAM with Chromium disabled.
2. **`remote` (opt-in):** Headless Chromium renders native Home Assistant dashboards (including custom/HACS cards) and streams adaptive JPEG frames with touch, long-press, scroll, drag, and keyboard forwarding. Requires `enable_remote_browser: true`.

## Configuration Reference

| Option | Default | Description |
| --- | --- | --- |
| `ha_url` | `http://homeassistant:8123` | Internal base URL of the Home Assistant instance. |
| `ha_token` | `""` | Optional long-lived access token. Required only for automatic login in `remote` mode or standalone Docker deployments; in add-on `legacy` mode, `SUPERVISOR_TOKEN` is used automatically. |
| `default_mode` | `legacy` | Initial rendering mode (`legacy` or `remote`; `remote` applies only when `enable_remote_browser` is `true`). |
| `default_dashboard` | `/home` | Relative dashboard path opened on startup. |
| `respect_user_visibility` | `true` | Filters dashboards, views, sections, and cards according to the authenticated Home Assistant user. Automatic via Ingress; prompts for an ES5 Home Assistant login on port `8099`. |
| `enable_remote_browser` | `false` | Enables headless Chromium and `/api/remote/*` endpoints. Disabled by default to minimize memory consumption. |
| `remote_fps` | `2` | Target idle frame rate (`1`–`10`) in `remote` mode. Temporarily bursts faster after input. |
| `remote_quality` | `78` | JPEG compression quality (`30`–`95`) for streamed frames. |
| `remote_scale` | `1.0` | Device pixel scale factor (`0.5`–`2.0`) for headless Chromium. |
| `remote_idle_timeout_minutes` | `15` | Closes idle remote browser sessions after the given timeout (`0` disables timeout). |
| `remote_max_sessions` | `3` | Maximum concurrent Chromium sessions (`1`–`6`); oldest session is evicted via LRU. |
| `remote_hide_sidebar` | `false` | Hides Home Assistant sidebar and header by default in `remote` mode. |
| `remote_block_admin_paths` | `true` | Blocks navigation to `/config`, `/developer-tools`, `/hassio`, `/profile`, `/onboarding`, and `/_my_redirect` in `remote` mode. |
| `kiosk_pin` | `""` | Optional PIN protecting direct port `8099` access (HMAC-signed cookie; bypassed only for trusted Supervisor Ingress requests). |
| `legacy_refresh_seconds` | `5` | State polling interval (`2`–`60` seconds) in `legacy` mode. |
| `ignore_tls_errors` | `true` | Accepts self-signed certificates for internal connections to Home Assistant. |
| `dashboards` | `[]` | Optional static dashboard list (`name`, `path`, optional `mode`). Auto-discovered when empty. |

## Tablet Access

- Default URL: `http://homeassistant.local:8099/`
- Direct dashboard shortcut (`remote` mode only): `http://homeassistant.local:8099/?mode=remote&path=/lovelace/0`
- Kiosk shortcut (`remote` mode only): `http://homeassistant.local:8099/?mode=remote&path=/home&kiosk=1`

Add the URL to the tablet's home screen to run it in full-screen standalone mode.

## Security Recommendations

- Assign a dedicated **non-administrator**, **local-only** Home Assistant account when configuring `ha_token`.
- Enable `kiosk_pin` on shared or guest Wi-Fi networks.
- Keep `respect_user_visibility` and `remote_block_admin_paths` enabled unless unrestricted access is explicitly required.
- Do not forward port `8099` to the public internet.

## Troubleshooting

- **Login prompt in `remote` mode:** Configure `ha_token` in add-on options or authenticate once via the keyboard modal in the floating toolbar (profile data persists under `/data/chromium-profile`).
- **Sliders in `remote` mode:** Toggle the toolbar gesture button from **Scroll** to **Drag** for horizontal or vertical slider manipulation.
- **Ingress vs. direct port `8099`:** Older iOS/Android browsers often fail modern TLS negotiation or HA authentication scripts. Use plain HTTP on port `8099` on the local LAN for wall-mounted tablets.
