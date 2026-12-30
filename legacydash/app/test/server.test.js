'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { WebSocketServer } = require('ws');
const { createApp } = require('../src/server');
const { loadConfig } = require('../src/config');
const { RemoteBrowserManager } = require('../src/remoteBrowser');

function httpRequest(baseUrl, method, path, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, baseUrl);
    const payload = body !== null ? JSON.stringify(body) : null;
    const reqHeaders = Object.assign({}, headers);
    if (payload !== null) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers: reqHeaders,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const ct = res.headers['content-type'] || '';
          let json = null;
          if (ct.includes('application/json')) {
            try { json = JSON.parse(buf.toString('utf8')); } catch { json = null; }
          }
          resolve({ status: res.statusCode, headers: res.headers, buffer: buf, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function createMockHaServer() {
  const serviceCalls = [];
  const states = [
    {
      entity_id: 'light.wohnzimmer',
      state: 'on',
      attributes: { friendly_name: 'Wohnzimmer Decke', brightness: 180 },
    },
    {
      entity_id: 'climate.flur',
      state: 'heat',
      attributes: {
        friendly_name: 'Flur Heizung',
        current_temperature: 20.5,
        temperature: 21.5,
        hvac_modes: ['off', 'heat', 'auto'],
      },
    },
    {
      entity_id: 'switch.kaffee',
      state: 'off',
      attributes: { friendly_name: 'Kaffeemaschine' },
    },
    {
      entity_id: 'camera.haustuer',
      state: 'idle',
      attributes: { friendly_name: 'Haustür' },
    },
  ];

  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);

  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization || '';
    if (auth !== 'Bearer test-token') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Unauthorized' }));
      return;
    }

    if (req.method === 'GET' && req.url === '/api/states') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(states));
      return;
    }

    if (req.method === 'POST' && req.url.startsWith('/api/services/')) {
      const parts = req.url.split('/').filter(Boolean); // api, services, domain, service
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const data = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        serviceCalls.push({ domain: parts[2], service: parts[3], data });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([]));
      });
      return;
    }

    if (req.method === 'GET' && req.url.startsWith('/api/camera_proxy/')) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      res.end(fakeJpeg);
      return;
    }

    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ server, path: '/api/websocket' });
  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'auth_required', ha_version: '2026.12.4' }));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'auth') {
        if (msg.access_token === 'test-token') {
          ws.send(JSON.stringify({ type: 'auth_ok', ha_version: '2026.12.4' }));
        } else {
          ws.send(JSON.stringify({ type: 'auth_invalid' }));
        }
        return;
      }
      let result = [];
      if (msg.type === 'lovelace/dashboards/list') {
        result = [{ url_path: 'living-room', title: 'Wohnzimmer' }];
      } else if (msg.type === 'lovelace/config') {
        if (msg.url_path === 'living-room') {
          result = {
            views: [
              {
                title: 'Start',
                sections: [
                  { cards: [{ type: 'tile', entity: 'light.wohnzimmer' }, { type: 'custom:mushroom-card', entity: 'climate.flur' }] },
                ],
              },
            ],
          };
        } else {
          result = { views: [{ title: 'Übersicht', cards: [{ type: 'entities', entities: ['switch.kaffee'] }] }] };
        }
      } else if (msg.type === 'config/area_registry/list') {
        result = [{ area_id: 'living', name: 'Wohnzimmer' }];
      } else if (msg.type === 'config/entity_registry/list') {
        result = [{ entity_id: 'light.wohnzimmer', area_id: 'living' }];
      } else if (msg.type === 'config/device_registry/list') {
        result = [];
      }
      ws.send(JSON.stringify({ id: msg.id, type: 'result', success: true, result }));
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        serviceCalls,
        fakeJpeg,
        close: () =>
          new Promise((r) => {
            wss.close(() => server.close(r));
          }),
      });
    });
  });
}

