# Changelog

## 1.2.0
- **Benutzer-Sichtbarkeit wie in Home Assistant (`respect_user_visibility: true`, Standard):**
  - Jeder eingeloggte Benutzer sieht genau die Dashboards, Views (`visible`), Sektionen und Karten (`visibility`-Bedingungen wie `user`, `state`, `numeric_state`, `and`, `or`, `not`), die auch in der normalen Home-Assistant-Ansicht/App sichtbar sind.
  - Automatische Benutzererkennung über **HA Ingress** (`X-Remote-User-Id` ausschließlich von der vertrauenswürdigen Supervisor-IP).
  - Einmaliges, **streng ES5-kompatibles Home-Assistant-Login** auf direktem Port `8099` mit **AES-256-GCM-verschlüsselter** serverseitiger Sitzungsspeicherung, Token-Auto-Refresh, Rate-Limit und Logout-Button.
  - Im eingeschränkten Modus werden die zusätzlichen Auto-Tabs (`Räume`/`Kategorien`) ausgeblendet, sobald der Benutzer mindestens ein sichtbares Lovelace-Dashboard besitzt (entspricht exakt der normalen HA-Ansicht).

## 1.1.0
- **Visuelles Overhaul (Home Assistant Tile-Design):**
  - Echte **Home Assistant Material Design Icons (`mdi:*`)** werden serverseitig über `@mdi/js` als saubere Inline-SVGs an das Tablet geliefert (inkl. dynamischer Zustands-Icons für Lichter, Rollläden, Klima, Türen/Fenster, Wetter, Medien und Sensoren).
  - Lovelace-**Sektionen**, **Überschriften**, benutzerdefinierte **Karten-Namen** und **View-/Area-Icons** werden übernommen.
  - **Umbruchfähige Tab-Leiste** mit kurzen Tab-Titeln und Icons — kein abgeschnittener Text und keine graue Scrollbar mehr.
  - **Einheitliche Kachelhöhen** und bündiges 4-/3-/2-Spalten-Raster (Wide-Cards belegen exakt 2 Spalten), Helligkeits-/Positionsbalken, Inline-Klima-Steuerung (`−`/`+`) und sauberes Kamera-Fallback bei Fehlern.
  - **Filtert Diagnose-/Konfigurations-Entitäten** (`entity_category: diagnostic/config`) automatisch aus `Räume` und `Kategorien` heraus; lange JSON/Dict-Strings werden kompakt als `Konfiguriert` angezeigt.
  - **Header-Aktionen** (`X aktiv`, Neu laden, Hell/Dunkel) und kein doppeltes Hamburger-Icon mehr in Home Assistant Ingress.
  - Weiterhin **100 % strict ES5** und Legacy-CSS (kompatibel ab iOS 9 / Android 4.4, ohne CDNs).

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
