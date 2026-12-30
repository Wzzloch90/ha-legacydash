'use strict';

const express = require('express');
const path = require('path');
const { loadConfig } = require('./config');
const { createPinAuth } = require('./auth');
const { HaClient } = require('./haClient');
const { RemoteBrowserManager } = require('./remoteBrowser');
const { UserSessionManager } = require('./userSession');

function createApp(options = {}) {
  const config = options.config || loadConfig(options.configOverrides);
  const haClient = options.haClient || new HaClient(config);
  const remoteBrowser =
    options.remoteBrowser ||
    new RemoteBrowserManager(config, options.browserOptions || {});
  const userSessions =
    options.userSessions ||
    new UserSessionManager(config, haClient, options.sessionOptions || {});
  const pinAuth = createPinAuth(config);

  async function resolveRequestUser(req) {
    // 1. Trusted HA Ingress header ONLY (never trust X-Remote-User-Id from untrusted IPs!)
    if (pinAuth.isIngress(req) && req.headers['x-remote-user-id']) {
      const headerId = String(req.headers['x-remote-user-id']).trim();
      if (headerId) {
        const meta = await haClient.fetchMetadata(false).catch(() => null);
        const resolved = haClient.resolveUserById(headerId, meta);
        const displayName =
          (req.headers['x-remote-user-display-name'] && String(req.headers['x-remote-user-display-name']).trim()) ||
          (resolved && resolved.name) ||
          (req.headers['x-remote-user-name'] && String(req.headers['x-remote-user-name']).trim()) ||
          headerId;
        return {
          id: headerId,
          name: displayName,
          is_admin: Boolean(resolved && resolved.is_admin),
          source: 'ingress',
        };
      }
    }

    // 2. Direct port 8099 encrypted HA login session cookie
    const existingSession = userSessions.getSessionFromReq(req);
    if (existingSession) {
      const activeSession = await userSessions.refreshIfNeeded(existingSession);
      if (activeSession && activeSession.user && activeSession.user.id) {
        return {
          id: activeSession.user.id,
          name: activeSession.user.name,
          is_admin: Boolean(activeSession.user.is_admin),
          source: 'login',
          accessToken: activeSession.accessToken,
        };
      }
    }

    // 3. Configured manual ha_token user fallback
    if (config.haToken) {
      const meta = await haClient.fetchMetadata(false).catch(() => null);
      if (meta && meta.tokenUser && meta.tokenUser.id) {
        return {
          id: String(meta.tokenUser.id),
          name: String(meta.tokenUser.name || meta.tokenUser.id),
          is_admin: Boolean(meta.tokenUser.is_admin || meta.tokenUser.is_owner),
          source: 'token',
        };
      }
    }

    return null;
  }

  function toPublicUser(user) {
    if (!user) return null;
    return {
      id: user.id,
      name: user.name,
      isAdmin: Boolean(user.is_admin),
      canLogout: user.source === 'login',
    };
  }

  async function requireUserIfNeeded(req, res, next) {
    if (!config.respectUserVisibility) {
      req.haUser = null;
      return next();
    }
    try {
      const user = await resolveRequestUser(req);
      if (!user) {
        return res.status(401).json({
          error: 'Anmeldung bei Home Assistant erforderlich',
          loginRequired: true,
        });
      }
      req.haUser = user;
      return next();
    } catch (err) {
      console.warn('[server] resolveRequestUser error:', err.message);
      return res.status(502).json({ error: 'Benutzerprüfung fehlgeschlagen.' });
    }
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);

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

  // Disable caching on all API responses (prevents iOS 9-12 Safari XHR GET caching)
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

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
  app.get('/api/config', async (req, res) => {
    const authed = pinAuth.isAuthenticated(req);
    if (!authed) {
      return res.json({
        pinRequired: true,
        pinEnabled: true,
      });
    }
    let user = null;
    if (config.respectUserVisibility) {
      user = await resolveRequestUser(req).catch(() => null);
    }
    const loginRequired = Boolean(config.respectUserVisibility && !user);
    return res.json({
      defaultMode: config.defaultMode,
      defaultDashboard: config.defaultDashboard,
      remoteEnabled: Boolean(config.enableRemoteBrowser),
      remoteFps: config.remoteFps,
      remoteHideSidebar: config.remoteHideSidebar,
      legacyRefreshSeconds: config.legacyRefreshSeconds,
      respectUserVisibility: Boolean(config.respectUserVisibility),
      loginRequired,
      user: toPublicUser(user),
      pinRequired: false,
      pinEnabled: Boolean(config.kioskPin),
      dashboards: loginRequired ? [] : config.dashboards,
      hasHaToken: Boolean(config.haToken || config.supervisorToken),
    });
  });

  // Optional PIN authentication endpoint
  app.post('/api/pin', pinAuth.verifyPinHandler);

  // --- Home Assistant User Login / Logout (for direct port 8099 tablets) ---
  app.post('/api/auth/login', pinAuth.requirePin, async (req, res) => {
    const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
    if (!userSessions.checkLoginRateLimit(ip)) {
      return res.status(429).json({ error: 'Zu viele Anmeldeversuche. Bitte kurz warten.' });
    }
    const body = req.body || {};
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) {
      return res.status(400).json({ error: 'Bitte Benutzername und Passwort eingeben.' });
    }
    try {
      const session = await userSessions.loginWithHa(username, password);
      userSessions.clearLoginRateLimit(ip);
      userSessions.setCookieHeader(res, session.id);
      return res.json({
        ok: true,
        user: {
          id: session.user.id,
          name: session.user.name,
          isAdmin: Boolean(session.user.is_admin),
          canLogout: true,
        },
      });
    } catch (err) {
      if (err.statusCode === 400 || err.statusCode === 401 || err.statusCode === 403) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      console.warn('[server] /api/auth/login error:', err.message);
      return res.status(502).json({ error: 'Anmeldung bei Home Assistant fehlgeschlagen.' });
    }
  });

  app.post('/api/auth/logout', pinAuth.requirePin, (req, res) => {
    userSessions.destroySession(req, res);
    res.json({ ok: true });
  });

  // Guard all remote browser endpoints when Chromium / Remote mode is disabled
  function requireRemoteEnabled(req, res, next) {
    if (config.enableRemoteBrowser) return next();
    return res.status(403).json({
      error: '1:1 Remote-Browser ist deaktiviert (enable_remote_browser: false).',
      remoteDisabled: true,
    });
  }

  // --- Remote Browser API ---
  app.post('/api/remote/session', pinAuth.requirePin, requireUserIfNeeded, requireRemoteEnabled, async (req, res) => {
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

  app.get('/api/remote/meta', pinAuth.requirePin, requireUserIfNeeded, requireRemoteEnabled, async (req, res) => {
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

  app.get('/api/remote/frame', pinAuth.requirePin, requireUserIfNeeded, requireRemoteEnabled, (req, res) => {
    const sid = String(req.query.sid || '');
    const frame = remoteBrowser.getFrame(sid);
    if (!frame) return res.status(404).json({ error: 'Frame not available' });
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Frame-Id', String(frame.frameId));
    return res.send(frame.buffer);
  });

  app.post('/api/remote/input', pinAuth.requirePin, requireUserIfNeeded, requireRemoteEnabled, async (req, res) => {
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

  app.delete('/api/remote/session', pinAuth.requirePin, requireUserIfNeeded, requireRemoteEnabled, async (req, res) => {
    const sid = String((req.query && req.query.sid) || (req.body && req.body.sid) || '');
    const closed = await remoteBrowser.closeSession(sid);
    res.json({ ok: closed });
  });

  // --- Legacy ES5 Dashboard API ---
  app.get('/api/legacy/dashboards', pinAuth.requirePin, requireUserIfNeeded, async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      const userToken = req.haUser && req.haUser.accessToken ? req.haUser.accessToken : null;
      const [states, metadata] = await Promise.all([
        haClient.getStates(userToken),
        haClient.fetchMetadata(force),
      ]);
      const model = haClient.buildLegacyModel(states, metadata, config.dashboards, {
        user: req.haUser,
        respectUserVisibility: config.respectUserVisibility,
      });
      model.user = toPublicUser(req.haUser);
      res.json(model);
    } catch (err) {
      console.warn('[server] /api/legacy/dashboards error:', err.message);
      res.status(502).json({
        error: 'Home Assistant ist derzeit nicht erreichbar.',
      });
    }
  });

  app.get('/api/legacy/state', pinAuth.requirePin, requireUserIfNeeded, async (req, res) => {
    try {
      const userToken = req.haUser && req.haUser.accessToken ? req.haUser.accessToken : null;
      const states = await haClient.getStates(userToken);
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

  app.post('/api/legacy/service', pinAuth.requirePin, requireUserIfNeeded, async (req, res) => {
    const body = req.body || {};
    try {
      const userToken = req.haUser && req.haUser.accessToken ? req.haUser.accessToken : null;
      const result = await haClient.callService(body.domain, body.service, body.data || {}, userToken);
      res.json({ ok: true, result });
    } catch (err) {
      if (err.statusCode === 400) {
        return res.status(400).json({ error: err.message });
      }
      console.warn('[server] /api/legacy/service error:', err.message);
      return res.status(502).json({ error: 'Dienstaufruf fehlgeschlagen.' });
    }
  });

  app.get('/api/legacy/camera/:entityId', pinAuth.requirePin, requireUserIfNeeded, async (req, res) => {
    try {
      const userToken = req.haUser && req.haUser.accessToken ? req.haUser.accessToken : null;
      const snap = await haClient.getCameraSnapshot(req.params.entityId, userToken);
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

  return { app, config, haClient, remoteBrowser, userSessions };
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
