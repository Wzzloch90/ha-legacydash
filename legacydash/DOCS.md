# LegacyDash — Wallboard für alte Tablets

LegacyDash bringt moderne Home Assistant Dashboards zurück auf ältere iPads (iOS 9–12 / Safari) und ältere Android-Tablets (Android 4.4–7 / altes Chrome oder WebView), die bei Home Assistant sonst an der Meldung **"This Browser is no longer supported"** hängen bleiben.

## Zwei Modi in einer App

1. **Ultraleichtes Legacy-Dashboard (`legacy`, Standard)** — Eine komplett in **strict ES5** und klassischem CSS gebaute Weboberfläche (ohne ES6, ohne CSS Grid/Variablen, ohne externe CDNs). Sie kommuniziert direkt über die Home Assistant API (im Add-on automatisch über den Supervisor, auch ohne manuelles Token) und benötigt nur ~30 MB RAM.
2. **1:1 Remote-Browser (`remote`, optional / standardmäßig deaktiviert)** — Ein Headless-Chromium auf dem Home Assistant Server rendert deine **echten Dashboards** inklusive aller HACS- und Custom-Cards und streamt JPEG-Frames an das Tablet. Um RAM zu sparen, ist dieser Modus standardmäßig aus und wird erst mit `enable_remote_browser: true` freigeschaltet.

## Konfiguration

- **`ha_url`**: Interne URL deiner Instanz (im HA-Add-on standardmäßig `http://homeassistant:8123`).
- **`ha_token`**: Optionales Langlebiges Zugriffstoken (Home Assistant Profil -> Sicherheit -> Langlebige Zugriffstoken). Im Legacy-Modus als HA-Add-on geht es automatisch über das Supervisor-Token; im Remote-Modus sorgt `ha_token` für Auto-Login im Headless-Browser.
- **`respect_user_visibility`**: Standardmäßig `true`. Jeder eingeloggte Benutzer sieht genau die Dashboards, Views, Sektionen und Karten, die für ihn in der normalen Home-Assistant-Ansicht/App sichtbar sind. In Ingress wird der Benutzer automatisch erkannt; auf Port `8099` erfolgt einmalig ein einfaches ES5-Login mit deinem Home-Assistant-Konto (Sitzung wird verschlüsselt serverseitig gespeichert).
- **`enable_remote_browser`**: Standardmäßig `false` (spart ~300+ MB RAM, `puppeteer-core` wird nicht geladen). Auf `true` setzen, um den 1:1 Remote-Modus zu nutzen.
- **`default_mode`**: `legacy` (Standard) oder `remote` (wirkt nur bei `enable_remote_browser: true`).
- **`default_dashboard`**: Z. B. `/home` oder `/my-dashboard`.
- **`remote_max_sessions` / `remote_idle_timeout_minutes`**: Begrenzt den RAM-Verbrauch (Chromium startet erst bei Bedarf und beendet sich automatisch, wenn keine Remote-Sitzung mehr aktiv ist).
- **`remote_block_admin_paths`**: Blockiert im Remote-Modus standardmäßig Admin-Pfade wie `/config`, `/developer-tools`, `/hassio`, `/profile` und `/onboarding`.
- **`kiosk_pin`**: Optionaler PIN-Schutz für direkten LAN-Zugriff über Port `8099`.

## Auf dem Tablet öffnen

- Standard-URL: `http://homeassistant.local:8099/`
- Direkt ein bestimmtes Dashboard im Remote-Modus:
  `http://homeassistant.local:8099/?mode=remote&path=/my-dashboard`
- Direkt im ultraleichten Legacy-Modus:
  `http://homeassistant.local:8099/?mode=legacy`
- Tipp: Auf dem iPad/Android über **„Zum Home-Bildschirm hinzufügen“** als Vollbild-Kiosk-App ablegen.

## Sicherheitshinweise

- Erstelle für `ha_token` einen eigenen Home-Assistant-Benutzer **ohne Administratorrechte** (mit „Nur lokal anmelden“).
- Setze in gemeinsam genutzten WLANs unbedingt `kiosk_pin`.
- Gib Port `8099` niemals per Port-Forwarding ins Internet frei.

## Hinweise & Fehlerbehebung

- **Anmeldebildschirm im Remote-Modus?** Trage ein gültiges `ha_token` in den Add-on-Optionen ein oder tippe einmalig über das Tastatur-Icon in der Mini-Toolbar deine Zugangsdaten ein (das Chromium-Profil wird dauerhaft unter `/data/chromium-profile` gespeichert).
- **Slider im Remote-Modus bedienen:** Schalte in der Mini-Toolbar kurz von **Scroll** auf **Drag** um, damit horizontales/vertikales Ziehen direkt an den Slider übergeben wird.
- **Home Assistant Ingress vs. Port 8099:** Alte Tablets scheitern oft an modernem HTTPS/TLS oder HA-Login-Sessions. Nutze für Wandtablets am besten den direkten HTTP-Port `8099` im lokalen Netzwerk.
