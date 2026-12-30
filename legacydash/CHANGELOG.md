# Changelog

## 1.0.3
- **Supervisor-REST-API-URL korrigiert:** Behebt `HTTP 403 on /api/states` im Add-on-Betrieb — `new URL('/api/states', 'http://supervisor/core/')` hatte bisher `/core/` verworfen. Alle REST-Aufrufe gehen jetzt korrekt an `http://supervisor/core/api/...`.

## 1.0.2
- **RAM-Schonmodus als Standard:** Chromium und der 1:1 Remote-Browser-Modus sind standardmäßig deaktiviert (`enable_remote_browser: false`, `default_mode: "legacy"`). `puppeteer-core` wird erst bei aktivem Remote-Modus lazy geladen.
- **Supervisor-WebSocket-URL korrigiert:** Im Add-on-Betrieb verbindet sich LegacyDash jetzt korrekt mit `ws://supervisor/core/websocket`, sodass Dashboards und Räume im Legacy-Modus automatisch ohne manuelles Token geladen werden.
- **Sicherheit:** Alle `/api/remote/*`-Endpunkte liefern HTTP `403`, solange `enable_remote_browser` nicht explizit aktiviert ist.

## 1.0.1
- Docker-Build für die Alpine-basierte Home Assistant Supervisor Base-Image (`ghcr.io/home-assistant/base:latest`) korrigiert (`apk add` statt `apt-get`, inkl. Symlink für `/usr/bin/chromium`).
- `puppeteer-core` v26 Option auf `headless: true` aktualisiert.

## 1.0.0
- Erste Version von **LegacyDash** als Home Assistant App/Add-on und Docker-Compose-Anwendung.
- **Hybrid-Modus**:
  - `remote`: 1:1 Original-Dashboards via Headless Chromium (`puppeteer-core`) mit adaptiver Bildrate, MD5-Frame-Deduplizierung, Doppelpuffer-Rendering, Long-Press, Scroll/Drag-Umschaltung, Tastatur-Modal und Kiosk-Seitenleisten-Toggle.
  - `legacy`: Ultraleichtes ES5/CSS-Dashboard direkt über Home Assistant REST- & WebSocket-API mit automatischer Lovelace-, Raum- und Kategorie-Gruppierung sowie Steuerung für Lichter, Klima, Schalter, Rollläden, Medien, Szenen, Wetter, Kameras und Sensoren.
- Streng **ES5-kompatibel** (getestet via `acorn`) für iOS 9–12 Safari und Android 4.4–7 WebView — ohne externe CDN-Abhängigkeiten.
- Optionaler Kiosk-PIN-Schutz (mit automatischer Umgehung für Home Assistant Ingress).
- Lazy-Loading & Auto-Shutdown von Chromium für sparsamen RAM-Verbrauch (optimiert für 4-GB-HAOS-VMs).