function createMockBrowserLauncher() {
  const state = {
    launches: 0,
    closes: 0,
    pages: [],
    frameCounter: 0,
    dynamicFrames: false,
  };

  const launcher = async () => {
    state.launches += 1;
    let connected = true;
    const listeners = new Map();

    const browser = {
      isConnected: () => connected,
      on: (evt, fn) => listeners.set(evt, fn),
      close: async () => {
        connected = false;
        state.closes += 1;
      },
      newPage: async () => {
        let currentUrl = 'about:blank';
        const actions = [];
        const page = {
          actions,
          setViewport: async (vp) => actions.push({ type: 'viewport', vp }),
          evaluateOnNewDocument: async () => actions.push({ type: 'evalOnNewDoc' }),
          evaluate: async (_fn, shouldHide) => actions.push({ type: 'kiosk', hide: shouldHide }),
          goto: async (url) => {
            currentUrl = url;
            actions.push({ type: 'goto', url });
          },
          goBack: async () => actions.push({ type: 'back' }),
          reload: async () => actions.push({ type: 'reload' }),
          url: () => currentUrl,
          close: async () => actions.push({ type: 'close' }),
          screenshot: async () => {
            if (state.dynamicFrames) state.frameCounter += 1;
            const buf = Buffer.from(`JPEG-${state.frameCounter}`);
            // Return Uint8Array just like Puppeteer v22+
            return new Uint8Array(buf);
          },
          mouse: {
            click: async (x, y) => actions.push({ type: 'click', x, y }),
            move: async (x, y) => actions.push({ type: 'move', x, y }),
            down: async () => actions.push({ type: 'down' }),
            up: async () => actions.push({ type: 'up' }),
            wheel: async (d) => actions.push({ type: 'wheel', d }),
          },
          keyboard: {
            type: async (text) => actions.push({ type: 'type', text }),
            press: async (key) => actions.push({ type: 'key', key }),
          },
        };
        state.pages.push(page);
        return page;
      },
    };
    return browser;
  };

  return { launcher, state };
}

