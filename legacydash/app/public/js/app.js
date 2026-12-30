/* Strict ES5 Main Orchestrator for LegacyDash */
(function (win) {
  'use strict';

  var LD = win.LegacyDash;

  var appState = {
    config: null,
    remoteEnabled: false,
    mode: 'legacy',
    dashboards: [],
    currentPath: '/home',
    remoteCtrl: null,
    legacyCtrl: null
  };

  function applyTheme(theme) {
    var body = document.body;
    LD.removeClass(body, 'theme-dark');
    LD.removeClass(body, 'theme-light');
    LD.addClass(body, theme === 'light' ? 'theme-light' : 'theme-dark');
    LD.storeSet('legacydash_theme', theme === 'light' ? 'light' : 'dark');
  }

  function setToolbarOpen(open) {
    var bar = LD.byId('mini-toolbar');
    var fab = LD.byId('toolbar-fab');
    if (open) {
      LD.removeClass(bar, 'hidden');
      LD.addClass(fab, 'hidden');
    } else {
      LD.addClass(bar, 'hidden');
      LD.removeClass(fab, 'hidden');
    }
  }

  function updateToolbarMode() {
    var isRemote = appState.remoteEnabled && appState.mode === 'remote';
    LD.toggleClass(LD.byId('toolbar-fab'), 'hidden', !appState.remoteEnabled);
    LD.toggleClass(document.body, 'has-remote-fab', Boolean(appState.remoteEnabled));
    LD.toggleClass(LD.byId('btn-mode-remote'), 'hidden', !appState.remoteEnabled);
    LD.toggleClass(LD.byId('btn-dashboards'), 'hidden', !appState.remoteEnabled);
    LD.toggleClass(LD.byId('btn-mode-remote'), 'active', isRemote);
    LD.toggleClass(LD.byId('btn-mode-legacy'), 'active', !isRemote);
    var remoteOnly = document.querySelectorAll('.remote-only');
    var i;
    for (i = 0; i < remoteOnly.length; i += 1) {
      LD.toggleClass(remoteOnly[i], 'hidden', !isRemote);
    }
  }

  function renderDashboardList() {
    var listEl = LD.byId('dashboards-list');
    if (!listEl) return;
    var items = appState.dashboards;
    if (!items || !items.length) {
      items = [{ name: 'Übersicht', path: appState.config ? appState.config.defaultDashboard : '/home' }];
    }
    var html = '';
    LD.forEach(items, function (d) {
      html += '<button class="modal-list-item" data-dash-path="' + LD.escapeHtml(d.path) + '"';
      if (d.mode) html += ' data-dash-mode="' + LD.escapeHtml(d.mode) + '"';
      html += ' type="button">' + LD.escapeHtml(d.name);
      html += '<span class="modal-list-sub">' + LD.escapeHtml(d.path) + '</span></button>';
    });
    listEl.innerHTML = html;
  }

  function switchMode(newMode, dashPath) {
    var targetMode = (appState.remoteEnabled && newMode === 'remote') ? 'remote' : 'legacy';
    appState.mode = targetMode;
    if (dashPath) appState.currentPath = dashPath;
    LD.storeSet('legacydash_mode', targetMode);
    updateToolbarMode();

    if (targetMode === 'remote') {
      if (appState.legacyCtrl) appState.legacyCtrl.stop();
      if (appState.remoteCtrl) appState.remoteCtrl.start(appState.currentPath);
    } else {
      if (appState.remoteCtrl) appState.remoteCtrl.stop(true);
      if (appState.legacyCtrl) appState.legacyCtrl.start();
    }
  }

  function loadAvailableDashboards() {
    LD.xhrGet('api/legacy/dashboards', function (err, data) {
      if (!err && data && LD.isArray(data.dashboards) && data.dashboards.length) {
        appState.dashboards = data.dashboards;
        renderDashboardList();
      }
    });
  }

  function startControllers() {
    var cfg = appState.config;
    var urlMode = LD.getQueryParam('mode');
    var urlPath = LD.getQueryParam('path');
    var urlKiosk = LD.getQueryParam('kiosk');

    appState.remoteEnabled = Boolean(cfg.remoteEnabled);
    appState.currentPath = urlPath || cfg.defaultDashboard || '/home';
    appState.dashboards = LD.isArray(cfg.dashboards) ? cfg.dashboards.slice(0) : [];
    renderDashboardList();

    var hideSidebar = urlKiosk === '1' ? true : Boolean(cfg.remoteHideSidebar);

    if (appState.remoteEnabled) {
      appState.remoteCtrl = new LD.RemoteController({
        defaultDashboard: appState.currentPath,
        hideSidebar: hideSidebar,
        onKioskChange: function (hidden) {
          LD.toggleClass(LD.byId('btn-kiosk'), 'active', Boolean(hidden));
        }
      });
    } else {
      appState.remoteCtrl = null;
    }

    appState.legacyCtrl = new LD.LegacyController({
      refreshSeconds: cfg.legacyRefreshSeconds || 5,
      onDashboardsLoaded: function (list) {
        if (list && list.length) {
          appState.dashboards = list;
          renderDashboardList();
        }
      },
      onLoginRequired: function () {
        if (appState.legacyCtrl) appState.legacyCtrl.stop();
        if (appState.remoteCtrl) appState.remoteCtrl.stop(true);
        showLoginOverlay();
      }
    });

    updateUserBadge(cfg.user || null);

    LD.toggleClass(LD.byId('btn-kiosk'), 'active', hideSidebar);

    var requestedMode = urlMode || LD.storeGet('legacydash_mode', '') || cfg.defaultMode || 'legacy';
    var initialMode = appState.remoteEnabled ? requestedMode : 'legacy';
    switchMode(initialMode, appState.currentPath);

    if (initialMode === 'remote') {
      loadAvailableDashboards();
    }
  }

  var loginFormBound = false;
  var loginInFlight = false;

  function updateUserBadge(user) {
    var badge = LD.byId('legacy-user-badge');
    var logoutBtn = LD.byId('legacy-logout-btn');
    if (user && user.name) {
      if (badge) {
        badge.innerHTML = LD.escapeHtml(user.name);
        LD.removeClass(badge, 'hidden');
      }
      if (logoutBtn) {
        LD.toggleClass(logoutBtn, 'hidden', !user.canLogout);
      }
    } else {
      if (badge) LD.addClass(badge, 'hidden');
      if (logoutBtn) LD.addClass(logoutBtn, 'hidden');
    }
  }

  function showLoginOverlay(errorMsg) {
    var overlay = LD.byId('login-overlay');
    if (!overlay) return;
    LD.removeClass(overlay, 'hidden');
    var errEl = LD.byId('login-error');
    var form = LD.byId('login-form');
    var userInput = LD.byId('login-username');
    var passInput = LD.byId('login-password');
    var submitBtn = LD.byId('login-submit');

    if (errorMsg && errEl) {
      errEl.innerHTML = LD.escapeHtml(errorMsg);
      LD.removeClass(errEl, 'hidden');
    }

    if (loginFormBound) return;
    loginFormBound = true;

    function handleLoginSubmit(e) {
      if (e && e.preventDefault) e.preventDefault();
      if (e) e.returnValue = false;
      if (loginInFlight) return false;
      var username = userInput.value || '';
      var password = passInput.value || '';
      if (!username || !password) {
        errEl.innerHTML = 'Bitte Benutzername und Passwort eingeben.';
        LD.removeClass(errEl, 'hidden');
        return false;
      }
      loginInFlight = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = 'Anmelden...';
      }
      LD.addClass(errEl, 'hidden');
      LD.xhrPost('api/auth/login', { username: username, password: password }, function (err, data) {
        loginInFlight = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = 'Anmelden';
        }
        if (err || !data || !data.ok) {
          errEl.innerHTML = LD.escapeHtml(err ? err.message : 'Anmeldung fehlgeschlagen.');
          LD.removeClass(errEl, 'hidden');
          passInput.value = '';
          return;
        }
        LD.addClass(errEl, 'hidden');
        LD.addClass(overlay, 'hidden');
        passInput.value = '';
        bootstrap(true);
      }, 15000);
      return false;
    }

    LD.on(form, 'submit', handleLoginSubmit);
    LD.on(submitBtn, 'click', handleLoginSubmit);
  }

  var pinFormBound = false;

  function showPinOverlay() {
    var overlay = LD.byId('pin-overlay');
    LD.removeClass(overlay, 'hidden');
    var errEl = LD.byId('pin-error');
    var form = LD.byId('pin-form');
    var input = LD.byId('pin-input');

    if (pinFormBound) return;
    pinFormBound = true;

    LD.on(form, 'submit', function (e) {
      if (e.preventDefault) e.preventDefault();
      var pin = input.value || '';
      LD.xhrPost('api/pin', { pin: pin }, function (err, data) {
        if (err || !data || !data.ok) {
          errEl.innerHTML = LD.escapeHtml(err ? err.message : 'Falsche PIN');
          LD.removeClass(errEl, 'hidden');
          input.value = '';
          return;
        }
        LD.addClass(errEl, 'hidden');
        LD.addClass(overlay, 'hidden');
        bootstrap();
      });
    });
  }

  function bindGlobalUi() {
    LD.on(LD.byId('toolbar-fab'), 'click', function () {
      setToolbarOpen(true);
    });
    LD.on(LD.byId('btn-toolbar-close'), 'click', function () {
      setToolbarOpen(false);
    });
    LD.on(LD.byId('btn-mode-remote'), 'click', function () {
      switchMode('remote');
      setToolbarOpen(false);
    });
    LD.on(LD.byId('btn-mode-legacy'), 'click', function () {
      switchMode('legacy');
      setToolbarOpen(false);
    });
    LD.on(LD.byId('btn-back'), 'click', function () {
      if (appState.remoteCtrl) appState.remoteCtrl.back();
    });
    LD.on(LD.byId('btn-reload'), 'click', function () {
      if (appState.mode === 'remote' && appState.remoteCtrl) appState.remoteCtrl.reload();
      else if (appState.legacyCtrl) appState.legacyCtrl.reload();
      setToolbarOpen(false);
    });
    LD.on(LD.byId('btn-gesture-mode'), 'click', function () {
      if (!appState.remoteCtrl) return;
      var gm = appState.remoteCtrl.toggleGestureMode();
      var btn = LD.byId('btn-gesture-mode');
      btn.innerHTML = gm === 'drag' ? 'Drag' : 'Scroll';
      LD.toggleClass(btn, 'active', gm === 'drag');
    });
    LD.on(LD.byId('btn-kiosk'), 'click', function () {
      if (!appState.remoteCtrl) return;
      appState.remoteCtrl.toggleKiosk(function (hidden) {
        LD.toggleClass(LD.byId('btn-kiosk'), 'active', Boolean(hidden));
      });
    });
    LD.on(LD.byId('btn-theme'), 'click', function () {
      var next = LD.hasClass(document.body, 'theme-light') ? 'dark' : 'light';
      applyTheme(next);
      if (appState.legacyCtrl && appState.legacyCtrl.updateThemeIcon) {
        appState.legacyCtrl.updateThemeIcon();
      }
    });
    LD.on(LD.byId('legacy-reload-btn'), 'click', function () {
      if (appState.legacyCtrl) appState.legacyCtrl.reload();
    });
    LD.on(LD.byId('legacy-theme-btn'), 'click', function () {
      var next = LD.hasClass(document.body, 'theme-light') ? 'dark' : 'light';
      applyTheme(next);
      if (appState.legacyCtrl && appState.legacyCtrl.updateThemeIcon) {
        appState.legacyCtrl.updateThemeIcon();
      }
    });
    LD.on(LD.byId('legacy-logout-btn'), 'click', function () {
      LD.xhrPost('api/auth/logout', {}, function () {
        if (appState.legacyCtrl) appState.legacyCtrl.stop();
        if (appState.remoteCtrl) appState.remoteCtrl.stop(true);
        updateUserBadge(null);
        bootstrap();
      });
    });
    LD.on(LD.byId('btn-dashboards'), 'click', function () {
      setToolbarOpen(false);
      loadAvailableDashboards();
      LD.removeClass(LD.byId('modal-dashboards'), 'hidden');
    });
    LD.on(LD.byId('btn-keyboard'), 'click', function () {
      setToolbarOpen(false);
      LD.removeClass(LD.byId('modal-keyboard'), 'hidden');
      try { LD.byId('keyboard-input').focus(); } catch (e) { /* ignore */ }
    });

    /* Dashboard selection */
    LD.on(LD.byId('dashboards-list'), 'click', function (e) {
      var target = e.target || e.srcElement;
      while (target && target !== LD.byId('dashboards-list')) {
        if (target.getAttribute && target.getAttribute('data-dash-path')) {
          var p = target.getAttribute('data-dash-path');
          var m = target.getAttribute('data-dash-mode');
          LD.addClass(LD.byId('modal-dashboards'), 'hidden');
          if (m) {
            switchMode(m, p);
          } else if (appState.mode === 'remote' && appState.remoteCtrl) {
            appState.currentPath = p;
            appState.remoteCtrl.navigate(p);
          } else {
            switchMode('remote', p);
          }
          return;
        }
        target = target.parentNode;
      }
    });

    /* Keyboard modal */
    LD.on(LD.byId('keyboard-form'), 'submit', function (e) {
      if (e.preventDefault) e.preventDefault();
      var input = LD.byId('keyboard-input');
      if (appState.remoteCtrl) appState.remoteCtrl.sendText(input.value || '', false);
      input.value = '';
      LD.addClass(LD.byId('modal-keyboard'), 'hidden');
    });
    LD.on(LD.byId('kb-send-enter'), 'click', function () {
      var input = LD.byId('keyboard-input');
      if (appState.remoteCtrl) appState.remoteCtrl.sendText(input.value || '', true);
      input.value = '';
      LD.addClass(LD.byId('modal-keyboard'), 'hidden');
    });
    LD.on(LD.byId('modal-keyboard'), 'click', function (e) {
      var target = e.target || e.srcElement;
      if (target && target.getAttribute) {
        var key = target.getAttribute('data-send-key');
        if (key && appState.remoteCtrl) {
          appState.remoteCtrl.sendKey(key);
        }
      }
    });

    /* Close modal buttons & backdrop taps */
    var closeBtns = document.querySelectorAll('[data-close-modal]');
    var i;
    for (i = 0; i < closeBtns.length; i += 1) {
      LD.on(closeBtns[i], 'click', function () {
        var id = this.getAttribute('data-close-modal');
        if (id) LD.addClass(LD.byId(id), 'hidden');
      });
    }
    var backdrops = document.querySelectorAll('.modal-backdrop');
    for (i = 0; i < backdrops.length; i += 1) {
      LD.on(backdrops[i], 'click', function (e) {
        if ((e.target || e.srcElement) === this) {
          LD.addClass(this, 'hidden');
        }
      });
    }
  }

  function bootstrap(fromLogin) {
    LD.xhrGet('api/config', function (err, cfg) {
      if (err || !cfg) {
        setTimeout(function () { bootstrap(false); }, 2500);
        return;
      }
      appState.config = cfg;
      if (cfg.pinRequired) {
        showPinOverlay();
        return;
      }
      if (cfg.loginRequired) {
        if (fromLogin) {
          showLoginOverlay(
            'Anmeldung erfolgreich, aber das Sitzungs-Cookie wurde vom Browser nicht gespeichert. Bitte Cookies für diese Seite erlauben.'
          );
        } else {
          showLoginOverlay();
        }
        return;
      }
      startControllers();
    });
  }

  function init() {
    var savedTheme = LD.storeGet('legacydash_theme', 'dark');
    applyTheme(savedTheme);
    bindGlobalUi();
    bootstrap();
  }

  LD.on(win, 'load', init);
})(window);
