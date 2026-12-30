'use strict';

const crypto = require('crypto');

const COOKIE_NAME = 'legacydash_pin';
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 60 * 1000;

function parseCookies(header) {
  const result = {};
  if (!header || typeof header !== 'string') return result;
  const parts = header.split(';');
  for (let i = 0; i < parts.length; i += 1) {
    const idx = parts[i].indexOf('=');
    if (idx === -1) continue;
    const key = parts[i].slice(0, idx).trim();
    const val = parts[i].slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createPinAuth(config) {
  const secret = crypto
    .createHmac('sha256', config.kioskPin || 'disabled')
    .update(crypto.randomBytes(32))
    .digest();

  const attempts = new Map();

  function signToken() {
    const payload = 'ok';
    const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    return `${payload}.${sig}`;
  }

  function isValidToken(token) {
    if (!token || typeof token !== 'string') return false;
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const expected = crypto.createHmac('sha256', secret).update(parts[0]).digest('hex');
    return parts[0] === 'ok' && timingSafeEqualStr(parts[1], expected);
  }

  function isIngress(req) {
    if (!req.headers['x-ingress-path']) return false;
    const remoteIp = req.socket && req.socket.remoteAddress ? String(req.socket.remoteAddress) : '';
    const trusted = Array.isArray(config.trustedIngressIps) ? config.trustedIngressIps : [];
    return trusted.includes(remoteIp);
  }

  function isAuthenticated(req) {
    if (!config.kioskPin) return true;
    if (isIngress(req)) return true;
    const cookies = parseCookies(req.headers.cookie);
    return isValidToken(cookies[COOKIE_NAME]);
  }

  function requirePin(req, res, next) {
    if (isAuthenticated(req)) return next();
    res.status(401).json({ error: 'PIN required', pinRequired: true });
  }

  function checkRateLimit(ip) {
    const now = Date.now();
    const entry = attempts.get(ip) || { count: 0, resetAt: now + WINDOW_MS };
    if (now > entry.resetAt) {
      entry.count = 0;
      entry.resetAt = now + WINDOW_MS;
    }
    entry.count += 1;
    attempts.set(ip, entry);
    return entry.count <= MAX_ATTEMPTS;
  }

  function verifyPinHandler(req, res) {
    if (!config.kioskPin) {
      return res.json({ ok: true, pinRequired: false });
    }
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkRateLimit(ip)) {
      return res.status(429).json({ error: 'Zu viele Versuche. Bitte kurz warten.' });
    }
    const submitted = req.body && typeof req.body.pin === 'string' ? req.body.pin : '';
    if (!timingSafeEqualStr(submitted, config.kioskPin)) {
      return res.status(401).json({ error: 'Falsche PIN' });
    }
    attempts.delete(ip);
    const token = signToken();
    // Omit SameSite attribute for iOS 12 WebKit compatibility; CSRF is enforced via Origin header checks.
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Max-Age=2592000`
    );
    return res.json({ ok: true });
  }

  return {
    isIngress,
    isAuthenticated,
    requirePin,
    verifyPinHandler,
  };
}

module.exports = {
  COOKIE_NAME,
  createPinAuth,
  parseCookies,
};
