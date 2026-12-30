# LegacyDash — Wallboard für alte Tablets

LegacyDash bringt moderne Home Assistant Dashboards zurück auf ältere iPads (iOS 9–12 / Safari) und ältere Android-Tablets (Android 4.4–7 / altes Chrome oder WebView), die bei Home Assistant sonst an der Meldung **"This Browser is no longer supported"** hängen bleiben.

## Zwei Modi in einer App

1. **1:1 Remote-Browser (`remote`)** — Ein schlankes Headless-Chromium auf dem Home Assistant Server rendert deine **echten Dashboards** inklusive aller HACS- und Custom-Cards und streamt ressourcenschonende JPEG-Frames an das Tablet. Touch-Eingaben (Tap, Long-Press, Scroll, Drag für Slider) werden live zurückgeleitet.
2. **Ultraleichtes Legacy-Dashboard (`legacy`)** — Eine komplett in **strict ES5** und klassischem CSS gebaute Weboberfläche (ohne ES6, ohne CSS Grid/Variablen, ohne externe CDNs). Sie kommuniziert direkt über die Home Assistant API und funktioniert selbst auf sehr schwachen Tablets mit kaum RAM.

## Konfiguration

- **`ha_url`**: Interne URL deiner Instanz (im HA-Add-on standardmäßig `http://homeassistant:8123`).
- **`ha_token`**: Optionales Langlebiges Zugriffstoken (Home Assistant Profil -> Sicherheit -> Langlebige Zugriffstoken). Im Remote-Modus sorgt es für sofortiges Auto-Login im Headless-Browser.
- **`default_mode`**: `remote` oder `legacy`.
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