test('full backend integration: legacy API, remote browser, security & PIN auth', async () => {
  const ha = await createMockHaServer();
  const mock = createMockBrowserLauncher();

  const config = loadConfig({
    haUrl: ha.url,
    haApiUrl: ha.url,
    haToken: 'test-token',
    supervisorToken: '',
    defaultMode: 'remote',
    enableRemoteBrowser: true,
    respectUserVisibility: false,
    defaultDashboard: '/home',
    remoteMaxSessions: 2,
    remoteIdleTimeoutMinutes: 15,
    remoteBlockAdminPaths: true,
    trustedIngressIps: ['172.30.32.2', '::ffff:172.30.32.2'],
    kioskPin: '4321',
  });

  const remoteBrowser = new RemoteBrowserManager(config, {
    launcher: mock.launcher,
    burstDurationMs: 500,
    burstIntervalMs: 100,
    idlePollIntervalMs: 150,
    reaperIntervalMs: 60000,
  });

  const { app } = createApp({ config, remoteBrowser });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Health & Config (minimal unauthenticated responses + security headers)
    const health = await httpRequest(baseUrl, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.json, { status: 'ok' });
    assert.equal(health.headers['x-content-type-options'], 'nosniff');
    assert.equal(health.headers['x-frame-options'], 'SAMEORIGIN');
    assert.equal(health.headers['referrer-policy'], 'no-referrer');
    assert.ok(health.headers['content-security-policy'], 'Expected CSP header');

    const cfgUnauth = await httpRequest(baseUrl, 'GET', '/api/config');
    assert.equal(cfgUnauth.status, 200);
    assert.deepEqual(cfgUnauth.json, { pinRequired: true, pinEnabled: true });
    assert.equal(cfgUnauth.json.haToken, undefined, 'Must never leak HA token');
    assert.equal(cfgUnauth.json.defaultDashboard, undefined, 'Must not leak dashboard path before PIN');
    assert.equal(cfgUnauth.json.dashboards, undefined, 'Must not leak dashboards before PIN');
    assert.equal(cfgUnauth.json.hasHaToken, undefined, 'Must not leak token status before PIN');

    // 2. PIN enforcement & spoofed X-Ingress-Path rejection
    const blocked = await httpRequest(baseUrl, 'GET', '/api/legacy/state');
    assert.equal(blocked.status, 401);

    const spoofedIngress = await httpRequest(baseUrl, 'GET', '/api/legacy/state', null, {
      'X-Ingress-Path': '/api/hassio_ingress/abc123',
    });
    assert.equal(spoofedIngress.status, 401, 'Spoofed X-Ingress-Path from untrusted IP must be rejected');

    // Direct test of trusted Ingress IP via mock req/res
    const { createPinAuth } = require('../src/auth');
    const pinAuthCheck = createPinAuth(config);
    assert.equal(
      pinAuthCheck.isAuthenticated({
        headers: { 'x-ingress-path': '/api/hassio_ingress/abc' },
        socket: { remoteAddress: '172.30.32.2' },
      }),
      true,
      'Trusted Supervisor IP should pass Ingress auth'
    );
    assert.equal(
      pinAuthCheck.isAuthenticated({
        headers: { 'x-ingress-path': '/api/hassio_ingress/abc' },
        socket: { remoteAddress: '127.0.0.1' },
      }),
      false,
      'Untrusted IP must NOT pass Ingress auth'
    );

    const wrongPin = await httpRequest(baseUrl, 'POST', '/api/pin', { pin: '0000' });
    assert.equal(wrongPin.status, 401);

    const goodPin = await httpRequest(baseUrl, 'POST', '/api/pin', { pin: '4321' });
    assert.equal(goodPin.status, 200);
    const cookie = (goodPin.headers['set-cookie'] || [])[0].split(';')[0];
    const authHdr = { Cookie: cookie };

    // Cross-origin CSRF protection on state-changing API calls
    const csrfBlocked = await httpRequest(
      baseUrl,
      'POST',
      '/api/legacy/service',
      { domain: 'light', service: 'toggle', data: { entity_id: 'light.wohnzimmer' } },
      { Cookie: cookie, Origin: 'https://evil.example' }
    );
    assert.equal(csrfBlocked.status, 403, 'Cross-origin POST must be blocked');

    // 3. Legacy dashboards & state
    const dashRes = await httpRequest(baseUrl, 'GET', '/api/legacy/dashboards', null, authHdr);
    assert.equal(dashRes.status, 200);
    assert.ok(dashRes.json.dashboards.some((d) => d.path === '/living-room'));
    const livingTab = dashRes.json.tabs.find((t) => t.title.includes('Wohnzimmer'));
    assert.ok(livingTab, 'Expected Wohnzimmer Lovelace tab');
    assert.deepEqual(livingTab.groups[0].entities, ['light.wohnzimmer', 'climate.flur']);
    assert.ok(dashRes.json.tabs.some((t) => t.id === 'areas'), 'Expected Räume tab');
    assert.ok(dashRes.json.tabs.some((t) => t.id === 'domains'), 'Expected Kategorien tab');

    // 4. Legacy service call & strict domain/service allow-list
    const toggle = await httpRequest(
      baseUrl,
      'POST',
      '/api/legacy/service',
      { domain: 'light', service: 'toggle', data: { entity_id: 'light.wohnzimmer' } },
      authHdr
    );
    assert.equal(toggle.status, 200);
    assert.equal(ha.serviceCalls.length, 1);
    assert.equal(ha.serviceCalls[0].domain, 'light');

    for (const bad of [
      { domain: 'shell_command', service: 'run_bad' },
      { domain: 'homeassistant', service: 'stop' },
      { domain: 'lock', service: 'unlock' },
      { domain: 'automation', service: 'turn_off' },
      { domain: 'light', service: 'bogus' },
    ]) {
      const denied = await httpRequest(
        baseUrl,
        'POST',
        '/api/legacy/service',
        { domain: bad.domain, service: bad.service, data: {} },
        authHdr
      );
      assert.equal(denied.status, 400, `Expected 400 for ${bad.domain}.${bad.service}`);
    }

    // 5. Legacy camera proxy
    const cam = await httpRequest(baseUrl, 'GET', '/api/legacy/camera/camera.haustuer', null, authHdr);
    assert.equal(cam.status, 200);
    assert.equal(cam.buffer.equals(ha.fakeJpeg), true);

    // 6. Remote browser session creation & Buffer wrapping
    const s1 = await httpRequest(
      baseUrl,
      'POST',
      '/api/remote/session',
      { width: 1024, height: 768, path: '/living-room' },
      authHdr
    );
    assert.equal(s1.status, 200);
    assert.ok(s1.json.sid);
    assert.equal(s1.json.frameId, 1);
    assert.equal(mock.state.launches, 1);

    const f1 = await httpRequest(baseUrl, 'GET', `/api/remote/frame?sid=${s1.json.sid}`, null, authHdr);
    assert.equal(f1.status, 200);
    assert.equal(f1.headers['content-type'], 'image/jpeg');
    assert.equal(f1.buffer.toString('utf8'), 'JPEG-0');

    // 7. Remote input dispatch, SSRF protection & blocked admin paths
    const clickRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/remote/input',
      { sid: s1.json.sid, type: 'click', x: 100, y: 200 },
      authHdr
    );
    assert.equal(clickRes.status, 200);

    for (const badPath of [
      'https://evil.example/',
      '//evil.example/',
      '/config',
      '/config/users',
      '/developer-tools/yaml',
      '/hassio',
      '/profile',
    ]) {
      const blockedNav = await httpRequest(
        baseUrl,
        'POST',
        '/api/remote/input',
        { sid: s1.json.sid, type: 'navigate', path: badPath },
        authHdr
      );
      assert.equal(blockedNav.status, 400, `Expected 400 for navigate to ${badPath}`);
    }

    const navOk = await httpRequest(
      baseUrl,
      'POST',
      '/api/remote/input',
      { sid: s1.json.sid, type: 'navigate', path: '/energy' },
      authHdr
    );
    assert.equal(navOk.status, 200);

    // Kiosk toggle & key allow-list
    const kioskRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/remote/input',
      { sid: s1.json.sid, type: 'toggleKiosk', hide: true },
      authHdr
    );
    assert.equal(kioskRes.status, 200);
    assert.equal(kioskRes.json.hideSidebar, true);

    const badKey = await httpRequest(
      baseUrl,
      'POST',
      '/api/remote/input',
      { sid: s1.json.sid, type: 'key', key: 'F12' },
      authHdr
    );
    assert.equal(badKey.status, 400);

    // 8. LRU session eviction (maxSessions = 2)
    const s2 = await httpRequest(baseUrl, 'POST', '/api/remote/session', { width: 800, height: 600 }, authHdr);
    assert.equal(s2.status, 200);
    const s3 = await httpRequest(baseUrl, 'POST', '/api/remote/session', { width: 800, height: 600 }, authHdr);
    assert.equal(s3.status, 200);
    assert.equal(remoteBrowser.getStats().activeSessions, 2);
    assert.equal(remoteBrowser.getSession(s1.json.sid), null, 'Oldest session should be evicted');

    // 9. Idle timeout reaping & browser auto-shutdown
    const s2Obj = remoteBrowser.getSession(s2.json.sid);
    const s3Obj = remoteBrowser.getSession(s3.json.sid);
    s2Obj.lastActivity = Date.now() - 20 * 60 * 1000;
    s3Obj.lastActivity = Date.now() - 20 * 60 * 1000;
    const reaped = await remoteBrowser.reapIdleSessions();
    assert.equal(reaped, 2);
    assert.equal(remoteBrowser.getStats().browserRunning, false, 'Browser should shut down when idle');
    assert.equal(mock.state.closes, 1);
  } finally {
    await remoteBrowser.shutdown();
    await new Promise((r) => server.close(r));
    await ha.close();
  }
});

