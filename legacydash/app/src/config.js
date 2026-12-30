'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  port: 8099,
  host: '0.0.0.0',
  dataDir: path.join(process.cwd(), 'data'),
  optionsPath: '/data/options.json',
  haUrl: 'http://homeassistant:8123',
  haToken: '',
  supervisorToken: '',
  defaultMode: 'legacy',
  defaultDashboard: '/home',
  respectUserVisibility: true,
  enableRemoteBrowser: false,
  remoteFps: 2,
  remoteQuality: 78,
  remoteScale: 1.0,
  remoteIdleTimeoutMinutes: 15,
  remoteMaxSessions: 3,
  remoteHideSidebar: false,
  remoteBlockAdminPaths: true,
  trustedIngressIps: ['172.30.32.2', '::ffff:172.30.32.2'],
  kioskPin: '',
  legacyRefreshSeconds: 5,
  ignoreTlsErrors: true,
  chromiumPath: '',
  dashboards: [],
};

function parseBool(val, fallback) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const v = val.trim().toLowerCase();
    if (v === 'true' || v === '1' || v === 'yes') return true;
    if (v === 'false' || v === '0' || v === 'no') return false;
  }
  return fallback;
}

function parseNum(val, fallback, min, max, isInt) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(max, Math.max(min, isInt ? Math.round(n) : n));
  return clamped;
}

function normalizeBaseUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return DEFAULTS.haUrl;
  return url.trim().replace(/\/+$/, '');
}

/**
 * Ensures dashboard paths are strictly relative to the HA origin.
 * Rejects absolute URLs, protocol-relative URLs, backslashes, and control chars.
 */
function sanitizeDashboardPath(input, fallback) {
  const safeFallback =
    typeof fallback === 'string' && fallback.startsWith('/') && !fallback.startsWith('//')
      ? fallback
      : '/home';
  if (typeof input !== 'string') return safeFallback;
  const trimmed = input.trim();
  if (!trimmed) return safeFallback;
  // Reject control chars, backslashes, whitespace in URL path, schemes, and protocol-relative URLs
  if (/[\x00-\x1f\x7f\\]/.test(trimmed)) return safeFallback;
  if (trimmed.startsWith('//')) return safeFallback;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return safeFallback;
  if (!trimmed.startsWith('/')) return safeFallback;
  return trimmed;
}

const BLOCKED_ADMIN_PREFIXES = [
  '/config',
  '/developer-tools',
  '/hassio',
  '/profile',
  '/onboarding',
  '/_my_redirect',
];

function isBlockedAdminPath(dashPath) {
  if (typeof dashPath !== 'string') return false;
  const lower = dashPath.trim().toLowerCase();
  for (let i = 0; i < BLOCKED_ADMIN_PREFIXES.length; i += 1) {
    const prefix = BLOCKED_ADMIN_PREFIXES[i];
    if (
      lower === prefix ||
      lower.startsWith(`${prefix}/`) ||
      lower.startsWith(`${prefix}?`) ||
      lower.startsWith(`${prefix}#`)
    ) {
      return true;
    }
  }
  return false;
}

