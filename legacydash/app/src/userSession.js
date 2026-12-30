'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { URL } = require('url');
const { parseCookies } = require('./auth');

const USER_COOKIE_NAME = 'legacydash_user';
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 60 * 1000;
const COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function httpRequestUrl(targetUrl, method, body, headers = {}, ignoreTlsErrors = false, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(targetUrl);
    } catch (err) {
      return reject(new Error(`Invalid auth URL: ${err.message}`));
    }
    const isHttps = target.protocol === 'https:';
    const transport = isHttps ? https : http;
    const reqHeaders = Object.assign({}, headers);
    let payload = null;
    if (body !== null && body !== undefined) {
      payload = typeof body === 'string' ? body : JSON.stringify(body);
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const opts = {
      method,
      hostname: target.hostname,
      port: target.port || (isHttps ? 443 : 80),
      path: `${target.pathname}${target.search}`,
      headers: reqHeaders,
      timeout: timeoutMs,
    };
    if (isHttps && ignoreTlsErrors) {
      opts.rejectUnauthorized = false;
    }

    const req = transport.request(opts, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Home Assistant auth request timed out'));
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function loadOrCreateMasterKey(dataDir, inMemoryOnly) {
  if (inMemoryOnly) return crypto.randomBytes(32);
  try {
    fs.mkdirSync(dataDir, { recursive: true });
  } catch {
    // ignore if exists
  }
  const keyPath = path.join(dataDir, 'session.key');
  try {
    if (fs.existsSync(keyPath)) {
      const raw = fs.readFileSync(keyPath);
      if (raw.length === 32) return raw;
    }
  } catch {
    // regenerate below
  }
  const key = crypto.randomBytes(32);
  try {
    fs.writeFileSync(keyPath, key, { mode: 0o600 });
  } catch (err) {
    console.warn('[userSession] Could not persist session.key:', err.message);
  }
  return key;
}

class UserSessionManager {
  constructor(config, haClient, options = {}) {
    this.config = config;
    this.haClient = haClient;
    this.inMemoryOnly = Boolean(options.inMemoryOnly);
    this.masterKey = loadOrCreateMasterKey(config.dataDir, this.inMemoryOnly);
    this.hmacKey = crypto.createHmac('sha256', this.masterKey).update('cookie-hmac').digest();
    this.sessionsFile = path.join(config.dataDir, 'sessions.enc');
    this.sessions = new Map();
    this.loginAttempts = new Map();
    if (!this.inMemoryOnly) {
      this._loadSessions();
    }
  }

  _loadSessions() {
    try {
      if (!fs.existsSync(this.sessionsFile)) return;
      const raw = fs.readFileSync(this.sessionsFile);
      if (raw.length < 28) return; // iv (12) + tag (16)
      const iv = raw.subarray(0, 12);
      const tag = raw.subarray(12, 28);
      const ciphertext = raw.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.masterKey, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(plain);
      if (Array.isArray(parsed)) {
        const now = Date.now();
        for (let i = 0; i < parsed.length; i += 1) {
          const s = parsed[i];
          if (s && s.id && s.user && s.user.id) {
            if (!s.createdAt || now - s.createdAt < COOKIE_MAX_AGE_SEC * 1000) {
              this.sessions.set(s.id, s);
            }
          }
        }
      }
    } catch (err) {
      console.warn('[userSession] Could not load persisted sessions:', err.message);
      this.sessions.clear();
    }
  }

  _saveSessions() {
    if (this.inMemoryOnly) return;
    try {
      fs.mkdirSync(this.config.dataDir, { recursive: true });
      const data = Buffer.from(JSON.stringify(Array.from(this.sessions.values())), 'utf8');
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv);
      const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
      const tag = cipher.getAuthTag();
      const out = Buffer.concat([iv, tag, encrypted]);
      fs.writeFileSync(this.sessionsFile, out, { mode: 0o600 });
    } catch (err) {
      console.warn('[userSession] Could not save sessions:', err.message);
    }
  }

  _signSessionId(sessionId) {
    const sig = crypto.createHmac('sha256', this.hmacKey).update(sessionId).digest('hex');
    return `${sessionId}.${sig}`;
  }

  _verifyCookie(cookieVal) {
    if (!cookieVal || typeof cookieVal !== 'string') return null;
    const dot = cookieVal.indexOf('.');
    if (dot === -1) return null;
    const id = cookieVal.slice(0, dot);
    const sig = cookieVal.slice(dot + 1);
    if (!/^[a-f0-9]{32}$/.test(id)) return null;
    const expected = crypto.createHmac('sha256', this.hmacKey).update(id).digest('hex');
    if (!timingSafeEqualStr(sig, expected)) return null;
    return id;
  }

  checkLoginRateLimit(ip) {
    const now = Date.now();
    const entry = this.loginAttempts.get(ip) || { count: 0, resetAt: now + LOGIN_WINDOW_MS };
    if (now > entry.resetAt) {
      entry.count = 0;
      entry.resetAt = now + LOGIN_WINDOW_MS;
    }
    entry.count += 1;
    this.loginAttempts.set(ip, entry);
    return entry.count <= LOGIN_MAX_ATTEMPTS;
  }

  clearLoginRateLimit(ip) {
    this.loginAttempts.delete(ip);
  }

  _buildHaAuthBase() {
    return String(this.config.haBrowserUrl || this.config.haUrl || '').replace(/\/+$/, '');
  }

  async loginWithHa(username, password) {
    const base = this._buildHaAuthBase();
    const clientId = `${base}/`;
    const ignoreTls = Boolean(this.config.ignoreTlsErrors);

    // Step 1: Start HA login flow
    const initRes = await httpRequestUrl(
      `${base}/auth/login_flow`,
      'POST',
      {
        client_id: clientId,
        handler: ['homeassistant', null],
        redirect_uri: clientId,
      },
      { 'Content-Type': 'application/json' },
      ignoreTls
    );
    if (initRes.status < 200 || initRes.status >= 300 || !initRes.json || !initRes.json.flow_id) {
      console.warn(
        `[userSession] Login flow init failed: status=${initRes.status} type=${initRes.json && initRes.json.type}`
      );
      const err = new Error('Home Assistant Login-Flow konnte nicht gestartet werden.');
      err.statusCode = 502;
      throw err;
    }

    // Step 2: Submit credentials
    const stepRes = await httpRequestUrl(
      `${base}/auth/login_flow/${encodeURIComponent(initRes.json.flow_id)}`,
      'POST',
      {
        client_id: clientId,
        username: String(username || ''),
        password: String(password || ''),
      },
      { 'Content-Type': 'application/json' },
      ignoreTls
    );
    if (stepRes.json && stepRes.json.step_id === 'mfa') {
      console.warn('[userSession] Login rejected: MFA step required');
      const err = new Error(
        'Zwei-Faktor-Authentifizierung (MFA) wird im Legacy-Login nicht unterstützt. Bitte ein lokales Konto ohne MFA verwenden.'
      );
      err.statusCode = 403;
      throw err;
    }
    const authCode = stepRes.json && (stepRes.json.result || stepRes.json.code);
    if (!stepRes.json || stepRes.json.type !== 'create_entry' || !authCode) {
      console.warn(
        `[userSession] Login step failed: status=${stepRes.status} type=${stepRes.json && stepRes.json.type} step_id=${stepRes.json && stepRes.json.step_id} errors=${JSON.stringify((stepRes.json && stepRes.json.errors) || {})}`
      );
      const err = new Error('Benutzername oder Passwort falsch.');
      err.statusCode = 401;
      throw err;
    }

    // Step 3: Exchange authorization code for tokens
    const formBody =
      `grant_type=authorization_code` +
      `&code=${encodeURIComponent(authCode)}` +
      `&client_id=${encodeURIComponent(clientId)}`;

    const tokenRes = await httpRequestUrl(
      `${base}/auth/token`,
      'POST',
      formBody,
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      ignoreTls
    );
    if (tokenRes.status < 200 || tokenRes.status >= 300 || !tokenRes.json || !tokenRes.json.access_token) {
      const err = new Error('Home Assistant Token konnte nicht abgerufen werden.');
      err.statusCode = 502;
      throw err;
    }

    const accessToken = tokenRes.json.access_token;
    const refreshToken = tokenRes.json.refresh_token || '';
    const expiresInSec = Number(tokenRes.json.expires_in) || 1800;

    // Step 4: Resolve HA user profile using the freshly issued token
    const currentUser = await this.haClient.fetchCurrentUser(accessToken, base);
    if (!currentUser || !currentUser.id) {
      const err = new Error('Home Assistant Benutzerprofil konnte nicht ermittelt werden.');
      err.statusCode = 502;
      throw err;
    }

    const sessionId = crypto.randomBytes(16).toString('hex');
    const session = {
      id: sessionId,
      user: {
        id: String(currentUser.id),
        name: String(currentUser.name || username),
        username: String(username),
        is_admin: Boolean(currentUser.is_admin || currentUser.is_owner),
      },
      accessToken,
      refreshToken,
      expiresAt: Date.now() + expiresInSec * 1000,
      createdAt: Date.now(),
    };

    this.sessions.set(sessionId, session);
    this._saveSessions();
    return session;
  }

  async refreshIfNeeded(session) {
    if (!session) return null;
    // Refresh 60s before expiry
    if (session.expiresAt && Date.now() < session.expiresAt - 60000) {
      return session;
    }
    if (!session.refreshToken) return session;

    const base = this._buildHaAuthBase();
    const clientId = `${base}/`;
    const formBody =
      `grant_type=refresh_token` +
      `&refresh_token=${encodeURIComponent(session.refreshToken)}` +
      `&client_id=${encodeURIComponent(clientId)}`;

    try {
      const res = await httpRequestUrl(
        `${base}/auth/token`,
        'POST',
        formBody,
        { 'Content-Type': 'application/x-www-form-urlencoded' },
        Boolean(this.config.ignoreTlsErrors)
      );
      if (res.status >= 200 && res.status < 300 && res.json && res.json.access_token) {
        session.accessToken = res.json.access_token;
        if (res.json.refresh_token) session.refreshToken = res.json.refresh_token;
        session.expiresAt = Date.now() + (Number(res.json.expires_in) || 1800) * 1000;
        this._saveSessions();
        return session;
      }
      if (res.status === 400 || res.status === 401) {
        this.sessions.delete(session.id);
        this._saveSessions();
        return null;
      }
    } catch (err) {
      console.warn('[userSession] Token refresh failed:', err.message);
    }
    return session;
  }

  setCookieHeader(res, sessionId) {
    const signed = this._signSessionId(sessionId);
    // Omit SameSite attribute for iOS 12 WebKit compatibility; CSRF is enforced via Origin header checks.
    res.setHeader(
      'Set-Cookie',
      `${USER_COOKIE_NAME}=${encodeURIComponent(signed)}; Path=/; HttpOnly; Max-Age=${COOKIE_MAX_AGE_SEC}`
    );
  }

  clearCookieHeader(res) {
    res.setHeader(
      'Set-Cookie',
      `${USER_COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0`
    );
  }

  getSessionFromReq(req) {
    const cookies = parseCookies(req.headers.cookie);
    const id = this._verifyCookie(cookies[USER_COOKIE_NAME]);
    if (!id) return null;
    const session = this.sessions.get(id);
    if (!session) return null;
    if (session.createdAt && Date.now() - session.createdAt > COOKIE_MAX_AGE_SEC * 1000) {
      this.sessions.delete(id);
      this._saveSessions();
      return null;
    }
    return session;
  }

  destroySession(req, res) {
    const cookies = parseCookies(req.headers.cookie);
    const id = this._verifyCookie(cookies[USER_COOKIE_NAME]);
    if (id && this.sessions.has(id)) {
      this.sessions.delete(id);
      this._saveSessions();
    }
    this.clearCookieHeader(res);
  }
}

module.exports = {
  USER_COOKIE_NAME,
  UserSessionManager,
};
