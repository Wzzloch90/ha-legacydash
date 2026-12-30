'use strict';

const http = require('http');
const https = require('https');
const { URL } = require('url');
const WebSocket = require('ws');
const {
  UI_ICONS,
  pickEntityIcon,
  collectIconPaths,
  isValidMdiName,
  resolveMdiPath,
} = require('./iconResolver');

const ALLOWED_SERVICES_BY_DOMAIN = {
  light: new Set(['toggle', 'turn_on', 'turn_off']),
  switch: new Set(['toggle', 'turn_on', 'turn_off']),
  input_boolean: new Set(['toggle', 'turn_on', 'turn_off']),
  fan: new Set(['toggle', 'turn_on', 'turn_off', 'set_percentage']),
  climate: new Set(['set_temperature', 'set_hvac_mode', 'turn_on', 'turn_off']),
  cover: new Set(['open_cover', 'close_cover', 'stop_cover', 'set_cover_position']),
  scene: new Set(['turn_on']),
  script: new Set(['turn_on']),
  button: new Set(['press']),
  media_player: new Set([
    'media_play_pause',
    'media_play',
    'media_pause',
    'media_next_track',
    'media_previous_track',
    'volume_up',
    'volume_down',
    'volume_set',
    'volume_mute',
    'turn_on',
    'turn_off',
  ]),
  vacuum: new Set(['start', 'pause', 'stop', 'return_to_base']),
  input_select: new Set(['select_option']),
  input_number: new Set(['set_value']),
};

const DOMAIN_LABELS = {
  light: 'Lichter',
  climate: 'Klima',
  switch: 'Schalter',
  input_boolean: 'Helfer-Schalter',
  cover: 'Rollläden & Abdeckungen',
  media_player: 'Medien',
  weather: 'Wetter',
  scene: 'Szenen',
  script: 'Skripte',
  button: 'Tasten',
  fan: 'Ventilatoren',
  lock: 'Schlösser',
  vacuum: 'Staubsauger',
  camera: 'Kameras',
  person: 'Personen',
  sensor: 'Sensoren',
  binary_sensor: 'Binärsensoren',
  automation: 'Automationen',
};

const DOMAIN_ORDER = [
  'weather',
  'light',
  'climate',
  'cover',
  'switch',
  'input_boolean',
  'media_player',
  'scene',
  'script',
  'button',
  'fan',
  'lock',
  'vacuum',
  'camera',
  'person',
  'binary_sensor',
  'sensor',
  'automation',
];

const INTERESTING_DOMAINS = new Set(DOMAIN_ORDER);

const METADATA_TTL_MS = 60 * 1000;

function isViewVisibleForUser(view, user) {
  if (!view || typeof view !== 'object') return false;
  if (view.visible === false) return false;
  if (Array.isArray(view.visible)) {
    if (!user || !user.id) return false;
    for (let i = 0; i < view.visible.length; i += 1) {
      const entry = view.visible[i];
      if (entry === user.id) return true;
      if (entry && typeof entry === 'object' && entry.user === user.id) return true;
    }
    return false;
  }
  return true;
}

function isConditionMet(cond, user, stateMap) {
  if (!cond || typeof cond !== 'object') return true;
  const type = cond.condition;
  if (type === 'user') {
    if (!user || !user.id || !Array.isArray(cond.users)) return false;
    return cond.users.includes(user.id);
  }
  if (type === 'and') {
    if (!Array.isArray(cond.conditions)) return true;
    for (let i = 0; i < cond.conditions.length; i += 1) {
      if (!isConditionMet(cond.conditions[i], user, stateMap)) return false;
    }
    return true;
  }
  if (type === 'or') {
    if (!Array.isArray(cond.conditions) || cond.conditions.length === 0) return true;
    for (let i = 0; i < cond.conditions.length; i += 1) {
      if (isConditionMet(cond.conditions[i], user, stateMap)) return true;
    }
    return false;
  }
  if (type === 'not') {
    if (!Array.isArray(cond.conditions) || cond.conditions.length === 0) return true;
    for (let i = 0; i < cond.conditions.length; i += 1) {
      if (isConditionMet(cond.conditions[i], user, stateMap)) return false;
    }
    return true;
  }
  if (type === 'state') {
    if (!cond.entity || !stateMap) return true;
    const st = stateMap.get(cond.entity);
    if (!st) return false;
    if (cond.state !== undefined) {
      const allowed = Array.isArray(cond.state) ? cond.state : [cond.state];
      return allowed.includes(st.state);
    }
    if (cond.state_not !== undefined) {
      const forbidden = Array.isArray(cond.state_not) ? cond.state_not : [cond.state_not];
      return !forbidden.includes(st.state);
    }
    return true;
  }
  if (type === 'numeric_state') {
    if (!cond.entity || !stateMap) return true;
    const st = stateMap.get(cond.entity);
    if (!st) return false;
    const val = Number(st.state);
    if (!Number.isFinite(val)) return false;
    if (cond.above !== undefined && !(val > Number(cond.above))) return false;
    if (cond.below !== undefined && !(val < Number(cond.below))) return false;
    return true;
  }
  // Unknown frontend-only conditions (e.g. screen media query) default to visible
  return true;
}