test('default RAM-saving mode disables Chromium and remote endpoints while Legacy works', async () => {
  const ha = await createMockHaServer();
  const mock = createMockBrowserLauncher();

  const config = loadConfig({
    haUrl: ha.url,
    haApiUrl: ha.url,
    haToken: 'test-token',
    supervisorToken: '',
    respectUserVisibility: false,
    kioskPin: '',
  });
  assert.equal(config.enableRemoteBrowser, false);
  assert.equal(config.defaultMode, 'legacy');
  // Verify default without override is true
  assert.equal(loadConfig({ haUrl: ha.url, haApiUrl: ha.url }).respectUserVisibility, true);

  const remoteBrowser = new RemoteBrowserManager(config, {
    launcher: mock.launcher,
  });
  const { app } = createApp({ config, remoteBrowser });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const cfgRes = await httpRequest(baseUrl, 'GET', '/api/config');
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.json.defaultMode, 'legacy');
    assert.equal(cfgRes.json.remoteEnabled, false);

    const blockedSession = await httpRequest(baseUrl, 'POST', '/api/remote/session', {
      width: 1024,
      height: 768,
    });
    assert.equal(blockedSession.status, 403);
    assert.equal(blockedSession.json.remoteDisabled, true);
    assert.equal(mock.state.launches, 0, 'Chromium must never launch when disabled');

    const legacyState = await httpRequest(baseUrl, 'GET', '/api/legacy/state');
    assert.equal(legacyState.status, 200);
    const legacyDash = await httpRequest(baseUrl, 'GET', '/api/legacy/dashboards');
    assert.equal(legacyDash.status, 200);
    assert.ok(legacyDash.json.tabs.length > 0);
  } finally {
    await remoteBrowser.shutdown();
    await new Promise((r) => server.close(r));
    await ha.close();
  }
});

