'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { sanitizeDashboardPath, isBlockedAdminPath } = require('./config');

const ALLOWED_KEYS = new Set([
  'Enter',
  'Backspace',
  'Escape',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

const KIOSK_CSS = `
  app-header, ha-sidebar, .header, .toolbar { display: none !important; }
  ha-drawer { --mdc-drawer-width: 0px !important; }
`;

function detectChromiumPath(configuredPath) {
  const candidates = [
    configuredPath,
    process.env.CHROMIUM_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);

  for (let i = 0; i < candidates.length; i += 1) {
    try {
      if (fs.existsSync(candidates[i])) return candidates[i];
    } catch {
      // ignore access errors
    }
  }
  return candidates[0] || '/usr/bin/chromium';
}

function clamp(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class RemoteBrowserManager {
  constructor(config, options = {}) {
    this.config = config;
    this.launcher = options.launcher || ((opts) => {
      const puppeteer = require('puppeteer-core');
      return puppeteer.launch(opts);
    });
    this.browser = null;
    this.launching = null;
    this.sessions = new Map();
    this.reaperTimer = null;
    this.shuttingDown = false;
    this.burstDurationMs = options.burstDurationMs !== undefined ? options.burstDurationMs : 2500;
    this.burstIntervalMs = options.burstIntervalMs !== undefined ? options.burstIntervalMs : 250;
    this.idlePollIntervalMs = options.idlePollIntervalMs !== undefined ? options.idlePollIntervalMs : 1500;
    this.reaperIntervalMs = options.reaperIntervalMs !== undefined ? options.reaperIntervalMs : 30000;
  }

  startReaper() {
    if (this.reaperTimer || this.config.remoteIdleTimeoutMinutes <= 0) return;
    this.reaperTimer = setInterval(() => {
      this.reapIdleSessions().catch(() => {});
    }, this.reaperIntervalMs);
    if (this.reaperTimer.unref) this.reaperTimer.unref();
  }

  async _ensureBrowser() {
    if (this.browser) {
      if (typeof this.browser.isConnected === 'function' && !this.browser.isConnected()) {
        this.browser = null;
      } else {
        return this.browser;
      }
    }
    if (this.launching) return this.launching;

    const profileDir = path.join(this.config.dataDir, 'chromium-profile');
    try {
      fs.mkdirSync(profileDir, { recursive: true });
    } catch {
      // ignore if already exists or mock
    }

    const executablePath = detectChromiumPath(this.config.chromiumPath);
    const launchOpts = {
      headless: true,
      executablePath,
      userDataDir: profileDir,
      acceptInsecureCerts: Boolean(this.config.ignoreTlsErrors),
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-software-rasterizer',
        '--no-first-run',
        '--disable-default-apps',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-sync',
        '--mute-audio',
      ],
    };

    this.launching = this.launcher(launchOpts)
      .then((browser) => {
        this.browser = browser;
        this.launching = null;
        if (typeof browser.on === 'function') {
          browser.on('disconnected', () => {
            this.browser = null;
            for (const [sid, session] of this.sessions.entries()) {
              session.closed = true;
              this._notifyWaiters(session);
              this.sessions.delete(sid);
            }
          });
        }
        return browser;
      })
      .catch((err) => {
        this.launching = null;
        throw err;
      });

    return this.launching;
  }

  _safeErr(err) {
    let msg = err && err.message ? String(err.message) : 'Unknown error';
    if (this.config.haToken) {
      msg = msg.split(this.config.haToken).join('[REDACTED]');
    }
    return msg;
  }

  async _applyKioskCss(page, hide) {
    try {
      await page.evaluate(
        (shouldHide, cssText) => {
          const doc = document;
          const ha = doc.querySelector('home-assistant');
          if (!ha || !ha.shadowRoot) return;
          const main = ha.shadowRoot.querySelector('home-assistant-main');
          if (!main || !main.shadowRoot) return;
          let style = main.shadowRoot.querySelector('#legacydash-kiosk');
          if (shouldHide) {
            if (!style) {
              style = doc.createElement('style');
              style.id = 'legacydash-kiosk';
              style.textContent = cssText;
              main.shadowRoot.appendChild(style);
            }
          } else if (style) {
            style.remove();
          }
        },
        Boolean(hide),
        KIOSK_CSS
      );
    } catch {
      // Page may still be loading or not an HA document
    }
  }

  async createSession({ width = 1024, height = 768, dashboardPath, hideSidebar } = {}) {
    if (!this.config.enableRemoteBrowser) {
      const err = new Error('Remote-Browser ist deaktiviert (enable_remote_browser: false).');
      err.statusCode = 403;
      throw err;
    }
    if (this.shuttingDown) {
      throw new Error('Server is shutting down');
    }

    this.startReaper();

    // Enforce max sessions with LRU eviction
    const maxSessions = this.config.remoteMaxSessions || 3;
    while (this.sessions.size >= maxSessions) {
      let oldestId = null;
      let oldestTime = Infinity;
      for (const [id, s] of this.sessions.entries()) {
        if (s.lastActivity < oldestTime) {
          oldestTime = s.lastActivity;
          oldestId = id;
        }
      }
      if (!oldestId) break;
      await this.closeSession(oldestId);
    }

    const browser = await this._ensureBrowser();
    const page = await browser.newPage();

    const safeW = Math.round(clamp(width, 320, 1920, 1024));
    const safeH = Math.round(clamp(height, 240, 1440, 768));
    const scale = clamp(this.config.remoteScale, 0.5, 2.0, 1.0);
    await page.setViewport({ width: safeW, height: safeH, deviceScaleFactor: scale });

    let haOrigin = '';
    try {
      haOrigin = new URL(this.config.haBrowserUrl).origin;
    } catch {
      haOrigin = this.config.haBrowserUrl;
    }

    // Auto-inject HA Long-Lived Access Token into localStorage for matching origin
    if (this.config.haToken) {
      const tokenPayload = {
        hassUrl: haOrigin,
        clientId: `${haOrigin}/`,
        expires: Date.now() + 10 * 365 * 86400 * 1000,
        access_token: this.config.haToken,
        token_type: 'Bearer',
      };
      if (typeof page.evaluateOnNewDocument === 'function') {
        await page.evaluateOnNewDocument((expectedOrigin, payload) => {
          try {
            if (window.location && window.location.origin === expectedOrigin) {
              if (!window.localStorage.getItem('hassTokens')) {
                window.localStorage.setItem('hassTokens', JSON.stringify(payload));
              }
            }
          } catch {
            // ignore storage errors
          }
        }, haOrigin, tokenPayload);
      }
    }

    const fallbackPath = isBlockedAdminPath(this.config.defaultDashboard)
      ? '/home'
      : sanitizeDashboardPath(this.config.defaultDashboard, '/home');
    let safePath = sanitizeDashboardPath(dashboardPath, fallbackPath);
    if (this.config.remoteBlockAdminPaths && isBlockedAdminPath(safePath)) {
      safePath = fallbackPath;
    }
    const targetUrl = `${this.config.haBrowserUrl}${safePath}`;
    const defaultTargetUrl = `${this.config.haBrowserUrl}${fallbackPath}`;

    // Guard against in-page clicks navigating to external origins or blocked admin paths
    if (typeof page.on === 'function') {
      page.on('framenavigated', (frame) => {
        try {
          if (typeof page.mainFrame === 'function' && frame !== page.mainFrame()) return;
          const navUrlStr = typeof frame.url === 'function' ? frame.url() : '';
          if (!navUrlStr || navUrlStr === 'about:blank') return;
          const navUrl = new URL(navUrlStr);
          if (navUrl.origin !== haOrigin) {
            page.goto(defaultTargetUrl, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
            return;
          }
          if (this.config.remoteBlockAdminPaths && isBlockedAdminPath(navUrl.pathname)) {
            page.goto(defaultTargetUrl, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
          }
        } catch {
          // ignore malformed URLs during transient navigation states
        }
      });
    }

    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch((err) => {
      console.warn(`[remoteBrowser] Initial navigation warning for ${safePath}: ${this._safeErr(err)}`);
    });

    const sid = crypto.randomBytes(12).toString('hex');
    const session = {
      id: sid,
      page,
      width: safeW,
      height: safeH,
      scale,
      path: safePath,
      hideSidebar: hideSidebar !== undefined ? Boolean(hideSidebar) : Boolean(this.config.remoteHideSidebar),
      frame: null,
      frameHash: '',
      frameId: 0,
      lastActivity: Date.now(),
      burstUntil: Date.now() + this.burstDurationMs,
      closed: false,
      capturing: false,
      timer: null,
      waiters: new Set(),
      authNeeded: false,
    };

    if (session.hideSidebar) {
      await this._applyKioskCss(page, true);
    }

    this.sessions.set(sid, session);
    // Capture an initial frame promptly, then continue adaptive loop
    await this._captureOnce(session, true);
    this._scheduleCapture(session, this.burstIntervalMs);

    return {
      sid,
      width: session.width,
      height: session.height,
      path: session.path,
      frameId: session.frameId,
      hideSidebar: session.hideSidebar,
      authNeeded: session.authNeeded,
    };
  }

  _bumpBurst(session) {
    session.lastActivity = Date.now();
    session.burstUntil = Date.now() + this.burstDurationMs;
    if (!session.closed && !session.capturing) {
      if (session.timer) clearTimeout(session.timer);
      this._scheduleCapture(session, Math.min(120, this.burstIntervalMs));
    }
  }

  _scheduleCapture(session, delayMs) {
    if (session.closed) return;
    if (session.timer) clearTimeout(session.timer);
    session.timer = setTimeout(async () => {
      if (session.closed) return;
      const changed = await this._captureOnce(session, false);
      if (session.closed) return;
      const now = Date.now();
      const baseInterval = Math.round(1000 / clamp(this.config.remoteFps, 1, 10, 2));
      let nextDelay = baseInterval;
      if (now < session.burstUntil) {
        nextDelay = this.burstIntervalMs;
      } else if (!changed) {
        nextDelay = Math.max(baseInterval, this.idlePollIntervalMs);
      }
      this._scheduleCapture(session, nextDelay);
    }, delayMs);
    if (session.timer.unref) session.timer.unref();
  }

  async _captureOnce(session, force) {
    if (session.closed || session.capturing) return false;
    session.capturing = true;
    try {
      const raw = await session.page.screenshot({
        type: 'jpeg',
        quality: clamp(this.config.remoteQuality, 30, 95, 78),
      });
      const buf = Buffer.from(raw);
      const hash = crypto.createHash('md5').update(buf).digest('hex');

      // Best-effort check whether HA redirected to its login screen
      if (typeof session.page.url === 'function') {
        const curUrl = session.page.url() || '';
        session.authNeeded = curUrl.includes('/auth/authorize');
      }

      if (force || hash !== session.frameHash) {
        session.frame = buf;
        session.frameHash = hash;
        session.frameId += 1;
        this._notifyWaiters(session);
        return true;
      }
      return false;
    } catch (err) {
      if (!session.closed) {
        console.warn(`[remoteBrowser] Capture error for ${session.id}: ${this._safeErr(err)}`);
      }
      return false;
    } finally {
      session.capturing = false;
    }
  }

  _notifyWaiters(session) {
    if (session.waiters.size === 0) return;
    const list = Array.from(session.waiters);
    session.waiters.clear();
    for (let i = 0; i < list.length; i += 1) {
      list[i]();
    }
  }

  getSession(sid) {
    return this.sessions.get(sid) || null;
  }

  async waitForFrame(sid, lastFrameId, timeoutMs = 4000) {
    const session = this.sessions.get(sid);
    if (!session || session.closed) return null;
    session.lastActivity = Date.now();

    const last = Number(lastFrameId) || 0;
    if (session.frameId !== last && session.frame) {
      return {
        frameId: session.frameId,
        width: session.width,
        height: session.height,
        authNeeded: session.authNeeded,
        path: session.path,
      };
    }

    await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        session.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, clamp(timeoutMs, 100, 15000, 4000));
      session.waiters.add(done);
    });

    if (session.closed) return null;
    return {
      frameId: session.frameId,
      width: session.width,
      height: session.height,
      authNeeded: session.authNeeded,
      path: session.path,
    };
  }

  getFrame(sid) {
    const session = this.sessions.get(sid);
    if (!session || session.closed || !session.frame) return null;
    session.lastActivity = Date.now();
    return {
      buffer: session.frame,
      frameId: session.frameId,
      width: session.width,
      height: session.height,
    };
  }

  async handleInput(sid, payload) {
    const session = this.sessions.get(sid);
    if (!session || session.closed) {
      const err = new Error('Session not found');
      err.statusCode = 404;
      throw err;
    }
    if (!payload || typeof payload !== 'object') {
      const err = new Error('Invalid input payload');
      err.statusCode = 400;
      throw err;
    }

    const page = session.page;
    const type = String(payload.type || '');

    switch (type) {
      case 'click': {
        const x = clamp(payload.x, 0, session.width, 0);
        const y = clamp(payload.y, 0, session.height, 0);
        await page.mouse.click(x, y);
        break;
      }
      case 'longpress': {
        const x = clamp(payload.x, 0, session.width, 0);
        const y = clamp(payload.y, 0, session.height, 0);
        await page.mouse.move(x, y);
        await page.mouse.down();
        await sleep(clamp(payload.durationMs, 350, 1500, 650));
        await page.mouse.up();
        break;
      }
      case 'scroll': {
        const dx = clamp(payload.deltaX, -1500, 1500, 0);
        const dy = clamp(payload.deltaY, -1500, 1500, 0);
        await page.mouse.wheel({ deltaX: dx, deltaY: dy });
        break;
      }
      case 'drag': {
        const x1 = clamp(payload.x1, 0, session.width, 0);
        const y1 = clamp(payload.y1, 0, session.height, 0);
        const x2 = clamp(payload.x2, 0, session.width, 0);
        const y2 = clamp(payload.y2, 0, session.height, 0);
        await page.mouse.move(x1, y1);
        await page.mouse.down();
        await page.mouse.move(x2, y2, { steps: 8 });
        await page.mouse.up();
        break;
      }
      case 'type': {
        const text = String(payload.text || '').slice(0, 512);
        if (text) await page.keyboard.type(text);
        if (payload.submit) await page.keyboard.press('Enter');
        break;
      }
      case 'key': {
        const key = String(payload.key || '');
        if (!ALLOWED_KEYS.has(key)) {
          const err = new Error(`Key "${key}" is not allowed`);
          err.statusCode = 400;
          throw err;
        }
        await page.keyboard.press(key);
        break;
      }
      case 'navigate': {
        const rawPath = String(payload.path || '');
        if (
          !rawPath.startsWith('/') ||
          rawPath.startsWith('//') ||
          rawPath.includes('\\') ||
          /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawPath)
        ) {
          const err = new Error('Invalid dashboard path');
          err.statusCode = 400;
          throw err;
        }
        if (this.config.remoteBlockAdminPaths && isBlockedAdminPath(rawPath)) {
          const err = new Error('Navigation to admin path is blocked');
          err.statusCode = 400;
          throw err;
        }
        const safePath = sanitizeDashboardPath(rawPath, this.config.defaultDashboard);
        session.path = safePath;
        await page.goto(`${this.config.haBrowserUrl}${safePath}`, {
          waitUntil: 'domcontentloaded',
          timeout: 25000,
        });
        if (session.hideSidebar) {
          await this._applyKioskCss(page, true);
        }
        break;
      }
      case 'back': {
        if (typeof page.goBack === 'function') {
          await page.goBack({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {});
        }
        break;
      }
      case 'reload': {
        if (typeof page.reload === 'function') {
          await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
        }
        if (session.hideSidebar) {
          await this._applyKioskCss(page, true);
        }
        break;
      }
      case 'resize': {
        const w = Math.round(clamp(payload.width, 320, 1920, session.width));
        const h = Math.round(clamp(payload.height, 240, 1440, session.height));
        session.width = w;
        session.height = h;
        await page.setViewport({ width: w, height: h, deviceScaleFactor: session.scale });
        break;
      }
      case 'toggleKiosk': {
        session.hideSidebar =
          payload.hide !== undefined ? Boolean(payload.hide) : !session.hideSidebar;
        await this._applyKioskCss(page, session.hideSidebar);
        break;
      }
      default: {
        const err = new Error(`Unknown input type "${type}"`);
        err.statusCode = 400;
        throw err;
      }
    }

    this._bumpBurst(session);
    return {
      ok: true,
      hideSidebar: session.hideSidebar,
      path: session.path,
      width: session.width,
      height: session.height,
    };
  }

  async closeSession(sid) {
    const session = this.sessions.get(sid);
    if (!session) return false;
    session.closed = true;
    if (session.timer) clearTimeout(session.timer);
    this._notifyWaiters(session);
    this.sessions.delete(sid);
    try {
      await session.page.close();
    } catch {
      // ignore close errors
    }

    // Free RAM immediately when no active sessions remain
    if (this.sessions.size === 0 && this.browser) {
      await this._closeBrowser();
    }
    return true;
  }

  async _closeBrowser() {
    const b = this.browser;
    this.browser = null;
    if (!b) return;
    try {
      await b.close();
    } catch {
      // ignore close errors
    }
  }

  async reapIdleSessions() {
    if (this.config.remoteIdleTimeoutMinutes <= 0) return 0;
    const cutoff = Date.now() - this.config.remoteIdleTimeoutMinutes * 60 * 1000;
    const toClose = [];
    for (const [sid, session] of this.sessions.entries()) {
      if (session.lastActivity < cutoff) toClose.push(sid);
    }
    for (let i = 0; i < toClose.length; i += 1) {
      await this.closeSession(toClose[i]);
    }
    return toClose.length;
  }

  async shutdown() {
    this.shuttingDown = true;
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }
    const ids = Array.from(this.sessions.keys());
    for (let i = 0; i < ids.length; i += 1) {
      await this.closeSession(ids[i]);
    }
    await this._closeBrowser();
  }

  getStats() {
    return {
      browserRunning: Boolean(this.browser),
      activeSessions: this.sessions.size,
      maxSessions: this.config.remoteMaxSessions,
    };
  }
}

module.exports = {
  RemoteBrowserManager,
  detectChromiumPath,
};
