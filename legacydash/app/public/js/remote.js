/* Strict ES5 Remote-Browser Controller for LegacyDash */
(function (win) {
  'use strict';

  var LD = win.LegacyDash;

  function RemoteController(options) {
    this.opts = options || {};
    this.active = false;
    this.sid = null;
    this.frameId = 0;
    this.remoteWidth = 1024;
    this.remoteHeight = 768;
    this.currentPath = this.opts.defaultDashboard || '/home';
    this.hideSidebar = Boolean(this.opts.hideSidebar);
    this.gestureMode = 'scroll'; /* 'scroll' or 'drag' */
    this.pollXhr = null;
    this.reconnectTimer = null;
    this.resizeTimer = null;
    this.backoffMs = 1000;
    this.frontIsA = true;
    this.loadingFrame = false;

    this.viewEl = LD.byId('remote-view');
    this.stageEl = LD.byId('remote-stage');
    this.imgA = LD.byId('remote-img-a');
    this.imgB = LD.byId('remote-img-b');
    this.layerEl = LD.byId('remote-interaction-layer');
    this.rippleEl = LD.byId('tap-ripple');
    this.statusEl = LD.byId('remote-status');

    this.touchState = null;
    this.longPressTimer = null;
    this.rippleTimer = null;

    this._bindEvents();
  }

  RemoteController.prototype._setStatus = function (msg, level) {
    if (!this.statusEl) return;
    if (!msg) {
      this.statusEl.innerHTML = '';
      LD.addClass(this.statusEl, 'hidden');
      return;
    }
    this.statusEl.innerHTML = LD.escapeHtml(msg);
    LD.removeClass(this.statusEl, 'hidden');
    LD.removeClass(this.statusEl, 'banner-warn');
    LD.removeClass(this.statusEl, 'banner-error');
    if (level === 'warn') LD.addClass(this.statusEl, 'banner-warn');
    if (level === 'error') LD.addClass(this.statusEl, 'banner-error');
  };

  RemoteController.prototype._getViewport = function () {
    var w = win.innerWidth || document.documentElement.clientWidth || 1024;
    var h = win.innerHeight || document.documentElement.clientHeight || 768;
    if (w < 320) w = 320;
    if (h < 240) h = 240;
    if (w > 1920) w = 1920;
    if (h > 1440) h = 1440;
    return { width: Math.round(w), height: Math.round(h) };
  };

  RemoteController.prototype._toRemoteCoords = function (clientX, clientY) {
    var rect = this.stageEl.getBoundingClientRect();
    var rx = (clientX - rect.left) / (rect.width || 1);
    var ry = (clientY - rect.top) / (rect.height || 1);
    if (rx < 0) rx = 0;
    if (rx > 1) rx = 1;
    if (ry < 0) ry = 0;
    if (ry > 1) ry = 1;
    return {
      x: Math.round(rx * this.remoteWidth),
      y: Math.round(ry * this.remoteHeight),
      localX: Math.round(clientX - rect.left),
      localY: Math.round(clientY - rect.top)
    };
  };

  RemoteController.prototype._showRipple = function (localX, localY) {
    var self = this;
    if (!self.rippleEl) return;
    self.rippleEl.style.left = localX + 'px';
    self.rippleEl.style.top = localY + 'px';
    LD.removeClass(self.rippleEl, 'hidden');
    if (self.rippleTimer) clearTimeout(self.rippleTimer);
    self.rippleTimer = setTimeout(function () {
      LD.addClass(self.rippleEl, 'hidden');
    }, 320);
  };

  RemoteController.prototype._sendInput = function (payload, cb) {
    if (!this.sid) return;
    payload.sid = this.sid;
    LD.xhrPost('api/remote/input', payload, function (err, data) {
      if (cb) cb(err, data);
    }, 15000);
  };

  RemoteController.prototype._bindEvents = function () {
    var self = this;

    function startPointer(clientX, clientY) {
      if (!self.active || !self.sid) return;
      var c = self._toRemoteCoords(clientX, clientY);
      self.touchState = {
        startX: c.x,
        startY: c.y,
        lastX: c.x,
        lastY: c.y,
        localX: c.localX,
        localY: c.localY,
        moved: false,
        longPressed: false,
        startTime: new Date().getTime()
      };
      if (self.longPressTimer) clearTimeout(self.longPressTimer);
      self.longPressTimer = setTimeout(function () {
        if (self.touchState && !self.touchState.moved) {
          self.touchState.longPressed = true;
          self._showRipple(self.touchState.localX, self.touchState.localY);
          self._sendInput({
            type: 'longpress',
            x: self.touchState.startX,
            y: self.touchState.startY,
            durationMs: 650
          });
        }
      }, 550);
    }

    function movePointer(clientX, clientY) {
      if (!self.touchState) return;
      var c = self._toRemoteCoords(clientX, clientY);
      var dx = c.x - self.touchState.startX;
      var dy = c.y - self.touchState.startY;
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
        self.touchState.moved = true;
        if (self.longPressTimer) {
          clearTimeout(self.longPressTimer);
          self.longPressTimer = null;
        }
      }
      self.touchState.lastX = c.x;
      self.touchState.lastY = c.y;
    }

    function endPointer() {
      if (self.longPressTimer) {
        clearTimeout(self.longPressTimer);
        self.longPressTimer = null;
      }
      if (!self.touchState) return;
      var st = self.touchState;
      self.touchState = null;
      if (st.longPressed) return;

      var dx = st.lastX - st.startX;
      var dy = st.lastY - st.startY;
      if (!st.moved) {
        self._showRipple(st.localX, st.localY);
        self._sendInput({ type: 'click', x: st.startX, y: st.startY });
      } else if (self.gestureMode === 'drag' || Math.abs(dx) > Math.abs(dy) * 1.4) {
        self._sendInput({
          type: 'drag',
          x1: st.startX,
          y1: st.startY,
          x2: st.lastX,
          y2: st.lastY
        });
      } else {
        self._sendInput({
          type: 'scroll',
          deltaX: Math.round(-dx * 1.2),
          deltaY: Math.round(-dy * 1.5)
        });
      }
    }

    LD.on(self.layerEl, 'touchstart', function (e) {
      if (e.preventDefault) e.preventDefault();
      var t = e.touches && e.touches[0];
      if (t) startPointer(t.clientX, t.clientY);
    });

    LD.on(self.layerEl, 'touchmove', function (e) {
      if (e.preventDefault) e.preventDefault();
      var t = e.touches && e.touches[0];
      if (t) movePointer(t.clientX, t.clientY);
    });

    LD.on(self.layerEl, 'touchend', function (e) {
      if (e.preventDefault) e.preventDefault();
      endPointer();
    });

    LD.on(self.layerEl, 'touchcancel', function () {
      if (self.longPressTimer) clearTimeout(self.longPressTimer);
      self.touchState = null;
    });

    var mouseDown = false;
    LD.on(self.layerEl, 'mousedown', function (e) {
      mouseDown = true;
      startPointer(e.clientX, e.clientY);
    });
    LD.on(win, 'mousemove', function (e) {
      if (!mouseDown) return;
      movePointer(e.clientX, e.clientY);
    });
    LD.on(win, 'mouseup', function () {
      if (!mouseDown) return;
      mouseDown = false;
      endPointer();
    });

    LD.on(self.layerEl, 'wheel', function (e) {
      if (!self.active || !self.sid) return;
      if (e.preventDefault) e.preventDefault();
      self._sendInput({
        type: 'scroll',
        deltaX: Math.round(e.deltaX || 0),
        deltaY: Math.round(e.deltaY || 0)
      });
    });

    LD.on(win, 'resize', function () {
      if (!self.active || !self.sid) return;
      if (self.resizeTimer) clearTimeout(self.resizeTimer);
      self.resizeTimer = setTimeout(function () {
        var vp = self._getViewport();
        self.remoteWidth = vp.width;
        self.remoteHeight = vp.height;
        self._sendInput({ type: 'resize', width: vp.width, height: vp.height });
      }, 450);
    });
  };

  RemoteController.prototype._loadFrame = function (frameId) {
    var self = this;
    if (!self.active || !self.sid || self.loadingFrame) return;
    self.loadingFrame = true;

    var nextImg = self.frontIsA ? self.imgB : self.imgA;
    var curImg = self.frontIsA ? self.imgA : self.imgB;
    var url =
      LD.apiUrl('api/remote/frame') +
      '?sid=' + encodeURIComponent(self.sid) +
      '&f=' + encodeURIComponent(String(frameId)) +
      '&t=' + (new Date().getTime());

    nextImg.onload = function () {
      self.loadingFrame = false;
      if (!self.active) return;
      LD.removeClass(nextImg, 'hidden-frame');
      LD.addClass(curImg, 'hidden-frame');
      self.frontIsA = !self.frontIsA;
    };

    nextImg.onerror = function () {
      self.loadingFrame = false;
    };

    nextImg.src = url;
  };

  RemoteController.prototype._pollMeta = function () {
    var self = this;
    if (!self.active || !self.sid) return;
    var qs =
      'api/remote/meta?sid=' + encodeURIComponent(self.sid) +
      '&last=' + encodeURIComponent(String(self.frameId)) +
      '&timeout=4000';

    self.pollXhr = LD.xhrGet(qs, function (err, data, status) {
      self.pollXhr = null;
      if (!self.active) return;

      if (err) {
        if (status === 404) {
          self._scheduleReconnect('Remote-Sitzung beendet — verbinde neu...');
        } else {
          self._scheduleReconnect('Verbindung unterbrochen — versuche erneut...');
        }
        return;
      }

      self.backoffMs = 1000;
      if (data) {
        if (data.width) self.remoteWidth = data.width;
        if (data.height) self.remoteHeight = data.height;
        if (data.path) self.currentPath = data.path;

        if (data.authNeeded) {
          self._setStatus(
            'Home Assistant Login erforderlich — bitte ha_token in den Add-on-Optionen eintragen oder über das Tastatur-Menü anmelden.',
            'warn'
          );
        } else {
          self._setStatus('', '');
        }

        if (data.frameId && data.frameId !== self.frameId) {
          self.frameId = data.frameId;
          self._loadFrame(data.frameId);
        }
      }

      setTimeout(function () {
        self._pollMeta();
      }, 60);
    }, 10000);
  };

  RemoteController.prototype._scheduleReconnect = function (msg) {
    var self = this;
    if (!self.active) return;
    self._setStatus(msg, 'error');
    if (self.reconnectTimer) clearTimeout(self.reconnectTimer);
    var delay = self.backoffMs;
    self.backoffMs = Math.min(10000, Math.round(self.backoffMs * 1.6));
    self.reconnectTimer = setTimeout(function () {
      self.reconnectTimer = null;
      if (self.active) {
        self._createSession();
      }
    }, delay);
  };

  RemoteController.prototype._createSession = function () {
    var self = this;
    var vp = self._getViewport();
    self.remoteWidth = vp.width;
    self.remoteHeight = vp.height;
    self._setStatus('Starte 1:1 Remote-Browser...', '');

    LD.xhrPost(
      'api/remote/session',
      {
        width: vp.width,
        height: vp.height,
        path: self.currentPath,
        hideSidebar: self.hideSidebar
      },
      function (err, data) {
        if (!self.active) return;
        if (err || !data || !data.sid) {
          self._scheduleReconnect('Remote-Browser konnte nicht gestartet werden: ' + (err ? err.message : 'Unbekannt'));
          return;
        }
        self.sid = data.sid;
        self.frameId = 0;
        self.remoteWidth = data.width || vp.width;
        self.remoteHeight = data.height || vp.height;
        self.hideSidebar = Boolean(data.hideSidebar);
        self.backoffMs = 1000;
        if (self.opts.onKioskChange) self.opts.onKioskChange(self.hideSidebar);
        if (data.authNeeded) {
          self._setStatus(
            'Home Assistant Login erforderlich — bitte ha_token setzen oder über Tastatur anmelden.',
            'warn'
          );
        } else {
          self._setStatus('', '');
        }
        if (data.frameId) {
          self.frameId = data.frameId;
          self._loadFrame(data.frameId);
        }
        self._pollMeta();
      },
      35000
    );
  };

  RemoteController.prototype.start = function (pathOverride) {
    if (pathOverride) this.currentPath = pathOverride;
    this.active = true;
    LD.removeClass(this.viewEl, 'hidden');
    if (this.sid) {
      if (pathOverride) {
        this.navigate(pathOverride);
      }
      this._pollMeta();
    } else {
      this._createSession();
    }
  };

  RemoteController.prototype.stop = function (closeSession) {
    this.active = false;
    LD.addClass(this.viewEl, 'hidden');
    if (this.pollXhr) {
      try { this.pollXhr.abort(); } catch (e) { /* ignore */ }
      this.pollXhr = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (closeSession && this.sid) {
      var sidToClose = this.sid;
      this.sid = null;
      this.frameId = 0;
      LD.xhrDelete('api/remote/session?sid=' + encodeURIComponent(sidToClose), function () {});
    }
  };

  RemoteController.prototype.navigate = function (dashPath) {
    this.currentPath = dashPath;
    if (!this.sid) {
      if (this.active) this._createSession();
      return;
    }
    this._setStatus('Öffne ' + dashPath + ' ...', '');
    var self = this;
    this._sendInput({ type: 'navigate', path: dashPath }, function (err) {
      if (!err) self._setStatus('', '');
    });
  };

  RemoteController.prototype.back = function () {
    this._sendInput({ type: 'back' });
  };

  RemoteController.prototype.reload = function () {
    this._sendInput({ type: 'reload' });
  };

  RemoteController.prototype.sendText = function (text, submit) {
    this._sendInput({ type: 'type', text: text, submit: Boolean(submit) });
  };

  RemoteController.prototype.sendKey = function (key) {
    this._sendInput({ type: 'key', key: key });
  };

  RemoteController.prototype.toggleGestureMode = function () {
    this.gestureMode = this.gestureMode === 'scroll' ? 'drag' : 'scroll';
    return this.gestureMode;
  };

  RemoteController.prototype.toggleKiosk = function (cb) {
    var self = this;
    this._sendInput({ type: 'toggleKiosk' }, function (err, data) {
      if (!err && data) {
        self.hideSidebar = Boolean(data.hideSidebar);
      }
      if (cb) cb(self.hideSidebar);
    });
  };

  win.LegacyDash.RemoteController = RemoteController;
})(window);
