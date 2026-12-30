/* Strict ES5 Legacy Dashboard Controller for LegacyDash v1.1 */
(function (win) {
  'use strict';

  var LD = win.LegacyDash;

  var WEATHER_LABELS = {
    sunny: 'Sonnig',
    'clear-night': 'Klare Nacht',
    partlycloudy: 'Teilweise bewölkt',
    cloudy: 'Bewölkt',
    rainy: 'Regen',
    pouring: 'Starkregen',
    snowy: 'Schnee',
    fog: 'Nebel',
    windy: 'Windig',
    lightning: 'Gewitter',
    'lightning-rainy': 'Gewitterregen'
  };

  var WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  var MONTHS = ['Jan.', 'Feb.', 'März', 'April', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.'];

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function domainOf(entityId) {
    var idx = entityId.indexOf('.');
    return idx === -1 ? '' : entityId.slice(0, idx);
  }

  function formatState(st) {
    if (!st) return '—';
    var d = domainOf(st.entity_id);
    var s = st.state;
    var a = st.attributes || {};
    if (s === 'unavailable') return 'Nicht verfügbar';
    if (s === 'unknown') return 'Unbekannt';
    if (typeof s === 'string' && s.length > 26 && s.charAt(0) === '{') {
      return 'Konfiguriert';
    }
    if (d === 'light') {
      if (s === 'on') {
        if (typeof a.brightness === 'number') {
          return 'Ein · ' + Math.round((a.brightness / 255) * 100) + '%';
        }
        return 'Ein';
      }
      return 'Aus';
    }
    if (d === 'switch' || d === 'input_boolean' || d === 'fan' || d === 'automation') {
      return s === 'on' ? 'Ein' : 'Aus';
    }
    if (d === 'cover') {
      var pos = typeof a.current_position === 'number' ? ' · ' + a.current_position + '%' : '';
      if (s === 'open') return 'Offen' + pos;
      if (s === 'closed') return 'Geschlossen' + pos;
      if (s === 'opening') return 'Öffnet...';
      if (s === 'closing') return 'Schließt...';
      return s + pos;
    }
    if (d === 'climate') {
      var cur = a.current_temperature !== undefined ? a.current_temperature + '°C' : '--';
      if (s === 'off') return cur + ' · Aus';
      if (s === 'heat') return cur + ' · Heizen';
      if (s === 'cool') return cur + ' · Kühlen';
      return cur;
    }
    if (d === 'lock') {
      return s === 'locked' ? 'Verriegelt' : 'Entriegelt';
    }
    if (d === 'binary_sensor') {
      return s === 'on' ? 'Aktiv' : 'Inaktiv';
    }
    if (d === 'person') {
      if (s === 'home') return 'Zuhause';
      if (s === 'not_home') return 'Abwesend';
      return s;
    }
    if (d === 'weather') {
      var label = WEATHER_LABELS[s] || s;
      var temp = a.temperature !== undefined ? a.temperature + '°C · ' : '';
      return temp + label;
    }
    if (d === 'media_player') {
      var title = a.media_title || '';
      if (s === 'playing') return title ? '\u25B6 ' + title : 'Läuft';
      if (s === 'paused') return title ? '\u275A\u275A ' + title : 'Pausiert';
      if (s === 'off') return 'Aus';
      return s;
    }
    var unit = a.unit_of_measurement ? ' ' + a.unit_of_measurement : '';
    var text = String(s) + unit;
    if (text.length > 34) {
      return text.slice(0, 31) + '...';
    }
    return text;
  }

  function LegacyController(options) {
    this.opts = options || {};
    this.refreshMs = Math.max(2, Number(this.opts.refreshSeconds) || 5) * 1000;
    this.active = false;
    this.pollTimer = null;
    this.clockTimer = null;
    this.cameraTick = 0;

    this.tabs = [];
    this.activeTabId = null;
    this.stateMap = {};
    this.entityIcons = {};
    this.iconPaths = {};
    this.selectedLightId = null;
    this.selectedClimateId = null;

    this.viewEl = LD.byId('legacy-view');
    this.clockEl = LD.byId('legacy-clock');
    this.dateEl = LD.byId('legacy-date');
    this.summaryEl = LD.byId('legacy-summary');
    this.connBadgeEl = LD.byId('legacy-conn-badge');
    this.tabsEl = LD.byId('legacy-tabs');
    this.bannerEl = LD.byId('legacy-banner');
    this.contentEl = LD.byId('legacy-content');
    this.reloadBtnEl = LD.byId('legacy-reload-btn');
    this.themeBtnEl = LD.byId('legacy-theme-btn');

    this._bindModalEvents();
  }

  LegacyController.prototype._mergeIcons = function (iconsObj) {
    if (!iconsObj) return;
    var k;
    for (k in iconsObj) {
      if (Object.prototype.hasOwnProperty.call(iconsObj, k) && typeof iconsObj[k] === 'string') {
        this.iconPaths[k] = iconsObj[k];
      }
    }
  };

  LegacyController.prototype._renderMdiSvg = function (iconName, extraCls) {
    var cls = 'ha-svg' + (extraCls ? ' ' + extraCls : '');
    var pathD = iconName ? this.iconPaths[iconName] : null;
    if (pathD) {
      return '<svg class="' + cls + '" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path fill="currentColor" d="' + LD.escapeHtml(pathD) + '"></path></svg>';
    }
    return '<svg class="' + cls + '" viewBox="0 0 24 24" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="5" fill="currentColor"></circle></svg>';
  };

  LegacyController.prototype._refreshHeaderIcons = function () {
    if (this.reloadBtnEl && this.iconPaths['mdi:refresh']) {
      this.reloadBtnEl.innerHTML = this._renderMdiSvg('mdi:refresh', 'ha-svg-sm');
    }
    if (this.themeBtnEl) {
      var isLight = LD.hasClass(document.body, 'theme-light');
      var tIcon = isLight ? 'mdi:weather-night' : 'mdi:weather-sunny';
      if (this.iconPaths[tIcon]) {
        this.themeBtnEl.innerHTML = this._renderMdiSvg(tIcon, 'ha-svg-sm');
      }
    }
  };

  LegacyController.prototype._updateSummary = function () {
    if (!this.summaryEl) return;
    var onCount = 0;
    var id;
    for (id in this.stateMap) {
      if (!Object.prototype.hasOwnProperty.call(this.stateMap, id)) continue;
      var d = domainOf(id);
      if (d === 'light' || d === 'switch' || d === 'input_boolean') {
        if (this.stateMap[id] && this.stateMap[id].state === 'on') {
          onCount += 1;
        }
      }
    }
    if (onCount > 0) {
      this.summaryEl.innerHTML = onCount + ' aktiv';
      LD.removeClass(this.summaryEl, 'hidden');
    } else {
      LD.addClass(this.summaryEl, 'hidden');
    }
  };

  LegacyController.prototype._updateClock = function () {
    var now = new Date();
    if (this.clockEl) {
      this.clockEl.innerHTML = pad2(now.getHours()) + ':' + pad2(now.getMinutes());
    }
    if (this.dateEl) {
      this.dateEl.innerHTML =
        WEEKDAYS[now.getDay()] + ', ' + now.getDate() + '. ' + MONTHS[now.getMonth()] + ' ' + now.getFullYear();
    }
  };

  LegacyController.prototype._setConnStatus = function (state, text) {
    if (!this.connBadgeEl) return;
    LD.removeClass(this.connBadgeEl, 'conn-ok');
    LD.removeClass(this.connBadgeEl, 'conn-warn');
    LD.removeClass(this.connBadgeEl, 'conn-err');
    if (state === 'ok') LD.addClass(this.connBadgeEl, 'conn-ok');
    else if (state === 'warn') LD.addClass(this.connBadgeEl, 'conn-warn');
    else LD.addClass(this.connBadgeEl, 'conn-err');
    this.connBadgeEl.innerHTML = LD.escapeHtml(text);
  };

  LegacyController.prototype._setBanner = function (msg) {
    if (!this.bannerEl) return;
    if (!msg) {
      this.bannerEl.innerHTML = '';
      LD.addClass(this.bannerEl, 'hidden');
    } else {
      this.bannerEl.innerHTML = LD.escapeHtml(msg);
      LD.removeClass(this.bannerEl, 'hidden');
    }
  };

  LegacyController.prototype.callService = function (domain, service, data, cb) {
    var self = this;
    LD.xhrPost('api/legacy/service', { domain: domain, service: service, data: data || {} }, function (err) {
      if (err) {
        self._setBanner('Aktion fehlgeschlagen: ' + err.message);
      } else {
        self._setBanner('');
        setTimeout(function () {
          if (self.active) self.refreshStates();
        }, 400);
      }
      if (cb) cb(err);
    });
  };

  LegacyController.prototype._adjustClimateTemp = function (entityId, delta) {
    var st = this.stateMap[entityId];
    if (!st || !st.attributes) return;
    var cur = Number(st.attributes.temperature);
    if (isNaN(cur)) cur = 20;
    var next = Math.round((cur + delta) * 2) / 2;
    st.attributes.temperature = next;
    if (this.selectedClimateId === entityId && LD.byId('climate-target-val')) {
      LD.byId('climate-target-val').innerHTML = next + '°';
    }
    this._renderContent();
    this.callService('climate', 'set_temperature', {
      entity_id: entityId,
      temperature: next
    });
  };

  LegacyController.prototype._bindModalEvents = function () {
    var self = this;

    LD.on(LD.byId('light-toggle-btn'), 'click', function () {
      if (!self.selectedLightId) return;
      self.callService('light', 'toggle', { entity_id: self.selectedLightId });
      LD.addClass(LD.byId('modal-light'), 'hidden');
    });

    function adjustBrightness(delta) {
      if (!self.selectedLightId) return;
      var st = self.stateMap[self.selectedLightId];
      var curPct = 0;
      if (st && st.state === 'on') {
        curPct = st.attributes && typeof st.attributes.brightness === 'number'
          ? Math.round((st.attributes.brightness / 255) * 100)
          : 100;
      }
      var next = Math.max(0, Math.min(100, curPct + delta));
      if (next <= 0) {
        self.callService('light', 'turn_off', { entity_id: self.selectedLightId });
      } else {
        self.callService('light', 'turn_on', { entity_id: self.selectedLightId, brightness_pct: next });
      }
      var stateLabel = LD.byId('light-modal-state');
      if (stateLabel) stateLabel.innerHTML = next > 0 ? 'Ein · ' + next + '%' : 'Aus';
    }

    LD.on(LD.byId('light-minus'), 'click', function () { adjustBrightness(-10); });
    LD.on(LD.byId('light-plus'), 'click', function () { adjustBrightness(10); });

    var lightModal = LD.byId('modal-light');
    LD.on(lightModal, 'click', function (e) {
      var target = e.target || e.srcElement;
      if (!target || !target.getAttribute) return;
      var pctAttr = target.getAttribute('data-brightness');
      if (pctAttr === null || !self.selectedLightId) return;
      var pct = Number(pctAttr);
      if (pct <= 0) {
        self.callService('light', 'turn_off', { entity_id: self.selectedLightId });
      } else {
        self.callService('light', 'turn_on', { entity_id: self.selectedLightId, brightness_pct: pct });
      }
      LD.addClass(lightModal, 'hidden');
    });

    LD.on(LD.byId('climate-minus'), 'click', function () {
      if (self.selectedClimateId) self._adjustClimateTemp(self.selectedClimateId, -0.5);
    });
    LD.on(LD.byId('climate-plus'), 'click', function () {
      if (self.selectedClimateId) self._adjustClimateTemp(self.selectedClimateId, 0.5);
    });

    LD.on(LD.byId('climate-modes'), 'click', function (e) {
      var target = e.target || e.srcElement;
      if (!target || !target.getAttribute) return;
      var mode = target.getAttribute('data-hvac-mode');
      if (!mode || !self.selectedClimateId) return;
      self.callService('climate', 'set_hvac_mode', {
        entity_id: self.selectedClimateId,
        hvac_mode: mode
      });
      LD.addClass(LD.byId('modal-climate'), 'hidden');
    });

    /* Delegated click handler for all legacy tiles (walks up from SVG/path children) */
    LD.on(this.contentEl, 'click', function (e) {
      var target = e.target || e.srcElement;
      while (target && target !== self.contentEl) {
        if (target.getAttribute && target.getAttribute('data-action')) {
          self._handleTileAction(target);
          return;
        }
        if (target.getAttribute && target.getAttribute('data-entity-id')) {
          self._handleTileTap(target.getAttribute('data-entity-id'), target);
          return;
        }
        target = target.parentNode;
      }
    });
  };

  LegacyController.prototype._pulse = function (el) {
    if (!el) return;
    LD.addClass(el, 'tile-pulse');
    setTimeout(function () {
      LD.removeClass(el, 'tile-pulse');
    }, 350);
  };

  LegacyController.prototype._openLightModal = function (entityId) {
    var st = this.stateMap[entityId];
    if (!st) return;
    this.selectedLightId = entityId;
    var name = (st.attributes && st.attributes.friendly_name) || entityId;
    LD.byId('light-modal-title').innerHTML = LD.escapeHtml(name);
    LD.byId('light-modal-state').innerHTML = LD.escapeHtml(formatState(st));
    LD.removeClass(LD.byId('modal-light'), 'hidden');
  };

  LegacyController.prototype._openClimateModal = function (entityId) {
    var st = this.stateMap[entityId];
    if (!st) return;
    this.selectedClimateId = entityId;
    var attrs = st.attributes || {};
    var name = attrs.friendly_name || entityId;
    LD.byId('climate-modal-title').innerHTML = LD.escapeHtml(name);
    LD.byId('climate-modal-current').innerHTML =
      'Aktuell: ' + (attrs.current_temperature !== undefined ? attrs.current_temperature + ' °C' : '--');
    LD.byId('climate-target-val').innerHTML =
      (attrs.temperature !== undefined ? attrs.temperature : '--') + '°';

    var modesEl = LD.byId('climate-modes');
    var modes = LD.isArray(attrs.hvac_modes) ? attrs.hvac_modes : ['off', 'heat', 'auto'];
    var html = '';
    LD.forEach(modes, function (m) {
      var cls = st.state === m ? 'btn btn-primary btn-small' : 'btn btn-small';
      html += '<button class="' + cls + '" data-hvac-mode="' + LD.escapeHtml(m) + '" type="button">' +
        LD.escapeHtml(m) + '</button>';
    });
    modesEl.innerHTML = html;
    LD.removeClass(LD.byId('modal-climate'), 'hidden');
  };

  LegacyController.prototype._handleTileAction = function (btn) {
    var action = btn.getAttribute('data-action');
    var entityId = btn.getAttribute('data-target');
    if (!entityId) return;
    if (action === 'light-detail') {
      this._openLightModal(entityId);
    } else if (action === 'climate-minus') {
      this._adjustClimateTemp(entityId, -0.5);
    } else if (action === 'climate-plus') {
      this._adjustClimateTemp(entityId, 0.5);
    } else if (action === 'cover-open') {
      this.callService('cover', 'open_cover', { entity_id: entityId });
    } else if (action === 'cover-stop') {
      this.callService('cover', 'stop_cover', { entity_id: entityId });
    } else if (action === 'cover-close') {
      this.callService('cover', 'close_cover', { entity_id: entityId });
    } else if (action === 'media-prev') {
      this.callService('media_player', 'media_previous_track', { entity_id: entityId });
    } else if (action === 'media-playpause') {
      this.callService('media_player', 'media_play_pause', { entity_id: entityId });
    } else if (action === 'media-next') {
      this.callService('media_player', 'media_next_track', { entity_id: entityId });
    } else if (action === 'media-voldown') {
      this.callService('media_player', 'volume_down', { entity_id: entityId });
    } else if (action === 'media-volup') {
      this.callService('media_player', 'volume_up', { entity_id: entityId });
    }
  };

  LegacyController.prototype._handleTileTap = function (entityId, el) {
    var d = domainOf(entityId);
    if (d === 'light' || d === 'switch' || d === 'input_boolean' || d === 'fan') {
      this._pulse(el);
      this.callService(d, 'toggle', { entity_id: entityId });
    } else if (d === 'scene') {
      this._pulse(el);
      this.callService('scene', 'turn_on', { entity_id: entityId });
    } else if (d === 'script') {
      this._pulse(el);
      this.callService('script', 'turn_on', { entity_id: entityId });
    } else if (d === 'button') {
      this._pulse(el);
      this.callService('button', 'press', { entity_id: entityId });
    } else if (d === 'climate') {
      this._openClimateModal(entityId);
    } else if (d === 'vacuum') {
      this._pulse(el);
      this.callService('vacuum', 'start', { entity_id: entityId });
    }
    /* lock and automation are intentionally read-only status tiles */
  };

  LegacyController.prototype._renderTabs = function () {
    var self = this;
    if (!this.tabsEl) return;
    if (!this.tabs.length) {
      this.tabsEl.innerHTML = '';
      return;
    }
    var html = '';
    LD.forEach(this.tabs, function (tab) {
      var cls = tab.id === self.activeTabId ? 'tab-btn active' : 'tab-btn';
      var iconHtml = tab.icon
        ? '<span class="tab-icon-wrap">' + self._renderMdiSvg(tab.icon, 'ha-svg-xs') + '</span>'
        : '';
      html += '<button class="' + cls + '" data-tab-id="' + LD.escapeHtml(tab.id) + '" type="button">' +
        iconHtml + LD.escapeHtml(tab.title) + '</button>';
    });
    this.tabsEl.innerHTML = html;

    var btns = this.tabsEl.getElementsByTagName('button');
    LD.forEach(btns, function (b) {
      LD.on(b, 'click', function () {
        self.activeTabId = b.getAttribute('data-tab-id');
        LD.storeSet('legacydash_active_tab', self.activeTabId);
        self._renderTabs();
        self._renderContent();
      });
    });
  };

  LegacyController.prototype._renderTileHtml = function (itemObj) {
    var entityId = typeof itemObj === 'string' ? itemObj : (itemObj && itemObj.entity_id);
    if (!entityId) return '';
    var st = this.stateMap[entityId];
    if (!st) return '';

    var d = domainOf(entityId);
    var attrs = st.attributes || {};
    var customName = typeof itemObj === 'object' && itemObj.name ? itemObj.name : null;
    var name = customName || attrs.friendly_name || entityId;
    var iconName =
      this.entityIcons[entityId] ||
      (typeof itemObj === 'object' && itemObj.icon) ||
      null;
    var stateText = formatState(st);

    var cls = 'tile';
    var badgeCls = 'tile-badge';
    var slotCls = 'tile-slot';
    if (d === 'camera' || d === 'media_player' || d === 'weather') {
      slotCls = 'tile-slot tile-slot-wide';
    }
    if (d === 'camera' || d === 'media_player') {
      cls += ' tile-auto-h';
    }

    if (st.state === 'unavailable') {
      cls += ' tile-unavailable';
    } else if (d === 'light') {
      if (st.state === 'on') {
        cls += ' tile-warm';
        badgeCls += ' badge-amber';
      }
    } else if (d === 'switch' || d === 'input_boolean' || d === 'fan' || d === 'automation') {
      if (st.state === 'on') {
        cls += ' tile-on';
        badgeCls += ' badge-cyan';
      }
    } else if (d === 'cover') {
      if (st.state === 'open' || st.state === 'opening') {
        badgeCls += ' badge-cyan';
      }
    } else if (d === 'binary_sensor' && st.state === 'on') {
      cls += ' tile-warm';
      badgeCls += ' badge-amber';
    } else if (d === 'climate') {
      if (st.state === 'heat') {
        cls += ' tile-heat';
        badgeCls += ' badge-heat';
      } else if (st.state === 'cool') {
        cls += ' tile-on';
        badgeCls += ' badge-cyan';
      }
    } else if (d === 'media_player' && st.state === 'playing') {
      cls += ' tile-on';
      badgeCls += ' badge-cyan';
    } else if (d === 'person' && st.state === 'home') {
      cls += ' tile-green';
      badgeCls += ' badge-green';
    } else if (d === 'weather') {
      badgeCls += ' badge-cyan';
    }

    var safeId = LD.escapeHtml(entityId);
    var textCellCls = d === 'light' ? 'tile-text-cell' : 'tile-text-cell tile-text-cell-full';

    var html = '<div class="' + slotCls + '"><div class="' + cls + '" data-entity-id="' + safeId + '">';
    if (d === 'light') {
      html += '<button class="tile-detail-btn" data-action="light-detail" data-target="' + safeId + '" type="button">' +
        this._renderMdiSvg('mdi:dots-horizontal', 'ha-svg-sm') + '</button>';
    }

    html += '<div class="tile-head">';
    html += '<div class="tile-badge-cell"><div class="' + badgeCls + '">' +
      this._renderMdiSvg(iconName, '') + '</div></div>';
    html += '<div class="' + textCellCls + '">';
    html += '<div class="tile-name">' + LD.escapeHtml(name) + '</div>';
    html += '<div class="tile-state">' + LD.escapeHtml(stateText) + '</div>';
    html += '</div></div>';

    if (d === 'light' && st.state === 'on' && typeof attrs.brightness === 'number') {
      var bPct = Math.max(4, Math.min(100, Math.round((attrs.brightness / 255) * 100)));
      html += '<div class="tile-bar-wrap"><div class="tile-bar-fill" style="width:' + bPct + '%;"></div></div>';
    } else if (d === 'weather') {
      var details = [];
      if (attrs.humidity !== undefined) details.push('Luftfeuchte: ' + attrs.humidity + '%');
      if (attrs.wind_speed !== undefined) details.push('Wind: ' + attrs.wind_speed + (attrs.wind_speed_unit || ' km/h'));
      if (details.length) {
        html += '<div class="tile-sub">' + LD.escapeHtml(details.join(' · ')) + '</div>';
      }
    } else if (d === 'cover') {
      if (typeof attrs.current_position === 'number') {
        var cPct = Math.max(0, Math.min(100, Math.round(attrs.current_position)));
        html += '<div class="tile-bar-wrap tile-bar-above-ctrl">' +
          '<div class="tile-bar-fill tile-bar-fill-cyan" style="width:' + cPct + '%;"></div></div>';
      }
      html += '<div class="tile-bottom-ctrl">';
      html += '<button class="tile-ctrl-btn tile-ctrl-btn-3" data-action="cover-open" data-target="' + safeId + '" type="button">' +
        this._renderMdiSvg('mdi:chevron-up', 'ha-svg-sm') + '</button>';
      html += '<button class="tile-ctrl-btn tile-ctrl-btn-3" data-action="cover-stop" data-target="' + safeId + '" type="button">' +
        this._renderMdiSvg('mdi:stop', 'ha-svg-xs') + '</button>';
      html += '<button class="tile-ctrl-btn tile-ctrl-btn-3 tile-ctrl-btn-3-last" data-action="cover-close" data-target="' + safeId + '" type="button">' +
        this._renderMdiSvg('mdi:chevron-down', 'ha-svg-sm') + '</button>';
      html += '</div>';
    } else if (d === 'climate') {
      var tgtText = attrs.temperature !== undefined ? attrs.temperature + '°' : '--';
      html += '<div class="tile-bottom-ctrl">';
      html += '<button class="tile-ctrl-btn tile-ctrl-btn-clim" data-action="climate-minus" data-target="' + safeId + '" type="button">' +
        this._renderMdiSvg('mdi:minus', 'ha-svg-xs') + '</button>';
      html += '<span class="tile-clim-val">' + LD.escapeHtml(tgtText) + '</span>';
      html += '<button class="tile-ctrl-btn tile-ctrl-btn-clim" data-action="climate-plus" data-target="' + safeId + '" type="button">' +
        this._renderMdiSvg('mdi:plus', 'ha-svg-xs') + '</button>';
      html += '</div>';
    } else if (d === 'media_player') {
      html += '<div class="tile-bottom-ctrl tile-bottom-ctrl-inline">';
      html += '<button class="tile-ctrl-btn tile-ctrl-btn-media" data-action="media-prev" data-target="' + safeId + '" type="button">' +
        this._renderMdiSvg('mdi:skip-previous', 'ha-svg-sm') + '</button>';
      html += '<button class="tile-ctrl-btn tile-ctrl-btn-media" data-action="media-playpause" data-target="' + safeId + '" type="button">' +
        this._renderMdiSvg(st.state === 'playing' ? 'mdi:pause' : 'mdi:play', 'ha-svg-sm') + '</button>';
      html += '<button class="tile-ctrl-btn tile-ctrl-btn-media" data-action="media-next" data-target="' + safeId + '" type="button">' +
        this._renderMdiSvg('mdi:skip-next', 'ha-svg-sm') + '</button>';
      html += '<button class="tile-ctrl-btn tile-ctrl-btn-media" data-action="media-voldown" data-target="' + safeId + '" type="button">' +
        this._renderMdiSvg('mdi:volume-minus', 'ha-svg-sm') + '</button>';
      html += '<button class="tile-ctrl-btn tile-ctrl-btn-media tile-ctrl-btn-media-last" data-action="media-volup" data-target="' + safeId + '" type="button">' +
        this._renderMdiSvg('mdi:volume-plus', 'ha-svg-sm') + '</button>';
      html += '</div>';
    } else if (d === 'camera') {
      var camUrl = LD.apiUrl('api/legacy/camera/' + encodeURIComponent(entityId)) + '?t=' + this.cameraTick;
      html += '<div class="camera-box" data-camera-box="1">';
      html += '<img class="camera-img" src="' + LD.escapeHtml(camUrl) + '" alt="' + LD.escapeHtml(name) + '">';
      html += '<div class="camera-fallback hidden">' +
        this._renderMdiSvg('mdi:cctv-off', 'ha-svg-sm') + ' Kamerabild nicht verfügbar</div>';
      html += '</div>';
    }

    html += '</div></div>';
    return html;
  };

  LegacyController.prototype._bindCameraFallbacks = function () {
    if (!this.contentEl) return;
    var imgs = this.contentEl.getElementsByTagName('img');
    LD.forEach(imgs, function (img) {
      LD.on(img, 'error', function () {
        LD.addClass(img, 'hidden');
        var box = img.parentNode;
        if (box) {
          var kids = box.getElementsByTagName('div');
          if (kids && kids[0]) LD.removeClass(kids[0], 'hidden');
        }
      });
    });
  };

  LegacyController.prototype._renderContent = function () {
    var self = this;
    if (!this.contentEl) return;
    if (!this.tabs.length) {
      this.contentEl.innerHTML = '<div class="empty-state">Keine Entitäten gefunden. Bitte Home Assistant Verbindung prüfen.</div>';
      return;
    }

    var activeTab = null;
    LD.forEach(this.tabs, function (t) {
      if (t.id === self.activeTabId) activeTab = t;
    });
    if (!activeTab) {
      activeTab = this.tabs[0];
      this.activeTabId = activeTab.id;
    }

    var html = '';
    LD.forEach(activeTab.groups || [], function (grp) {
      var list = LD.isArray(grp.items) && grp.items.length ? grp.items : (grp.entities || []);
      var tilesHtml = '';
      LD.forEach(list, function (entry) {
        tilesHtml += self._renderTileHtml(entry);
      });
      if (!tilesHtml) return;
      var grpIcon = grp.icon
        ? '<span class="group-title-icon">' + self._renderMdiSvg(grp.icon, 'ha-svg-xs') + '</span>'
        : '';
      html += '<div class="group-section">';
      html += '<div class="group-title">' + grpIcon + LD.escapeHtml(grp.title || '') + '</div>';
      html += '<div class="tile-wrap">' + tilesHtml + '</div>';
      html += '</div>';
    });

    this.contentEl.innerHTML = html || '<div class="empty-state">Diese Ansicht ist leer.</div>';
    this._bindCameraFallbacks();
  };

  LegacyController.prototype.refreshStates = function () {
    var self = this;
    if (!self.active) return;
    LD.xhrGet('api/legacy/state', function (err, data, status) {
      if (!self.active) return;
      if (err) {
        if (status === 401 && data && data.loginRequired && self.opts.onLoginRequired) {
          self.opts.onLoginRequired();
          return;
        }
        self._setConnStatus('err', 'Offline');
        self._setBanner('Verbindung zu Home Assistant unterbrochen: ' + err.message);
        return;
      }
      self._setConnStatus('ok', 'Verbunden');
      self._setBanner('');
      self.stateMap = {};
      if (data && LD.isArray(data.states)) {
        LD.forEach(data.states, function (st) {
          if (st && st.entity_id) self.stateMap[st.entity_id] = st;
        });
      }
      if (data && data.entityIcons) {
        self.entityIcons = data.entityIcons;
      }
      if (data && data.icons) {
        self._mergeIcons(data.icons);
        self._refreshHeaderIcons();
      }
      self._updateSummary();
      self.cameraTick = Math.floor((new Date().getTime()) / 10000);
      self._renderContent();
    });
  };

  LegacyController.prototype.loadDashboards = function (forceRefresh) {
    var self = this;
    self._setConnStatus('warn', 'Lade...');
    var qs = forceRefresh ? 'api/legacy/dashboards?refresh=1' : 'api/legacy/dashboards';
    LD.xhrGet(qs, function (err, data, status) {
      if (!self.active) return;
      if (err) {
        if (status === 401 && data && data.loginRequired && self.opts.onLoginRequired) {
          self.opts.onLoginRequired();
          return;
        }
        self._setConnStatus('err', 'Fehler');
        self._setBanner('Dashboards konnten nicht geladen werden: ' + err.message);
        return;
      }
      self.tabs = (data && LD.isArray(data.tabs)) ? data.tabs : [];
      if (data && data.entityIcons) {
        self.entityIcons = data.entityIcons;
      }
      if (data && data.icons) {
        self._mergeIcons(data.icons);
        self._refreshHeaderIcons();
      }
      var savedTab = LD.storeGet('legacydash_active_tab', '');
      var found = false;
      LD.forEach(self.tabs, function (t) {
        if (t.id === savedTab) found = true;
      });
      self.activeTabId = found ? savedTab : (self.tabs.length ? self.tabs[0].id : null);

      if (self.opts.onDashboardsLoaded && data && LD.isArray(data.dashboards)) {
        self.opts.onDashboardsLoaded(data.dashboards);
      }

      self._renderTabs();
      self.refreshStates();
    }, 15000);
  };

  LegacyController.prototype.updateThemeIcon = function () {
    this._refreshHeaderIcons();
  };

  LegacyController.prototype.start = function () {
    var self = this;
    this.active = true;
    LD.removeClass(this.viewEl, 'hidden');
    this._updateClock();
    if (!this.clockTimer) {
      this.clockTimer = setInterval(function () {
        self._updateClock();
      }, 15000);
    }
    this.loadDashboards(false);
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = setInterval(function () {
      self.refreshStates();
    }, this.refreshMs);
  };

  LegacyController.prototype.stop = function () {
    this.active = false;
    LD.addClass(this.viewEl, 'hidden');
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.clockTimer) {
      clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
  };

  LegacyController.prototype.reload = function () {
    this.loadDashboards(true);
  };

  win.LegacyDash.LegacyController = LegacyController;
})(window);
