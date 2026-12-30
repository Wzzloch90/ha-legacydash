'use strict';

const mdi = require('@mdi/js');

const UI_ICONS = [
  'mdi:home',
  'mdi:home-group',
  'mdi:view-grid-outline',
  'mdi:chevron-up',
  'mdi:stop',
  'mdi:chevron-down',
  'mdi:skip-previous',
  'mdi:play',
  'mdi:pause',
  'mdi:skip-next',
  'mdi:volume-minus',
  'mdi:volume-plus',
  'mdi:plus',
  'mdi:minus',
  'mdi:dots-horizontal',
  'mdi:refresh',
  'mdi:weather-sunny',
  'mdi:weather-night',
  'mdi:menu',
  'mdi:close',
  'mdi:cctv-off',
  'mdi:thermostat',
  'mdi:lightbulb-outline',
];

const WEATHER_ICON_MAP = {
  sunny: 'mdi:weather-sunny',
  'clear-night': 'mdi:weather-night',
  partlycloudy: 'mdi:weather-partly-cloudy',
  cloudy: 'mdi:weather-cloudy',
  rainy: 'mdi:weather-rainy',
  pouring: 'mdi:weather-pouring',
  snowy: 'mdi:weather-snowy',
  'snowy-rainy': 'mdi:weather-snowy-rainy',
  fog: 'mdi:weather-fog',
  windy: 'mdi:weather-windy',
  'windy-variant': 'mdi:weather-windy-variant',
  hail: 'mdi:weather-hail',
  lightning: 'mdi:weather-lightning',
  'lightning-rainy': 'mdi:weather-lightning-rainy',
  exceptional: 'mdi:alert-circle-outline',
};

const BINARY_SENSOR_ICONS = {
  door: ['mdi:door-open', 'mdi:door-closed'],
  window: ['mdi:window-open-variant', 'mdi:window-closed-variant'],
  opening: ['mdi:door-open', 'mdi:door-closed'],
  garage_door: ['mdi:garage-open', 'mdi:garage'],
  motion: ['mdi:motion-sensor', 'mdi:motion-sensor-off'],
  occupancy: ['mdi:home-account', 'mdi:home-outline'],
  presence: ['mdi:home-account', 'mdi:home-outline'],
  moisture: ['mdi:water-alert', 'mdi:water-off'],
  smoke: ['mdi:smoke-detector-alert', 'mdi:smoke-detector'],
  gas: ['mdi:smoke-detector-alert', 'mdi:smoke-detector'],
  battery: ['mdi:battery-alert', 'mdi:battery'],
  plug: ['mdi:power-plug', 'mdi:power-plug-off'],
  power: ['mdi:power-plug', 'mdi:power-plug-off'],
  connectivity: ['mdi:wifi', 'mdi:wifi-off'],
  problem: ['mdi:alert-circle', 'mdi:check-circle'],
  safety: ['mdi:alert-circle', 'mdi:check-circle'],
  lock: ['mdi:lock-open-variant', 'mdi:lock'],
  light: ['mdi:brightness-7', 'mdi:brightness-5'],
  sound: ['mdi:volume-high', 'mdi:volume-mute'],
  vibration: ['mdi:vibrate', 'mdi:crop-portrait'],
};

const SENSOR_ICONS = {
  temperature: 'mdi:thermometer',
  humidity: 'mdi:water-percent',
  power: 'mdi:flash',
  energy: 'mdi:lightning-bolt',
  battery: 'mdi:battery',
  illuminance: 'mdi:brightness-6',
  pressure: 'mdi:gauge',
  atmospheric_pressure: 'mdi:gauge',
  voltage: 'mdi:sine-wave',
  current: 'mdi:current-ac',
  carbon_dioxide: 'mdi:molecule-co2',
  signal_strength: 'mdi:wifi',
  monetary: 'mdi:currency-eur',
  duration: 'mdi:clock-outline',
  timestamp: 'mdi:clock-outline',
  date: 'mdi:calendar',
  frequency: 'mdi:sine-wave',
  apparent_power: 'mdi:flash',
  reactive_power: 'mdi:flash-outline',
  power_factor: 'mdi:angle-acute',
  pm25: 'mdi:blur',
  pm10: 'mdi:blur',
  volatile_organic_compounds: 'mdi:chemical-weapon',
  gas: 'mdi:meter-gas',
  water: 'mdi:water',
  wind_speed: 'mdi:weather-windy',
};

function getDomain(entityId) {
  if (typeof entityId !== 'string') return '';
  const idx = entityId.indexOf('.');
  return idx === -1 ? '' : entityId.slice(0, idx);
}

function isValidMdiName(iconName) {
  return typeof iconName === 'string' && /^mdi:[a-z0-9-]+$/i.test(iconName.trim());
}

function mdiNameToExport(iconName) {
  if (!isValidMdiName(iconName)) return null;
  const slug = iconName.trim().slice(4).toLowerCase();
  const parts = slug.split('-').filter(Boolean);
  if (!parts.length) return null;
  let out = 'mdi';
  for (let i = 0; i < parts.length; i += 1) {
    out += parts[i].charAt(0).toUpperCase() + parts[i].slice(1);
  }
  return out;
}