function readJsonOptions(optionsPath) {
  try {
    if (!optionsPath || !fs.existsSync(optionsPath)) return {};
    const raw = fs.readFileSync(optionsPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    console.warn(`[config] Could not read options file ${optionsPath}: ${err.message}`);
    return {};
  }
}

function loadConfig(overrides = {}) {
  const optionsPath = overrides.optionsPath || process.env.OPTIONS_PATH || DEFAULTS.optionsPath;
  const fileOpts = readJsonOptions(optionsPath);

  const env = process.env;
  const pick = (overrideKey, envKey, fileKey, fallback) => {
    if (overrides[overrideKey] !== undefined) return overrides[overrideKey];
    if (envKey && env[envKey] !== undefined && env[envKey] !== '') return env[envKey];
    if (fileKey && fileOpts[fileKey] !== undefined) return fileOpts[fileKey];
    return fallback;
  };

  const haUrl = normalizeBaseUrl(pick('haUrl', 'HA_URL', 'ha_url', DEFAULTS.haUrl));
  const haToken = String(pick('haToken', 'HA_TOKEN', 'ha_token', DEFAULTS.haToken) || '').trim();
  const supervisorToken = String(
    overrides.supervisorToken !== undefined
      ? overrides.supervisorToken
      : env.SUPERVISOR_TOKEN || ''
  ).trim();

  // Prefer Supervisor proxy for API calls when running as an HA Add-on without a manual token
  // (or when supervisorToken is available and haToken is empty).
  let haApiUrl = haUrl;
  let haApiToken = haToken;
  if (supervisorToken && !haToken) {
    haApiUrl = 'http://supervisor/core';
    haApiToken = supervisorToken;
  } else if (overrides.haApiUrl) {
    haApiUrl = normalizeBaseUrl(overrides.haApiUrl);
  }

  const respectUserVisibility = parseBool(
    pick(
      'respectUserVisibility',
      'RESPECT_USER_VISIBILITY',
      'respect_user_visibility',
      DEFAULTS.respectUserVisibility
    ),
    DEFAULTS.respectUserVisibility
  );
  const enableRemoteBrowser = parseBool(
    pick('enableRemoteBrowser', 'ENABLE_REMOTE_BROWSER', 'enable_remote_browser', DEFAULTS.enableRemoteBrowser),
    DEFAULTS.enableRemoteBrowser
  );
  const rawMode = String(pick('defaultMode', 'DEFAULT_MODE', 'default_mode', DEFAULTS.defaultMode)).toLowerCase();
  const requestedMode = rawMode === 'remote' ? 'remote' : 'legacy';
  const defaultMode = enableRemoteBrowser ? requestedMode : 'legacy';
  const defaultDashboard = sanitizeDashboardPath(
    pick('defaultDashboard', 'DEFAULT_DASHBOARD', 'default_dashboard', DEFAULTS.defaultDashboard),
    '/home'
  );

  const rawDashboards = overrides.dashboards !== undefined
    ? overrides.dashboards
    : (Array.isArray(fileOpts.dashboards) ? fileOpts.dashboards : []);

  const dashboards = rawDashboards
    .filter((d) => d && typeof d === 'object' && typeof d.name === 'string' && typeof d.path === 'string')
    .map((d) => {
      const item = {
        name: d.name.trim(),
        path: sanitizeDashboardPath(d.path, ''),
      };
      if (d.mode === 'remote' || d.mode === 'legacy') item.mode = d.mode;
      return item;
    })
    .filter((d) => d.name && d.path && d.path.startsWith('/'));

  return {
    port: parseNum(pick('port', 'PORT', null, DEFAULTS.port), DEFAULTS.port, 1, 65535, true),
    host: String(pick('host', 'HOST', null, DEFAULTS.host)),
    dataDir: path.resolve(String(pick('dataDir', 'DATA_DIR', null, DEFAULTS.dataDir))),
    optionsPath,
    haUrl,
    haBrowserUrl: haUrl,
    haApiUrl,
    haToken,
    haApiToken,
    supervisorToken,
    defaultMode,
    defaultDashboard,
    respectUserVisibility,
    enableRemoteBrowser,
    remoteFps: parseNum(pick('remoteFps', 'REMOTE_FPS', 'remote_fps', DEFAULTS.remoteFps), DEFAULTS.remoteFps, 1, 10, true),
    remoteQuality: parseNum(pick('remoteQuality', 'REMOTE_QUALITY', 'remote_quality', DEFAULTS.remoteQuality), DEFAULTS.remoteQuality, 30, 95, true),
    remoteScale: parseNum(pick('remoteScale', 'REMOTE_SCALE', 'remote_scale', DEFAULTS.remoteScale), DEFAULTS.remoteScale, 0.5, 2.0, false),
    remoteIdleTimeoutMinutes: parseNum(
      pick('remoteIdleTimeoutMinutes', 'REMOTE_IDLE_TIMEOUT_MINUTES', 'remote_idle_timeout_minutes', DEFAULTS.remoteIdleTimeoutMinutes),
      DEFAULTS.remoteIdleTimeoutMinutes,
      0,
      1440,
      true
    ),
    remoteMaxSessions: parseNum(
      pick('remoteMaxSessions', 'REMOTE_MAX_SESSIONS', 'remote_max_sessions', DEFAULTS.remoteMaxSessions),
      DEFAULTS.remoteMaxSessions,
      1,
      6,
      true
    ),
    remoteHideSidebar: parseBool(
      pick('remoteHideSidebar', 'REMOTE_HIDE_SIDEBAR', 'remote_hide_sidebar', DEFAULTS.remoteHideSidebar),
      DEFAULTS.remoteHideSidebar
    ),
    remoteBlockAdminPaths: parseBool(
      pick(
        'remoteBlockAdminPaths',
        'REMOTE_BLOCK_ADMIN_PATHS',
        'remote_block_admin_paths',
        DEFAULTS.remoteBlockAdminPaths
      ),
      DEFAULTS.remoteBlockAdminPaths
    ),
    trustedIngressIps: Array.isArray(overrides.trustedIngressIps)
      ? overrides.trustedIngressIps.map(String)
      : DEFAULTS.trustedIngressIps.slice(),
    kioskPin: String(pick('kioskPin', 'KIOSK_PIN', 'kiosk_pin', DEFAULTS.kioskPin) || ''),
    legacyRefreshSeconds: parseNum(
      pick('legacyRefreshSeconds', 'LEGACY_REFRESH_SECONDS', 'legacy_refresh_seconds', DEFAULTS.legacyRefreshSeconds),
      DEFAULTS.legacyRefreshSeconds,
      2,
      60,
      true
    ),
    ignoreTlsErrors: parseBool(
      pick('ignoreTlsErrors', 'IGNORE_TLS_ERRORS', 'ignore_tls_errors', DEFAULTS.ignoreTlsErrors),
      DEFAULTS.ignoreTlsErrors
    ),
    chromiumPath: String(pick('chromiumPath', 'CHROMIUM_PATH', null, DEFAULTS.chromiumPath) || ''),
    dashboards,
  };
}

module.exports = {
  DEFAULTS,
  BLOCKED_ADMIN_PREFIXES,
  isBlockedAdminPath,
  loadConfig,
  normalizeBaseUrl,
  sanitizeDashboardPath,
};