function isVisibilityArrayMet(visArr, user, stateMap) {
  if (!Array.isArray(visArr) || visArr.length === 0) return true;
  for (let i = 0; i < visArr.length; i += 1) {
    if (!isConditionMet(visArr[i], user, stateMap)) return false;
  }
  return true;
}

function extractCardItemsFromNode(node, outList, seenMap, filterCtx) {
  if (!node) return;
  const addItem = (entityId, name, icon, cardType) => {
    const cleanId = typeof entityId === 'string' ? entityId.trim() : '';
    if (!/^[a-z0-9_]+\.[a-z0-9_]+$/i.test(cleanId)) return;
    const cleanName = typeof name === 'string' && name.trim() ? name.trim() : null;
    const cleanIcon = isValidMdiName(icon) && resolveMdiPath(icon) ? icon.trim().toLowerCase() : null;
    const cleanType = typeof cardType === 'string' && cardType.trim() ? cardType.trim() : null;
    if (seenMap.has(cleanId)) {
      const existing = seenMap.get(cleanId);
      if (!existing.name && cleanName) existing.name = cleanName;
      if (!existing.icon && cleanIcon) existing.icon = cleanIcon;
      if (!existing.cardType && cleanType) existing.cardType = cleanType;
      return;
    }
    const item = { entity_id: cleanId };
    if (cleanName) item.name = cleanName;
    if (cleanIcon) item.icon = cleanIcon;
    if (cleanType) item.cardType = cleanType;
    seenMap.set(cleanId, item);
    outList.push(item);
  };

  if (typeof node === 'string') {
    addItem(node, null, null, null);
    return;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      extractCardItemsFromNode(node[i], outList, seenMap, filterCtx);
    }
    return;
  }
  if (typeof node !== 'object') return;

  // Enforce Lovelace visibility conditions when filtering for a user
  if (
    filterCtx &&
    filterCtx.respectUserVisibility &&
    Array.isArray(node.visibility) &&
    !isVisibilityArrayMet(node.visibility, filterCtx.user, filterCtx.stateMap)
  ) {
    return;
  }

  const cardType = typeof node.type === 'string' ? node.type : null;
  const cardName = typeof node.name === 'string' ? node.name : null;
  const cardIcon = typeof node.icon === 'string' ? node.icon : null;

  // Skip heading cards as entities (their text is handled as section title)
  if (cardType === 'heading') return;

  const hasContainer =
    Array.isArray(node.entities) ||
    Array.isArray(node.cards) ||
    Array.isArray(node.sections) ||
    Array.isArray(node.elements) ||
    Boolean(node.card);

  if (typeof node.entity === 'string') {
    addItem(node.entity, cardName, cardIcon, cardType);
  }
  if (typeof node.entity_id === 'string') {
    addItem(node.entity_id, cardName, cardIcon, cardType);
  }

  if (hasContainer) {
    if (Array.isArray(node.entities)) {
      extractCardItemsFromNode(node.entities, outList, seenMap, filterCtx);
    }
    if (Array.isArray(node.cards)) {
      extractCardItemsFromNode(node.cards, outList, seenMap, filterCtx);
    }
    if (Array.isArray(node.sections)) {
      extractCardItemsFromNode(node.sections, outList, seenMap, filterCtx);
    }
    if (node.card) {
      extractCardItemsFromNode(node.card, outList, seenMap, filterCtx);
    }
    if (Array.isArray(node.elements)) {
      extractCardItemsFromNode(node.elements, outList, seenMap, filterCtx);
    }
  }
  if (Array.isArray(node.badges)) {
    extractCardItemsFromNode(node.badges, outList, seenMap, filterCtx);
  }
}

function extractSectionHeading(section) {
  if (!section || typeof section !== 'object') return { title: null, icon: null };
  if (typeof section.title === 'string' && section.title.trim()) {
    return {
      title: section.title.trim(),
      icon: isValidMdiName(section.icon) && resolveMdiPath(section.icon) ? section.icon.trim().toLowerCase() : null,
    };
  }
  if (Array.isArray(section.cards) && section.cards.length > 0) {
    const first = section.cards[0];
    if (first && first.type === 'heading' && typeof first.heading === 'string' && first.heading.trim()) {
      return {
        title: first.heading.trim(),
        icon: isValidMdiName(first.icon) && resolveMdiPath(first.icon) ? first.icon.trim().toLowerCase() : null,
      };
    }
  }
  return { title: null, icon: null };
}