function resolveMdiPath(iconName) {
  const exportName = mdiNameToExport(iconName);
  if (!exportName) return null;
  const value = mdi[exportName];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function fallbackIconForEntity(stateObj) {
  const entityId = (stateObj && stateObj.entity_id) || '';
  const domain = getDomain(entityId);
  const state = String((stateObj && stateObj.state) || '').toLowerCase();
  const attrs = (stateObj && stateObj.attributes) || {};
  const dc = String(attrs.device_class || '').toLowerCase();

  switch (domain) {
    case 'light':
      return state === 'on' ? 'mdi:lightbulb' : 'mdi:lightbulb-outline';
    case 'switch':
      if (dc === 'outlet') {
        return state === 'on' ? 'mdi:power-socket-eu' : 'mdi:power-plug-off-outline';
      }
      return state === 'on' ? 'mdi:toggle-switch' : 'mdi:toggle-switch-off-outline';
    case 'input_boolean':
      return state === 'on' ? 'mdi:toggle-switch' : 'mdi:toggle-switch-off-outline';
    case 'cover': {
      const isClosed = state === 'closed';
      if (dc === 'blind' || dc === 'shade') {
        return isClosed ? 'mdi:blinds' : 'mdi:blinds-open';
      }
      if (dc === 'curtain') {
        return isClosed ? 'mdi:curtains-closed' : 'mdi:curtains';
      }
      if (dc === 'garage') {
        return isClosed ? 'mdi:garage' : 'mdi:garage-open';
      }
      if (dc === 'door') {
        return isClosed ? 'mdi:door-closed' : 'mdi:door-open';
      }
      return isClosed ? 'mdi:window-shutter' : 'mdi:window-shutter-open';
    }
    case 'climate':
      if (state === 'heat') return 'mdi:fire';
      if (state === 'cool') return 'mdi:snowflake';
      if (state === 'heat_cool' || state === 'auto') return 'mdi:thermostat-auto';
      if (state === 'dry') return 'mdi:water-percent';
      if (state === 'fan_only') return 'mdi:fan';
      return 'mdi:thermostat';
    case 'weather':
      return WEATHER_ICON_MAP[state] || 'mdi:weather-cloudy';
    case 'media_player':
      if (dc === 'tv') return state === 'off' ? 'mdi:television-off' : 'mdi:television';
      if (state === 'playing') return resolveMdiPath('mdi:speaker-play') ? 'mdi:speaker-play' : 'mdi:cast-connected';
      if (state === 'paused') return 'mdi:pause-circle-outline';
      return 'mdi:speaker';
    case 'binary_sensor': {
      const pair = BINARY_SENSOR_ICONS[dc];
      if (pair) return state === 'on' ? pair[0] : pair[1];
      return state === 'on' ? 'mdi:radiobox-marked' : 'mdi:radiobox-blank';
    }
    case 'sensor':
      return SENSOR_ICONS[dc] || 'mdi:eye-outline';
    case 'fan':
      return state === 'on' ? 'mdi:fan' : 'mdi:fan-off';
    case 'lock':
      return state === 'locked' ? 'mdi:lock' : 'mdi:lock-open-variant';
    case 'vacuum':
      return 'mdi:robot-vacuum';
    case 'scene':
      return 'mdi:palette';
    case 'script':
      return 'mdi:script-text-play-outline';
    case 'button':
      return 'mdi:gesture-tap-button';
    case 'camera':
      return 'mdi:cctv';
    case 'person':
      return state === 'home' ? 'mdi:account' : 'mdi:account-arrow-right';
    case 'automation':
      return 'mdi:robot';
    case 'input_select':
      return 'mdi:form-dropdown';
    case 'input_number':
      return 'mdi:ray-vertex';
    default:
      return 'mdi:bookmark-outline';
  }
}

function pickEntityIcon(stateObj, regEntry, cardIconOverride) {
  const candidates = [
    cardIconOverride,
    stateObj && stateObj.attributes && stateObj.attributes.icon,
    regEntry && regEntry.icon,
    regEntry && regEntry.original_icon,
  ];
  for (let i = 0; i < candidates.length; i += 1) {
    const c = candidates[i];
    if (isValidMdiName(c) && resolveMdiPath(c)) {
      return c.trim().toLowerCase();
    }
  }
  return fallbackIconForEntity(stateObj);
}

function collectIconPaths(iconNames) {
  const result = {};
  if (!iconNames) return result;
  const list = Array.isArray(iconNames) ? iconNames : Array.from(iconNames);
  for (let i = 0; i < list.length; i += 1) {
    const name = list[i];
    if (!isValidMdiName(name)) continue;
    const key = name.trim().toLowerCase();
    if (result[key]) continue;
    const svgPath = resolveMdiPath(key);
    if (svgPath) result[key] = svgPath;
  }
  return result;
}

module.exports = {
  UI_ICONS,
  mdiNameToExport,
  resolveMdiPath,
  pickEntityIcon,
  collectIconPaths,
  isValidMdiName,
};