test('HaClient URL builders handle Supervisor proxy and standard HA URLs', () => {
  const { HaClient } = require('../src/haClient');
  const supClient = new HaClient({
    haApiUrl: 'http://supervisor/core',
    haBrowserUrl: 'http://homeassistant:8123',
  });
  assert.equal(supClient._buildWsUrl(), 'ws://supervisor/core/websocket');
  assert.equal(supClient._buildApiUrl('/api/states', false).toString(), 'http://supervisor/core/api/states');
  assert.equal(supClient._buildApiUrl('/api/states', true).toString(), 'http://homeassistant:8123/api/states');
  assert.equal(
    supClient._buildApiUrl('/api/services/light/toggle').toString(),
    'http://supervisor/core/api/services/light/toggle'
  );

  const stdClient = new HaClient({ haApiUrl: 'http://homeassistant:8123' });
  assert.equal(stdClient._buildWsUrl(), 'ws://homeassistant:8123/api/websocket');
  assert.equal(stdClient._buildApiUrl('/api/states').toString(), 'http://homeassistant:8123/api/states');

  const tlsClient = new HaClient({ haApiUrl: 'https://ha.example.local:8123' });
  assert.equal(tlsClient._buildWsUrl(), 'wss://ha.example.local:8123/api/websocket');
});

test('iconResolver resolves real MDI SVG paths and filters diagnostic/config entities', () => {
  const { resolveMdiPath, pickEntityIcon, collectIconPaths, UI_ICONS } = require('../src/iconResolver');
  const { HaClient } = require('../src/haClient');

  const bulbPath = resolveMdiPath('mdi:lightbulb');
  const shutterPath = resolveMdiPath('mdi:window-shutter-open');
  const thermoPath = resolveMdiPath('mdi:thermometer');
  assert.ok(typeof bulbPath === 'string' && bulbPath.startsWith('M'), 'Expected valid SVG path for mdi:lightbulb');
  assert.ok(typeof shutterPath === 'string' && shutterPath.startsWith('M'), 'Expected valid SVG path for mdi:window-shutter-open');
  assert.ok(typeof thermoPath === 'string' && thermoPath.startsWith('M'), 'Expected valid SVG path for mdi:thermometer');
  assert.equal(resolveMdiPath('mdi:definitely-not-a-real-icon-xyz'), null);

  // Priority: card override -> state attr -> registry -> fallback
  const st = { entity_id: 'light.desk', state: 'on', attributes: { icon: 'mdi:desk-lamp' } };
  assert.equal(pickEntityIcon(st, { icon: 'mdi:ceiling-light' }, 'mdi:lamp'), 'mdi:lamp');
  assert.equal(pickEntityIcon(st, { icon: 'mdi:ceiling-light' }, null), 'mdi:desk-lamp');
  assert.equal(
    pickEntityIcon({ entity_id: 'light.desk', state: 'off', attributes: {} }, { icon: 'mdi:ceiling-light' }, null),
    'mdi:ceiling-light'
  );
  assert.equal(pickEntityIcon({ entity_id: 'light.desk', state: 'on', attributes: {} }, null, null), 'mdi:lightbulb');

  const uiDict = collectIconPaths(UI_ICONS);
  assert.ok(uiDict['mdi:refresh'], 'UI icon dictionary should include mdi:refresh');
  assert.ok(uiDict['mdi:chevron-up'], 'UI icon dictionary should include mdi:chevron-up');

  // Verify buildLegacyModel preserves custom Lovelace card name/icon & filters diagnostic/config from Räume/Kategorien
  const client = new HaClient({ haApiUrl: 'http://homeassistant:8123', defaultDashboard: '/home' });
  const states = [
    { entity_id: 'light.couch', state: 'on', attributes: { friendly_name: 'Couch', brightness: 128 } },
    { entity_id: 'switch.child_lock', state: 'off', attributes: { friendly_name: 'Child lock' } },
    { entity_id: 'sensor.rssi', state: '-60', attributes: { friendly_name: 'WiFi RSSI' } },
  ];
  const metadata = {
    dashboards: [{ url_path: 'main', title: 'Main' }],
    lovelaceConfigs: {
      main: {
        views: [
          {
            title: 'Home',
            icon: 'mdi:home',
            sections: [
              {
                cards: [
                  { type: 'heading', heading: 'Beleuchtung', icon: 'mdi:lightbulb-group' },
                  { type: 'tile', entity: 'light.couch', name: 'Sofa Licht', icon: 'mdi:sofa' },
                ],
              },
            ],
          },
        ],
      },
    },
    areas: [{ area_id: 'living', name: 'Wohnzimmer', icon: 'mdi:sofa' }],
    entities: [
      { entity_id: 'light.couch', area_id: 'living' },
      { entity_id: 'switch.child_lock', area_id: 'living', entity_category: 'config' },
      { entity_id: 'sensor.rssi', area_id: 'living', entity_category: 'diagnostic' },
    ],
    devices: [],
  };

  const model = client.buildLegacyModel(states, metadata, []);
  const llTab = model.tabs.find((t) => t.kind === 'lovelace');
  assert.ok(llTab, 'Expected Lovelace tab');
  assert.equal(llTab.icon, 'mdi:home');
  assert.equal(llTab.groups[0].title, 'Beleuchtung');
  assert.equal(llTab.groups[0].items[0].name, 'Sofa Licht');
  assert.equal(llTab.groups[0].items[0].icon, 'mdi:sofa');
  assert.ok(model.icons['mdi:sofa'], 'Expected SVG path for custom card icon mdi:sofa');

  const areaTab = model.tabs.find((t) => t.id === 'areas');
  assert.ok(areaTab, 'Expected Räume tab');
  assert.deepEqual(areaTab.groups[0].entities, ['light.couch'], 'Diagnostic/config entities must be filtered from Räume');

  const domainTab = model.tabs.find((t) => t.id === 'domains');
  assert.ok(domainTab, 'Expected Kategorien tab');
  const allDomainEntities = domainTab.groups.flatMap((g) => g.entities);
  assert.deepEqual(allDomainEntities, ['light.couch'], 'Diagnostic/config entities must be filtered from Kategorien');
});