function extractEntitiesFromNode(node, outSet) {
  const list = [];
  const seen = new Map();
  extractCardItemsFromNode(node, list, seen);
  for (let i = 0; i < list.length; i += 1) {
    outSet.add(list[i].entity_id);
  }
}

const GENERIC_VIEW_TITLES = new Set(['start', 'default', 'view', 'ansicht']);

function getDomain(entityId) {
  const idx = entityId.indexOf('.');
  return idx === -1 ? '' : entityId.slice(0, idx);
}

function shouldSkipSensor(stateObj) {
  if (!stateObj || !stateObj.entity_id) return true;
  const attrs = stateObj.attributes || {};
  const friendly = String(attrs.friendly_name || '');
  // Skip noisy diagnostic entities by default in auto-grouped view
  if (stateObj.state === 'unavailable' && getDomain(stateObj.entity_id) === 'sensor') return true;
  if (/update_available|last_boot|sun_next_|backup/i.test(stateObj.entity_id)) return true;
  if (friendly.length > 64) return false;
  return false;
}

class HaClient {
  constructor(config) {
    this.config = config;
    this.metadataCache = null;
    this.metadataFetchedAt = 0;
  }

  _headers(extra = {}, tokenOverride = null) {
    const headers = Object.assign({}, extra);
    const token = tokenOverride || this.config.haApiToken;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  _buildApiUrl(apiPath, useDirectHaUrl = false) {
    const baseUrl = useDirectHaUrl
      ? (this.config.haBrowserUrl || this.config.haUrl || this.config.haApiUrl)
      : this.config.haApiUrl;
    const cleanBase = `${String(baseUrl || '').replace(/\/+$/, '')}/`;
    const cleanRel = String(apiPath || '').replace(/^\/+/, '');
    return new URL(cleanRel, cleanBase);
  }

  _request(method, apiPath, body = null, expectBinary = false, timeoutMs = 8000, tokenOverride = null) {
    return new Promise((resolve, reject) => {
      let target;
      try {
        // User OAuth tokens must be sent directly to Home Assistant Core, not the Supervisor proxy.
        target = this._buildApiUrl(apiPath, Boolean(tokenOverride));
      } catch (err) {
        return reject(new Error(`Invalid Home Assistant API URL: ${err.message}`));
      }

      const isHttps = target.protocol === 'https:';
      const transport = isHttps ? https : http;
      const payload = body !== null ? JSON.stringify(body) : null;
      const headers = this._headers(
        payload !== null
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload),
            }
          : {},
        tokenOverride
      );

      const options = {
        method,
        hostname: target.hostname,
        port: target.port || (isHttps ? 443 : 80),
        path: `${target.pathname}${target.search}`,
        headers,
        timeout: timeoutMs,
      };
      if (isHttps && this.config.ignoreTlsErrors) {
        options.rejectUnauthorized = false;
      }

      const req = transport.request(options, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const contentType = res.headers['content-type'] || '';
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const err = new Error(`Home Assistant HTTP ${res.statusCode} on ${apiPath}`);
            err.statusCode = res.statusCode;
            err.body = buf.toString('utf8').slice(0, 300);
            return reject(err);
          }
          if (expectBinary) {
            return resolve({ buffer: buf, contentType: contentType || 'image/jpeg' });
          }
          const text = buf.toString('utf8');
          if (!text) return resolve(null);
          try {
            return resolve(JSON.parse(text));
          } catch {
            return resolve(text);
          }
        });
      });

      req.on('timeout', () => {
        req.destroy(new Error(`Home Assistant request timed out: ${apiPath}`));
      });
      req.on('error', reject);
      if (payload !== null) req.write(payload);
      req.end();
    });
  }

  async getStates(tokenOverride = null) {
    const states = await this._request('GET', '/api/states', null, false, 8000, tokenOverride);
    return Array.isArray(states) ? states : [];
  }

  async callService(domain, service, data = {}, tokenOverride = null) {
    const cleanDomain = String(domain || '').trim().toLowerCase();
    const cleanService = String(service || '').trim().toLowerCase();
    const allowedServices = ALLOWED_SERVICES_BY_DOMAIN[cleanDomain];
    if (!allowedServices) {
      const err = new Error(`Domain "${cleanDomain}" is not allowed`);
      err.statusCode = 400;
      throw err;
    }
    if (!allowedServices.has(cleanService)) {
      const err = new Error(`Service "${cleanDomain}.${cleanService}" is not allowed`);
      err.statusCode = 400;
      throw err;
    }
    return this._request('POST', `/api/services/${cleanDomain}/${cleanService}`, data || {}, false, 8000, tokenOverride);
  }

  async getCameraSnapshot(entityId, tokenOverride = null) {
    if (!/^camera\.[a-z0-9_]+$/i.test(String(entityId || ''))) {
      const err = new Error('Invalid camera entity_id');
      err.statusCode = 400;
      throw err;
    }
    return this._request('GET', `/api/camera_proxy/${encodeURIComponent(entityId)}`, null, true, 10000, tokenOverride);
  }

  _buildWsUrl(apiUrlOverride) {
    const base = new URL(apiUrlOverride || this.config.haApiUrl);
    base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    const trimmed = base.pathname.replace(/\/+$/, '');
    if (base.hostname === 'supervisor' && trimmed === '/core') {
      base.pathname = '/core/websocket';
    } else {
      base.pathname = `${trimmed}/api/websocket`;
    }
    return base.toString();
  }

  async fetchCurrentUser(accessToken, apiUrlOverride) {
    if (!accessToken) return null;
    const wsUrl = this._buildWsUrl(apiUrlOverride);
    const wsOptions = {};
    if (wsUrl.startsWith('wss:') && this.config.ignoreTlsErrors) {
      wsOptions.rejectUnauthorized = false;
    }
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl, wsOptions);
      let settled = false;
      const finish = (err, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { ws.close(); } catch { /* ignore */ }
        if (err) reject(err);
        else resolve(val);
      };
      const timer = setTimeout(() => finish(new Error('HA auth/current_user timed out')), 5000);
      ws.on('error', (err) => finish(err));
      ws.on('close', () => {
        if (!settled) finish(new Error('HA WebSocket closed unexpectedly'));
      });
      ws.on('message', (raw) => {
        let msg;
        try { msg = JSON.parse(raw.toString('utf8')); } catch { return; }
        if (msg.type === 'auth_required') {
          ws.send(JSON.stringify({ type: 'auth', access_token: accessToken }));
        } else if (msg.type === 'auth_invalid') {
          finish(new Error('Invalid Home Assistant token'));
        } else if (msg.type === 'auth_ok') {
          ws.send(JSON.stringify({ id: 1, type: 'auth/current_user' }));
        } else if (msg.id === 1) {
          if (msg.success) finish(null, msg.result || null);
          else finish(new Error((msg.error && msg.error.message) || 'auth/current_user failed'));
        }
      });
    });
  }

  resolveUserById(userId, metadata) {
    if (!userId) return null;
    const cleanId = String(userId);
    const users = (metadata && Array.isArray(metadata.users)) ? metadata.users : [];
    for (let i = 0; i < users.length; i += 1) {
      const u = users[i];
      if (u && String(u.id) === cleanId) {
        const isAdmin = Boolean(
          u.is_admin ||
          u.is_owner ||
          (Array.isArray(u.group_ids) && u.group_ids.includes('system-admin'))
        );
        return {
          id: cleanId,
          name: String(u.name || u.username || cleanId),
          is_admin: isAdmin,
        };
      }
    }
    // Fallback if config/auth/list wasn't permitted or didn't include this user
    return {
      id: cleanId,
      name: cleanId,
      is_admin: false,
    };
  }

  async fetchMetadata(force = false) {
    const now = Date.now();
    if (!force && this.metadataCache && now - this.metadataFetchedAt < METADATA_TTL_MS) {
      return this.metadataCache;
    }

    if (!this.config.haApiToken) {
      return { dashboards: [], lovelaceConfigs: {}, areas: [], entities: [], devices: [], users: [], tokenUser: null };
    }

    const wsUrl = this._buildWsUrl();
    const wsOptions = {};
    if (wsUrl.startsWith('wss:') && this.config.ignoreTlsErrors) {
      wsOptions.rejectUnauthorized = false;
    }

    try {
      const result = await new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl, wsOptions);
        let nextId = 1;
        let settled = false;
        const pending = new Map();

        const finish = (err, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try {
            ws.close();
          } catch {
            // ignore close error
          }
          if (err) reject(err);
          else resolve(value);
        };

        const timer = setTimeout(() => {
          finish(new Error('HA WebSocket metadata fetch timed out'));
        }, 5000);

        const sendCmd = (payload) =>
          new Promise((resCmd, rejCmd) => {
            const id = nextId;
            nextId += 1;
            pending.set(id, { resolve: resCmd, reject: rejCmd });
            ws.send(JSON.stringify(Object.assign({ id }, payload)));
          });

        ws.on('error', (err) => finish(err));
        ws.on('close', () => {
          if (!settled) finish(new Error('HA WebSocket closed unexpectedly'));
        });

        ws.on('message', async (raw) => {
          let msg;
          try {
            msg = JSON.parse(raw.toString('utf8'));
          } catch {
            return;
          }

          if (msg.type === 'auth_required') {
            ws.send(
              JSON.stringify({
                type: 'auth',
                access_token: this.config.haApiToken,
              })
            );
            return;
          }

          if (msg.type === 'auth_invalid') {
            finish(new Error('HA WebSocket auth failed'));
            return;
          }

          if (msg.type === 'auth_ok') {
            try {
              const [dashboards, areas, entities, devices, users, tokenUser] = await Promise.all([
                sendCmd({ type: 'lovelace/dashboards/list' }).catch(() => []),
                sendCmd({ type: 'config/area_registry/list' }).catch(() => []),
                sendCmd({ type: 'config/entity_registry/list' }).catch(() => []),
                sendCmd({ type: 'config/device_registry/list' }).catch(() => []),
                sendCmd({ type: 'config/auth/list' }).catch(() => []),
                sendCmd({ type: 'auth/current_user' }).catch(() => null),
              ]);

              const lovelaceConfigs = {};
              const dashList = Array.isArray(dashboards) ? dashboards : [];

              // Default dashboard config
              try {
                lovelaceConfigs.__default__ = await sendCmd({ type: 'lovelace/config' });
              } catch {
                lovelaceConfigs.__default__ = null;
              }

              // User-created dashboards (limit to 8 for speed)
              for (let i = 0; i < Math.min(dashList.length, 8); i += 1) {
                const d = dashList[i];
                if (!d || !d.url_path) continue;
                try {
                  lovelaceConfigs[d.url_path] = await sendCmd({
                    type: 'lovelace/config',
                    url_path: d.url_path,
                  });
                } catch {
                  lovelaceConfigs[d.url_path] = null;
                }
              }

              finish(null, {
                dashboards: dashList,
                lovelaceConfigs,
                areas: Array.isArray(areas) ? areas : [],
                entities: Array.isArray(entities) ? entities : [],
                devices: Array.isArray(devices) ? devices : [],
                users: Array.isArray(users) ? users : [],
                tokenUser: tokenUser || null,
              });
            } catch (err) {
              finish(err);
            }
            return;
          }

          if (msg.id && pending.has(msg.id)) {
            const p = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.success) p.resolve(msg.result);
            else p.reject(new Error((msg.error && msg.error.message) || 'WS command failed'));
          }
        });
      });

      this.metadataCache = result;
      this.metadataFetchedAt = Date.now();
      return result;
    } catch (err) {
      console.warn(`[haClient] Metadata WS fallback: ${err.message}`);
      return (
        this.metadataCache || {
          dashboards: [],
          lovelaceConfigs: {},
          areas: [],
          entities: [],
          devices: [],
          users: [],
          tokenUser: null,
        }
      );
    }
  }

  buildDashboardList(metadata, configuredDashboards, options = {}) {
    if (Array.isArray(configuredDashboards) && configuredDashboards.length > 0) {
      return configuredDashboards.slice();
    }

    const respect = Boolean(options.respectUserVisibility);
    const user = options.user || null;

    const list = [];
    const seen = new Set();
    const add = (name, path, mode) => {
      if (!path || seen.has(path)) return;
      seen.add(path);
      const item = { name, path };
      if (mode) item.mode = mode;
      list.push(item);
    };

    if (!respect) {
      add('Übersicht', this.config.defaultDashboard || '/home');
      if (this.config.defaultDashboard !== '/home') {
        add('Übersicht', '/home');
      }
    }

    const haDashboards = (metadata && Array.isArray(metadata.dashboards)) ? metadata.dashboards : [];
    for (let i = 0; i < haDashboards.length; i += 1) {
      const d = haDashboards[i];
      if (!d || !d.url_path) continue;
      if (respect && user) {
        if (d.require_admin && !user.is_admin) continue;
        if (d.show_in_sidebar === false) continue;
      }
      const p = `/${String(d.url_path).replace(/^\/+/, '')}`;
      add(d.title || d.url_path, p);
    }

    if (list.length === 0) {
      add('Übersicht', this.config.defaultDashboard || '/home');
    }

    return list;
  }

  resolveIconsForStates(states, metadata, extraIcons) {
    const entityReg = (metadata && Array.isArray(metadata.entities)) ? metadata.entities : [];
    const regMap = new Map();
    for (let i = 0; i < entityReg.length; i += 1) {
      const er = entityReg[i];
      if (er && er.entity_id) regMap.set(er.entity_id, er);
    }

    const entityIcons = {};
    const iconSet = new Set(UI_ICONS);
    if (Array.isArray(extraIcons)) {
      for (let i = 0; i < extraIcons.length; i += 1) {
        if (isValidMdiName(extraIcons[i])) iconSet.add(extraIcons[i].trim().toLowerCase());
      }
    }

    if (Array.isArray(states)) {
      for (let i = 0; i < states.length; i += 1) {
        const st = states[i];
        if (!st || !st.entity_id) continue;
        const icon = pickEntityIcon(st, regMap.get(st.entity_id) || null, null);
        entityIcons[st.entity_id] = icon;
        iconSet.add(icon);
      }
    }

    return {
      entityIcons,
      icons: collectIconPaths(iconSet),
    };
  }

  buildLegacyModel(states, metadata, configuredDashboards, options = {}) {
    const respectUserVisibility =
      options.respectUserVisibility !== undefined
        ? Boolean(options.respectUserVisibility)
        : Boolean(this.config.respectUserVisibility);
    const user = options.user || null;

    const stateMap = new Map();
    for (let i = 0; i < states.length; i += 1) {
      const st = states[i];
      if (st && st.entity_id) stateMap.set(st.entity_id, st);
    }

    const filterCtx = respectUserVisibility && user
      ? { respectUserVisibility: true, user, stateMap }
      : null;

    const areas = (metadata && Array.isArray(metadata.areas)) ? metadata.areas : [];
    const entityReg = (metadata && Array.isArray(metadata.entities)) ? metadata.entities : [];
    const deviceReg = (metadata && Array.isArray(metadata.devices)) ? metadata.devices : [];
    const regMap = new Map();
    for (let i = 0; i < entityReg.length; i += 1) {
      const er = entityReg[i];
      if (er && er.entity_id) regMap.set(er.entity_id, er);
    }

    const iconSet = new Set(UI_ICONS);
    const tabs = [];

    // Collect raw Lovelace views first so we can keep tab titles concise and avoid redundant prefixes
    const rawLovelaceViews = [];
    const viewTitleCounts = new Map();
    const lovelaceConfigs = (metadata && metadata.lovelaceConfigs) || {};

    const collectViews = (cfg, labelPrefix, idPrefix) => {
      if (!cfg || !Array.isArray(cfg.views)) return;
      for (let i = 0; i < cfg.views.length; i += 1) {
        const view = cfg.views[i];
        if (!view || typeof view !== 'object') continue;
        if (filterCtx && !isViewVisibleForUser(view, user)) continue;
        const viewTitle = view.title || (i === 0 ? labelPrefix : `${labelPrefix} ${i + 1}`);
        const key = String(viewTitle || '').trim().toLowerCase();
        viewTitleCounts.set(key, (viewTitleCounts.get(key) || 0) + 1);
        rawLovelaceViews.push({
          view,
          viewTitle,
          labelPrefix,
          id: `${idPrefix}_${i}`,
          isSingleView: cfg.views.length === 1,
        });
      }
    };

    if (lovelaceConfigs.__default__) {
      collectViews(lovelaceConfigs.__default__, 'Übersicht', 'll_default');
    }
    const haDashboards = (metadata && Array.isArray(metadata.dashboards)) ? metadata.dashboards : [];
    for (let i = 0; i < haDashboards.length; i += 1) {
      const d = haDashboards[i];
      if (!d || !d.url_path) continue;
      if (filterCtx) {
        if (d.require_admin && !user.is_admin) continue;
        if (d.show_in_sidebar === false) continue;
      }
      if (lovelaceConfigs[d.url_path]) {
        collectViews(lovelaceConfigs[d.url_path], d.title || d.url_path, `ll_${d.url_path}`);
      }
    }

    const finalizeItems = (rawItems) => {
      const items = [];
      const entities = [];
      for (let i = 0; i < rawItems.length; i += 1) {
        const r = rawItems[i];
        const st = stateMap.get(r.entity_id);
        if (!st) continue;
        const resolvedIcon = pickEntityIcon(st, regMap.get(r.entity_id) || null, r.icon || null);
        iconSet.add(resolvedIcon);
        const item = { entity_id: r.entity_id, icon: resolvedIcon };
        if (r.name) item.name = r.name;
        if (r.cardType) item.cardType = r.cardType;
        items.push(item);
        entities.push(r.entity_id);
      }
      return { items, entities };
    };

    // 1. Lovelace dashboards with preserved sections, custom names, and MDI icons
    for (let i = 0; i < rawLovelaceViews.length; i += 1) {
      const entry = rawLovelaceViews[i];
      const view = entry.view;
      const groups = [];
      const viewTitleLower = String(entry.viewTitle || '').trim().toLowerCase();

      // Badges row if present
      if (Array.isArray(view.badges) && view.badges.length > 0) {
        const badgeList = [];
        extractCardItemsFromNode(view.badges, badgeList, new Map(), filterCtx);
        const finalized = finalizeItems(badgeList);
        if (finalized.items.length > 0) {
          groups.push({
            title: 'Status',
            entities: finalized.entities,
            items: finalized.items,
          });
        }
      }

      // Preserve Lovelace sections as distinct groups
      if (Array.isArray(view.sections) && view.sections.length > 0) {
        for (let s = 0; s < view.sections.length; s += 1) {
          const sec = view.sections[s];
          const secList = [];
          extractCardItemsFromNode(sec, secList, new Map(), filterCtx);
          const finalized = finalizeItems(secList);
          if (finalized.items.length === 0) continue;
          const heading = extractSectionHeading(sec);
          const grp = {
            title: heading.title || (view.sections.length === 1 ? entry.viewTitle : `Bereich ${s + 1}`),
            entities: finalized.entities,
            items: finalized.items,
          };
          if (heading.icon) {
            grp.icon = heading.icon;
            iconSet.add(heading.icon);
          }
          groups.push(grp);
        }
      }

      // Legacy view.cards (masonry / panel views)
      if (Array.isArray(view.cards) && view.cards.length > 0) {
        const cardList = [];
        extractCardItemsFromNode(view.cards, cardList, new Map(), filterCtx);
        const finalized = finalizeItems(cardList);
        if (finalized.items.length > 0) {
          groups.push({
            title: entry.viewTitle,
            entities: finalized.entities,
            items: finalized.items,
          });
        }
      }

      if (groups.length === 0) continue;

      let fullTitle;
      const isDuplicateTitle = (viewTitleCounts.get(viewTitleLower) || 0) > 1;
      if (entry.isSingleView && (GENERIC_VIEW_TITLES.has(viewTitleLower) || !entry.viewTitle)) {
        fullTitle = entry.labelPrefix || entry.viewTitle;
      } else if (entry.isSingleView && entry.labelPrefix) {
        fullTitle = entry.labelPrefix;
      } else if (isDuplicateTitle && entry.labelPrefix && entry.viewTitle !== entry.labelPrefix) {
        fullTitle = `${entry.labelPrefix} · ${entry.viewTitle}`;
      } else {
        fullTitle = entry.viewTitle || entry.labelPrefix;
      }

      const viewIcon =
        isValidMdiName(view.icon) && resolveMdiPath(view.icon)
          ? view.icon.trim().toLowerCase()
          : 'mdi:view-dashboard-outline';
      iconSet.add(viewIcon);

      tabs.push({
        id: entry.id,
        title: fullTitle,
        icon: viewIcon,
        kind: 'lovelace',
        groups,
      });
    }

    // Match normal HA dashboard view: omit extra Räume / Kategorien tabs when respectUserVisibility is active
    // and the user already has at least 1 visible Lovelace tab.
    const includeAutoTabs = !filterCtx || tabs.length === 0;

    // 2. Areas (Räume) tab from HA Area / Entity / Device registries (excluding diagnostic/config)
    if (includeAutoTabs && areas.length > 0 && entityReg.length > 0) {
      const deviceAreaMap = new Map();
      for (let i = 0; i < deviceReg.length; i += 1) {
        const dev = deviceReg[i];
        if (dev && dev.id && dev.area_id) {
          deviceAreaMap.set(dev.id, dev.area_id);
        }
      }

      const areaMetaMap = new Map();
      const areaGroupsMap = new Map();
      for (let i = 0; i < areas.length; i += 1) {
        const a = areas[i];
        if (a && a.area_id) {
          const areaIcon =
            isValidMdiName(a.icon) && resolveMdiPath(a.icon)
              ? a.icon.trim().toLowerCase()
              : 'mdi:home-outline';
          areaMetaMap.set(a.area_id, { name: a.name || a.area_id, icon: areaIcon });
          areaGroupsMap.set(a.area_id, []);
        }
      }

      for (let i = 0; i < entityReg.length; i += 1) {
        const er = entityReg[i];
        if (!er || !er.entity_id || er.disabled_by || er.hidden_by) continue;
        if (er.entity_category === 'diagnostic' || er.entity_category === 'config') continue;
        const st = stateMap.get(er.entity_id);
        if (!st) continue;
        const domain = getDomain(er.entity_id);
        if (!INTERESTING_DOMAINS.has(domain)) continue;
        if (domain === 'sensor' && shouldSkipSensor(st)) continue;

        const areaId = er.area_id || (er.device_id ? deviceAreaMap.get(er.device_id) : null);
        if (areaId && areaGroupsMap.has(areaId)) {
          areaGroupsMap.get(areaId).push(er.entity_id);
        }
      }

      const areaGroups = [];
      areaGroupsMap.forEach((entityIds, areaId) => {
        if (entityIds.length === 0) return;
        entityIds.sort((a, b) => {
          const da = DOMAIN_ORDER.indexOf(getDomain(a));
          const db = DOMAIN_ORDER.indexOf(getDomain(b));
          if (da !== db) return da - db;
          return a.localeCompare(b);
        });
        const meta = areaMetaMap.get(areaId);
        iconSet.add(meta.icon);
        const finalized = finalizeItems(entityIds.map((id) => ({ entity_id: id })));
        areaGroups.push({
          title: meta.name,
          icon: meta.icon,
          entities: finalized.entities,
          items: finalized.items,
        });
      });

      areaGroups.sort((a, b) => a.title.localeCompare(b.title));
      if (areaGroups.length > 0) {
        iconSet.add('mdi:home-group');
        tabs.push({
          id: 'areas',
          title: 'Räume',
          icon: 'mdi:home-group',
          kind: 'areas',
          groups: areaGroups,
        });
      }
    }

    // 3. Categories (Kategorien) tab grouped by domain (excluding diagnostic/config)
    const domainBuckets = new Map();
    if (includeAutoTabs) {
      for (let i = 0; i < states.length; i += 1) {
        const st = states[i];
        if (!st || !st.entity_id) continue;
        const reg = regMap.get(st.entity_id);
        if (reg && (reg.disabled_by || reg.hidden_by)) continue;
        if (reg && (reg.entity_category === 'diagnostic' || reg.entity_category === 'config')) continue;
        const domain = getDomain(st.entity_id);
        if (!INTERESTING_DOMAINS.has(domain)) continue;
        if (domain === 'sensor' && shouldSkipSensor(st)) continue;
        if (!domainBuckets.has(domain)) domainBuckets.set(domain, []);
        domainBuckets.get(domain).push(st.entity_id);
      }
    }

    const domainGroups = [];
    const domainGroupIcons = {
      weather: 'mdi:weather-partly-cloudy',
      light: 'mdi:lightbulb-group-outline',
      climate: 'mdi:thermostat',
      cover: 'mdi:window-shutter',
      switch: 'mdi:toggle-switch-outline',
      input_boolean: 'mdi:check-circle-outline',
      media_player: 'mdi:speaker-multiple',
      scene: 'mdi:palette-outline',
      script: 'mdi:script-text-outline',
      button: 'mdi:gesture-tap-button',
      fan: 'mdi:fan',
      lock: 'mdi:lock-outline',
      vacuum: 'mdi:robot-vacuum',
      camera: 'mdi:cctv',
      person: 'mdi:account-group-outline',
      binary_sensor: 'mdi:radiobox-marked',
      sensor: 'mdi:chart-line',
      automation: 'mdi:robot-outline',
    };

    for (let i = 0; i < DOMAIN_ORDER.length; i += 1) {
      const domain = DOMAIN_ORDER[i];
      const entityIds = domainBuckets.get(domain);
      if (!entityIds || entityIds.length === 0) continue;
      entityIds.sort((a, b) => {
        const fa = String((stateMap.get(a).attributes && stateMap.get(a).attributes.friendly_name) || a);
        const fb = String((stateMap.get(b).attributes && stateMap.get(b).attributes.friendly_name) || b);
        return fa.localeCompare(fb);
      });
      const grpIcon = domainGroupIcons[domain] || 'mdi:bookmark-outline';
      iconSet.add(grpIcon);
      const finalized = finalizeItems(entityIds.slice(0, 60).map((id) => ({ entity_id: id })));
      domainGroups.push({
        title: DOMAIN_LABELS[domain] || domain,
        domain,
        icon: grpIcon,
        entities: finalized.entities,
        items: finalized.items,
      });
    }

    if (domainGroups.length > 0) {
      iconSet.add('mdi:view-grid-outline');
      tabs.push({
        id: 'domains',
        title: 'Kategorien',
        icon: 'mdi:view-grid-outline',
        kind: 'domains',
        groups: domainGroups,
      });
    }

    // Build dynamic entityIcons map for all states
    const resolved = this.resolveIconsForStates(states, metadata, Array.from(iconSet));

    return {
      dashboards: this.buildDashboardList(metadata, configuredDashboards, {
        respectUserVisibility,
        user,
      }),
      tabs,
      entityIcons: resolved.entityIcons,
      icons: resolved.icons,
    };
  }
}

module.exports = {
  ALLOWED_SERVICES_BY_DOMAIN,
  HaClient,
  extractEntitiesFromNode,
  extractCardItemsFromNode,
  isViewVisibleForUser,
  isConditionMet,
  isVisibilityArrayMet,
};
