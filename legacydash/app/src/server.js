'use strict';

const express = require('express');
const path = require('path');
const { loadConfig } = require('./config');
const { createPinAuth } = require('./auth');
const { HaClient } = require('./haClient');
const { RemoteBrowserManager } = require('./remoteBrowser');

function createApp(options = {}) {
  const config = options.config || loadConfig(options.configOverrides);
  const haClient = options.haClient || new HaClient(config);
  const remoteBrowser =
    options.remoteBrowser ||
    new RemoteBrowserManager(config, options.browserOptions || {});
  const pinAuth = createPinAuth(config);

  const app = express();
  app.disable('x-powered-by');

  // Security headers on all responses
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'self'"
    );
    next();
  });

  app.use(express.json({ limit: '256kb' }));

  // Same-Origin CSRF guard for state-changing API requests
  app.use('/api', (req, res, next) => {
    if (req.method !== 'POST' && req.method !== 'DELETE') return next();
    const originHeader = req.headers.origin;
    if (!originHeader) return next();
    try {
      const originUrl = new URL(String(originHeader));
      if (originUrl.host !== String(req.headers.host || '')) {
        return res.status(403).json({ error: 'Cross-origin request denied' });
      }
    } catch {
      return res.status(403).json({ error: 'Invalid Origin header' });
    }
    return next();
  });

  // Serve strict ES5 frontend assets
  const publicDir = path.join(__dirname, '..', 'public');
  app.use(
    express.static(publicDir, {
      etag: true,
      maxAge: 0,
    })
  );

  // Health endpoint (minimal info when unauthenticated)
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  // Public bootstrap config (never exposes secrets/tokens or internal layout before PIN)
  app.get('/api/config', (req, res) => {
    const authed = pinAuth.isAuthenticated(req);
    if (!authed) {
      return res.json({
        pinRequired: true,
        pinEnabled: true,
      });
    }
    return res.json({
      defaultMode: config.defaultMode,
      defaultDashboard: config.defaultDashboard,
      remoteEnabled: Boolean(config.enableRemoteBrowser),
      remoteFps: config.remoteFps,
      remoteHideSidebar: config.remoteHideSidebar,
      legacyRefreshSeconds: config.legacyRefreshSeconds,
      pinRequired: false,
      pinEnabled: Boolean(config.kioskPin),
      dashboards: config.dashboards,
      hasHaToken: Boolean(config.haToken || config.supervisorToken),
    });
  });

  // Optional PIN authentication endpoint
  app.post('/api/pin', pinAuth.verifyPinHandler);

  // Guard all remote browser endpoints when Chromium / Remote mode is disabled
  function requireRemoteEnabled(req, res, next) {
    if (config.enableRemoteBrowser) return next();
    return res.status(403).json({
      error: '1:1 Remote-Browser ist deaktiviert (enable_remote_browser: false).',
      remoteDisabled: true,
    });
  }

  // --- Remote Browser API ---
  app.post('/api/remote/session', pinAuth.requirePin, requireRemoteEnabled, async (req, res) => {
    try {
      const body = req.body || {};
      const session = await remoteBrowser.createSession({
        width: body.width,
        height: body.height,
        dashboardPath: body.path,
        hideSidebar: body.hideSidebar,
      });
      res.json(session);
    } catch (err) {
      if (err.statusCode === 403) {
        return res.status(403).json({ error: err.message, remoteDisabled: true });
      }
      console.error('[server] Failed to create remote session:', err.message);
      return res.status(500).json({ error: 'Remote-Browser konnte nicht gestartet werden.' });
    }
  });

  app.get('/api/remote/meta', pinAuth.requirePin, requireRemoteEnabled, async (req, res) => {
    const sid = String(req.query.sid || '');
    const last = req.query.last;
    const timeout = req.query.timeout !== undefined ? Number(req.query.timeout) : 4000;
    if (!sid || !remoteBrowser.getSession(sid)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    const meta = await remoteBrowser.waitForFrame(sid, last, timeout);
    if (!meta) return res.status(404).json({ error: 'Session closed' });
    return res.json(meta);
  });

  app.get('/api/remote/frame', pinAuth.requirePin, requireRemoteEnabled, (req, res) => {
    const sid = String(req.query.sid || '');
    const frame = remoteBrowser.getFrame(sid);
    if (!frame) return res.status(404).json({ error: 'Frame not available' });
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Frame-Id', String(frame.frameId));
    return res.send(frame.buffer);
  });

  app.post('/api/remote/input', pinAuth.requirePin, requireRemoteEnabled, async (req, res) => {
    const body = req.body || {};
    const sid = String(body.sid || '');
    try {
      const result = await remoteBrowser.handleInput(sid, body);
      res.json(result);
    } catch (err) {
      res.status(err.statusCode === 400 || err.statusCode === 404 ? err.statusCode : 500).json({
        error: err.statusCode === 400 || err.statusCode === 404 ? err.message : 'Eingabe fehlgeschlagen.',
      });
    }
  });

  app.delete('/api/remote/session', pinAuth.requirePin, requireRemoteEnabled, async (req, res) => {
    const sid = String((req.query && req.query.sid) || (req.body && req.body.sid) || '');
    const closed = await remoteBrowser.closeSession(sid);
    res.json({ ok: closed });
  });

  // --- Legacy ES5 Dashboard API ---
  app.get('/api/legacy/dashboards', pinAuth.requirePin, async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      const [states, metadata] = await Promise.all([
        haClient.getStates(),
        haClient.fetchMetadata(force),
      ]);
      const model = haClient.buildLegacyModel(states, metadata, config.dashboards);
      res.json(model);
    } catch (err) {
      console.warn('[server] /api/legacy/dashboards error:', err.message);
      res.status(502).json({
        error: 'Home Assistant ist derzeit nicht erreichbar.',
      });
    }
  });

  app.get('/api/legacy/state', pinAuth.requirePin, async (req, res) => {
    try {
      const states = await haClient.getStates();
      const resolved = haClient.resolveIconsForStates(states, haClient.metadataCache, null);
      res.json({
        states,
        entityIcons: resolved.entityIcons,
        icons: resolved.icons,
        updatedAt: Date.now(),
      });
    } catch (err) {
      console.warn('[server] /api/legacy/state error:', err.message);
      res.status(502).json({
        error: 'Home Assistant ist derzeit nicht erreichbar.',
      });
    }
  });

  app.post('/api/legacy/service', pinAuth.requirePin, async (req, res) => {
    const body = req.body || {};
    try {
      const result = await haClient.callService(body.domain, body.service, body.data || {});
      res.json({ ok: true, result });
    } catch (err) {
      if (err.statusCode === 400) {
        return res.status(400).json({ error: err.message });
      }
      console.warn('[server] /api/legacy/service error:', err.message);
      return res.status(502).json({ error: 'Dienstaufruf fehlgeschlagen.' });
    }
  });

  app.get('/api/legacy/camera/:entityId', pinAuth.requirePin, async (req, res) => {
    try {
      const snap = await haClient.getCameraSnapshot(req.params.entityId);
      res.setHeader('Content-Type', snap.contentType);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.send(snap.buffer);
    } catch (err) {
      if (err.statusCode === 400) {
        return res.status(400).json({ error: err.message });
      }
      console.warn('[server] /api/legacy/camera error:', err.message);
      return res.status(502).json({ error: 'Kamerabild konnte nicht geladen werden.' });
    }
  });

  return { app, config, haClient, remoteBrowser };
}

function startServer() {
  const { app, config, remoteBrowser } = createApp();
  const server = app.listen(config.port, config.host, () => {
    console.log(
      `[LegacyDash] Listening on http://${config.host}:${config.port} (HA: ${config.haBrowserUrl}, API: ${config.haApiUrl}, mode: ${config.defaultMode})`
    );
  });

  const shutdown = async (signal) => {
    console.log(`[LegacyDash] Shutting down (${signal})...`);
    server.close();
    await remoteBrowser.shutdown();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  return { app, server, remoteBrowser };
}

if (require.main === module) {
  startServer();
}

module.exports = {
  createApp,
  startServer,
};