test('respect_user_visibility filters dashboards/views/cards per user and supports HA login flow', async () => {
  const { HaClient } = require('../src/haClient');
  const { isViewVisibleForUser, isVisibilityArrayMet } = require('../src/haClient');

  const alice = { id: 'user-alice', name: 'Alice', is_admin: false };
  const bob = { id: 'user-bob', name: 'Bob', is_admin: true };

  // Pure helper checks
  assert.equal(isViewVisibleForUser({ visible: false }, bob), false);
  assert.equal(isViewVisibleForUser({ visible: [{ user: 'user-alice' }] }, alice), true);
  assert.equal(isViewVisibleForUser({ visible: [{ user: 'user-alice' }] }, bob), false);
  assert.equal(isViewVisibleForUser({}, alice), true);

  const sm = new Map([['input_boolean.party', { state: 'on' }]]);
  assert.equal(
    isVisibilityArrayMet([{ condition: 'user', users: ['user-bob'] }], alice, sm),
    false
  );
  assert.equal(
    isVisibilityArrayMet([{ condition: 'user', users: ['user-bob'] }], bob, sm),
    true
  );
  assert.equal(
    isVisibilityArrayMet([{ condition: 'state', entity: 'input_boolean.party', state: 'on' }], alice, sm),
    true
  );
  assert.equal(
    isVisibilityArrayMet(
      [
        {
          condition: 'not',
          conditions: [{ condition: 'user', users: ['user-alice'] }],
        },
      ],
      alice,
      sm
    ),
    false
  );

  // Mock HA server with /auth/login_flow, /auth/token, /api/states, and /api/websocket
  const mockStates = [
    { entity_id: 'light.shared', state: 'on', attributes: { friendly_name: 'Shared Light' } },
    { entity_id: 'light.alice_only', state: 'on', attributes: { friendly_name: 'Alice Light' } },
    { entity_id: 'switch.admin_only', state: 'off', attributes: { friendly_name: 'Admin Switch' } },
    { entity_id: 'input_boolean.party', state: 'on', attributes: { friendly_name: 'Party Mode' } },
  ];

  const authServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      if (req.method === 'POST' && req.url === '/auth/login_flow') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ flow_id: 'flow-123', type: 'form' }));
        return;
      }
      if (req.method === 'POST' && req.url === '/auth/login_flow/flow-123') {
        const body = JSON.parse(bodyStr);
        if (body.username === 'alice' && body.password === 'secret-alice') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ type: 'create_entry', result: 'code-alice' }));
        } else if (body.username === 'bob' && body.password === 'secret-bob') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ type: 'create_entry', result: 'code-bob' }));
        } else if (body.username === 'mfauser') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ type: 'form', step_id: 'mfa', errors: {} }));
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ type: 'form', errors: { base: 'invalid_auth' } }));
        }
        return;
      }
      if (req.method === 'POST' && req.url === '/auth/token') {
        if (bodyStr.includes('code-alice')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ access_token: 'tok-alice', refresh_token: 'ref-alice', expires_in: 1800 }));
        } else if (bodyStr.includes('code-bob')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ access_token: 'tok-bob', refresh_token: 'ref-bob', expires_in: 1800 }));
        } else {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
        }
        return;
      }
      if (req.method === 'GET' && req.url === '/api/states') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(mockStates));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  const wss = new WebSocketServer({ server: authServer, path: '/api/websocket' });
  wss.on('connection', (ws) => {
    let authedToken = '';
    ws.send(JSON.stringify({ type: 'auth_required' }));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'auth') {
        authedToken = msg.access_token;
        if (['sup-tok', 'tok-alice', 'tok-bob'].includes(authedToken)) {
          ws.send(JSON.stringify({ type: 'auth_ok' }));
        } else {
          ws.send(JSON.stringify({ type: 'auth_invalid' }));
        }
        return;
      }
      let result = null;
      if (msg.type === 'auth/current_user') {
        if (authedToken === 'tok-alice') result = alice;
        else if (authedToken === 'tok-bob') result = bob;
        else result = null;
      } else if (msg.type === 'config/auth/list') {
        result = [
          { id: 'user-alice', name: 'Alice', is_admin: false },
          { id: 'user-bob', name: 'Bob', is_admin: true },
        ];
      } else if (msg.type === 'lovelace/dashboards/list') {
        result = [
          { url_path: 'shared', title: 'Shared', show_in_sidebar: true, require_admin: false },
          { url_path: 'admin-dash', title: 'AdminPanel', show_in_sidebar: true, require_admin: true },
          { url_path: 'hidden-dash', title: 'Hidden', show_in_sidebar: false, require_admin: false },
        ];
      } else if (msg.type === 'lovelace/config') {
        if (msg.url_path === 'shared') {
          result = {
            views: [
              {
                title: 'Main',
                sections: [
                  {
                    cards: [
                      { type: 'tile', entity: 'light.shared' },
                      {
                        type: 'tile',
                        entity: 'light.alice_only',
                        visibility: [{ condition: 'user', users: ['user-alice'] }],
                      },
                      {
                        type: 'tile',
                        entity: 'switch.admin_only',
                        visibility: [{ condition: 'user', users: ['user-bob'] }],
                      },
                    ],
                  },
                ],
              },
              {
                title: 'AliceOnlyView',
                visible: [{ user: 'user-alice' }],
                cards: [{ type: 'tile', entity: 'light.alice_only' }],
              },
              {
                title: 'BobOnlyView',
                visible: [{ user: 'user-bob' }],
                cards: [{ type: 'tile', entity: 'switch.admin_only' }],
              },
              {
                title: 'DisabledView',
                visible: false,
                cards: [{ type: 'tile', entity: 'light.shared' }],
              },
            ],
          };
        } else if (msg.url_path === 'admin-dash') {
          result = { views: [{ title: 'Admin', cards: [{ type: 'tile', entity: 'switch.admin_only' }] }] };
        } else {
          result = null;
        }
      } else if (msg.type === 'config/area_registry/list') {
        result = [{ area_id: 'a1', name: 'Room' }];
      } else if (msg.type === 'config/entity_registry/list') {
        result = [{ entity_id: 'light.shared', area_id: 'a1' }];
      } else {
        result = [];
      }
      ws.send(JSON.stringify({ id: msg.id, type: 'result', success: true, result }));
    });
  });

  await new Promise((r) => authServer.listen(0, '127.0.0.1', r));
  const haUrl = `http://127.0.0.1:${authServer.address().port}`;

  const config = loadConfig({
    haUrl,
    haApiUrl: haUrl,
    haToken: '',
    supervisorToken: 'sup-tok',
    respectUserVisibility: true,
    kioskPin: '',
  });
  // Keep haApiUrl pointing to mock server (since supervisorToken without haToken switches to http://supervisor/core)
  config.haApiUrl = haUrl;
  config.haApiToken = 'sup-tok';

  const haClient = new HaClient(config);
  const { app } = createApp({
    config,
    haClient,
    sessionOptions: { inMemoryOnly: true },
  });
  const server = await new Promise((r) => {
    const s = app.listen(0, '127.0.0.1', () => r(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Unauthenticated direct request -> loginRequired: true & HTTP 401 on legacy API + no-store cache headers
    const cfgNoUser = await httpRequest(baseUrl, 'GET', '/api/config');
    assert.equal(cfgNoUser.status, 200);
    assert.ok(
      String(cfgNoUser.headers['cache-control'] || '').includes('no-store'),
      'API responses must include Cache-Control: no-store'
    );
    assert.equal(cfgNoUser.json.respectUserVisibility, true);
    assert.equal(cfgNoUser.json.loginRequired, true);

    const blockedNoUser = await httpRequest(baseUrl, 'GET', '/api/legacy/dashboards');
    assert.equal(blockedNoUser.status, 401);
    assert.ok(
      String(blockedNoUser.headers['cache-control'] || '').includes('no-store'),
      'Legacy API responses must include Cache-Control: no-store'
    );
    assert.equal(blockedNoUser.json.loginRequired, true);

    // 2. Spoofed X-Remote-User-Id from untrusted IP (127.0.0.1) MUST be ignored -> 401
    const spoofedUser = await httpRequest(baseUrl, 'GET', '/api/legacy/dashboards', null, {
      'X-Ingress-Path': '/api/hassio_ingress/fake',
      'X-Remote-User-Id': 'user-bob',
    });
    assert.equal(spoofedUser.status, 401, 'Spoofed X-Remote-User-Id must be rejected');

    // 3. Direct port 8099 login as Alice (non-admin)
    const badLogin = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: 'alice',
      password: 'wrong',
    });
    assert.equal(badLogin.status, 401);

    const mfaLogin = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: 'mfauser',
      password: 'any',
    });
    assert.equal(mfaLogin.status, 403, 'MFA step should return HTTP 403');
    assert.ok(String(mfaLogin.json.error || '').includes('MFA'), 'Expected descriptive MFA error');

    const aliceLogin = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: 'alice',
      password: 'secret-alice',
    });
    assert.equal(aliceLogin.status, 200);
    assert.equal(aliceLogin.json.user.id, 'user-alice');
    assert.equal(aliceLogin.json.user.isAdmin, false);
    const aliceCookie = (aliceLogin.headers['set-cookie'] || [])[0].split(';')[0];

    const aliceDash = await httpRequest(baseUrl, 'GET', '/api/legacy/dashboards', null, {
      Cookie: aliceCookie,
    });
    assert.equal(aliceDash.status, 200);
    const aliceTabTitles = aliceDash.json.tabs.map((t) => t.title);
    assert.ok(aliceTabTitles.includes('Main'), 'Alice should see Main view');
    assert.ok(aliceTabTitles.includes('AliceOnlyView'), 'Alice should see AliceOnlyView');
    assert.equal(aliceTabTitles.includes('BobOnlyView'), false, 'Alice must NOT see BobOnlyView');
    assert.equal(aliceTabTitles.includes('DisabledView'), false, 'Alice must NOT see DisabledView');
    assert.equal(aliceTabTitles.includes('AdminPanel'), false, 'Alice must NOT see require_admin dashboard');
    assert.equal(aliceTabTitles.includes('Räume'), false, 'Extra Räume tab hidden when user has visible Lovelace tabs');
    assert.equal(aliceTabTitles.includes('Kategorien'), false, 'Extra Kategorien tab hidden when user has visible Lovelace tabs');
    const aliceMain = aliceDash.json.tabs.find((t) => t.title === 'Main');
    assert.deepEqual(
      aliceMain.groups[0].entities,
      ['light.shared', 'light.alice_only'],
      'Alice card visibility conditions should hide switch.admin_only'
    );

    // 4. Logout clears Alice session
    const logoutRes = await httpRequest(baseUrl, 'POST', '/api/auth/logout', {}, { Cookie: aliceCookie });
    assert.equal(logoutRes.status, 200);
    const afterLogout = await httpRequest(baseUrl, 'GET', '/api/legacy/dashboards', null, {
      Cookie: aliceCookie,
    });
    assert.equal(afterLogout.status, 401);

    // 5. Login as Bob (admin) -> sees AdminPanel + BobOnlyView + switch.admin_only, NOT AliceOnlyView
    const bobLogin = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: 'bob',
      password: 'secret-bob',
    });
    assert.equal(bobLogin.status, 200);
    assert.equal(bobLogin.json.user.isAdmin, true);
    const bobCookie = (bobLogin.headers['set-cookie'] || [])[0].split(';')[0];

    const bobDash = await httpRequest(baseUrl, 'GET', '/api/legacy/dashboards', null, {
      Cookie: bobCookie,
    });
    assert.equal(bobDash.status, 200);
    const bobTabTitles = bobDash.json.tabs.map((t) => t.title);
    assert.ok(bobTabTitles.includes('Main'));
    assert.ok(bobTabTitles.includes('BobOnlyView'));
    assert.ok(bobTabTitles.includes('AdminPanel'), 'Admin Bob should see AdminPanel');
    assert.equal(bobTabTitles.includes('AliceOnlyView'), false, 'Bob must NOT see AliceOnlyView');
    assert.equal(bobTabTitles.includes('Hidden'), false, 'show_in_sidebar: false dashboard hidden');
    const bobMain = bobDash.json.tabs.find((t) => t.title === 'Main');
    assert.deepEqual(bobMain.groups[0].entities, ['light.shared', 'switch.admin_only']);
  } finally {
    await new Promise((r) => server.close(r));
    await new Promise((r) => wss.close(() => authServer.close(r)));
  }
});
