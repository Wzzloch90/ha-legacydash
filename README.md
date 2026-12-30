# LegacyDash — Home Assistant Add-on für alte Wandtablets

[![HA Add-on](https://img.shields.io/badge/Home%20Assistant-Add--on-41BDF5?logo=homeassistant&logoColor=white)](https://www.home-assistant.io/)
[![Compatibility](https://img.shields.io/badge/Tablets-iOS%209--12%20%7C%20Android%204.4--7-2ecc71)](#)

**LegacyDash** behebt den Fehler *"This Browser is no longer supported. Some parts of Home Assistant may not work"* auf älteren iPads (iOS 9–12 Safari) und Android-Tablets (Android 4.4–7 Chrome / WebView), indem es **zwei Modi in einer App** bereitstellt:

| Modus | Technik | Ideal für | RAM auf HA-Server |
| --- | --- | --- | --- |
| **Legacy-Dashboard (`legacy`, Standard)** | Reines **ES5-JavaScript** & klassisches CSS direkt über HA-API | Ultraschnelle Bedienung, sehr schwache Tablets, minimaler Verbrauch | ~30 MB (kein Chromium!) |
| **1:1 Remote-Browser (`remote`, optional)** | Headless Chromium streamt adaptive JPEG-Frames + Touch-Weiterleitung | Echte Lovelace-Dashboards inkl. **aller HACS-/Custom-Cards** (Opt-in: `enable_remote_browser: true`) | ~250–350 MB (startet lazy, schaltet sich bei Idle ab) |

---

## Installation in Home Assistant OS (empfohlen)

### Variante A: Über GitHub als Custom Repository
1. Lade diesen Ordner (`ha-legacydash`) in ein eigenes öffentliches (oder erreichbares) GitHub-Repository hoch, z. B.:
   ```text
   https://github.com/Wzzloch90/ha-legacydash
   ```
2. Öffne in Home Assistant:
   **Einstellungen → Apps → App-Store → ⋮ (oben rechts) → Repositories**
3. Füge deine GitHub-Repository-URL hinzu und lade den App-Store neu.
4. Suche nach **LegacyDash — Wallboard for Old Tablets** und klicke auf **Installieren**.
   *(Das Docker-Image wird direkt lokal auf deinem HAOS-System für `amd64`/`aarch64` gebaut.)*

### Variante B: Direkt lokal auf HAOS kopieren (ohne GitHub)
Falls du das Add-on direkt testen möchtest (z. B. über das Samba- oder SSH-Add-on):
1. Kopiere den Unterordner `legacydash/` nach `/addons/legacydash/` auf deiner Home Assistant Instanz.
2. Öffne **Einstellungen → Apps → App-Store → ⋮ → Auf Updates prüfen** (oder neu laden).
3. **LegacyDash** erscheint unter *Lokale Apps* und kann sofort installiert werden.

### Variante C: Eigenständiges Docker Compose (z. B. Proxmox LXC / Docker)
```bash
cd ha-legacydash
HA_URL=http://homeassistant.local:8123 HA_TOKEN=DEIN_TOKEN docker compose up -d --build
```

---

## Einrichtung (3 Schritte)

1. **Starte** das Add-on — der ultraleichte **Legacy-Modus** läuft standardmäßig sofort ohne Chromium (und im HA-Add-on automatisch über die Supervisor-API).
2. *(Optional)* Nur wenn du den 1:1 Remote-Modus nutzen willst: Setze `enable_remote_browser: true`, erstelle unter **Profil → Sicherheit → Langlebige Zugriffstoken** ein Token und trage es unter `ha_token` ein.
3. Rufe auf deinem alten Tablet folgende Adresse auf:
   ```text
   http://homeassistant.local:8099/
   ```

### Praktische URL-Shortcuts für deine Wandtablets
- Standard (ultraleichter **Legacy-Modus**): `http://homeassistant.local:8099/`
- Direkt `Mein Dashboard` im 1:1 Remote-Modus *(nur bei `enable_remote_browser: true`)*: `http://homeassistant.local:8099/?mode=remote&path=/my-dashboard`
- Direkt `Übersicht` ohne Seitenleiste *(nur bei `enable_remote_browser: true`)*: `http://homeassistant.local:8099/?mode=remote&path=/home&kiosk=1`

---

## Sicherheitshinweise

- **Eigenen Nicht-Admin-Benutzer nutzen:** Erstelle für `ha_token` in Home Assistant am besten einen eigenen Benutzer *ohne* Administratorrechte und aktiviere **„Nur lokal anmelden“**.
- **Admin-Pfade blockiert (`remote_block_admin_paths: true`):** Im 1:1 Remote-Browser-Modus sind sensible Pfade wie `/config`, `/developer-tools`, `/hassio`, `/profile` und `/onboarding` sowie Navigationen auf fremde Domains standardmäßig gesperrt.
- **Benutzer-Sichtbarkeit (`respect_user_visibility: true`):** Standardmäßig aktiv — jeder eingeloggte Benutzer sieht genau die Dashboards, Views, Sektionen und Karten wie in der normalen Home-Assistant-Ansicht. In Ingress automatisch über den vertrauenswürdigen Supervisor-Header; auf Port `8099` per ES5-Login mit verschlüsselt gespeicherter Server-Sitzung (`AES-256-GCM`).
- **Kiosk-PIN aktivieren:** In gemeinsam genutzten WLANs oder Gäste-Netzen sollte `kiosk_pin` gesetzt sein. Der Ingress-Header wird ausschließlich von der vertrauenswürdigen Supervisor-IP (`172.30.32.2`) akzeptiert.
- **Kein Port-Forwarding:** Port `8099` ist unverschlüsseltes HTTP für das lokale LAN — gib ihn niemals direkt ins Internet frei (für Fernzugriff immer VPN wie WireGuard nutzen).

---

## Kompatibilität & Sicherheit

- **100 % strict ES5** im Frontend — automatisch getestet mit `acorn` (`ecmaVersion: 5`).
- **Keine CSS-Variablen, kein CSS Grid, kein Flexbox `gap`** — kompatibel mit Safari auf iOS 9 und Android 4.4 WebView.
- **Keine externen CDNs** — läuft komplett offline im LAN, ohne Probleme mit abgelaufenen Root-Zertifikaten auf alten Geräten.
- **Dual-Mode Ingress + direkter Port 8099** — funktioniert sowohl in der Home Assistant Seitenleiste (Ingress) als auch direkt per HTTP auf alten Tablets.
- **Optionale Kiosk-PIN** — schützt Port 8099 auf Wunsch mit HMAC-signierter Sitzung.

## Entwicklung & Tests

```bash
cd legacydash/app
npm install
npm test
```

Enthaltene Tests:
- `test/es5.test.js` — Prüft ES5-Syntax, verbotene ES6+-APIs, Legacy-CSS-Regeln und Zero-CDN-Garantie.
- `test/addon-config.test.js` — Validiert alle YAML-Dateien, Optionen/Schema/Übersetzungen und LF-Zeilenenden von `run.sh`.
- `test/server.test.js` — End-to-End-Tests mit Mock-HA-HTTP/WS-Server & Mock-Chromium (Legacy-Steuerung, Remote-Streaming, Deduplizierung, Input, SSRF-Schutz, PIN-Auth, LRU-Eviction, Idle-Cleanup).
