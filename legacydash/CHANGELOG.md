# Changelog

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
