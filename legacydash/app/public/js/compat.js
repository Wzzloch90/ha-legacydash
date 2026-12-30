/* Strict ES5 helper utilities for LegacyDash */
(function (win) {
  'use strict';

  var LD = win.LegacyDash || {};

  LD.isArray = function (val) {
    return Object.prototype.toString.call(val) === '[object Array]';
  };

  LD.forEach = function (arr, fn) {
    if (!arr) return;
    var i;
    for (i = 0; i < arr.length; i += 1) {
      fn(arr[i], i);
    }
  };

  LD.trim = function (str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/^\s+|\s+$/g, '');
  };

  LD.escapeHtml = function (str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  LD.hasClass = function (el, cls) {
    if (!el || !el.className) return false;
    var re = new RegExp('(^|\\s)' + cls + '(\\s|$)');
    return re.test(el.className);
  };

  LD.addClass = function (el, cls) {
    if (!el || LD.hasClass(el, cls)) return;
    el.className = LD.trim((el.className || '') + ' ' + cls);
  };

  LD.removeClass = function (el, cls) {
    if (!el || !el.className) return;
    var re = new RegExp('(^|\\s)' + cls + '(?=\\s|$)', 'g');
    el.className = LD.trim(el.className.replace(re, ' '));
  };

  LD.toggleClass = function (el, cls, force) {
    if (force === true) {
      LD.addClass(el, cls);
    } else if (force === false) {
      LD.removeClass(el, cls);
    } else if (LD.hasClass(el, cls)) {
      LD.removeClass(el, cls);
    } else {
      LD.addClass(el, cls);
    }
  };

  LD.on = function (el, evt, handler) {
    if (!el) return;
    if (el.addEventListener) {
      el.addEventListener(evt, handler, false);
    } else if (el.attachEvent) {
      el.attachEvent('on' + evt, handler);
    }
  };

  LD.off = function (el, evt, handler) {
    if (!el) return;
    if (el.removeEventListener) {
      el.removeEventListener(evt, handler, false);
    } else if (el.detachEvent) {
      el.detachEvent('on' + evt, handler);
    }
  };

  LD.byId = function (id) {
    return document.getElementById(id);
  };

  /* Resolves API path relative to the current directory path so both
   * direct port 8099 and Home Assistant Ingress subpaths work identically.
   */
  LD.apiUrl = function (relPath) {
    var clean = String(relPath || '').replace(/^\/+/, '');
    var pathname = win.location.pathname || '/';
    var lastSlash = pathname.lastIndexOf('/');
    var base = lastSlash >= 0 ? pathname.slice(0, lastSlash + 1) : '/';
    if (base.charAt(base.length - 1) !== '/') {
      base = base + '/';
    }
    return base + clean;
  };

  LD.getQueryParam = function (name) {
    var search = win.location.search || '';
    if (search.charAt(0) === '?') search = search.slice(1);
    if (!search) return null;
    var parts = search.split('&');
    var i;
    for (i = 0; i < parts.length; i += 1) {
      var kv = parts[i].split('=');
      if (decodeURIComponent(kv[0] || '') === name) {
        return decodeURIComponent((kv[1] || '').replace(/\+/g, ' '));
      }
    }
    return null;
  };

  LD.storeGet = function (key, fallback) {
    try {
      var val = win.localStorage.getItem(key);
      return val === null ? fallback : val;
    } catch (e) {
      return fallback;
    }
  };

  LD.storeSet = function (key, val) {
    try {
      win.localStorage.setItem(key, String(val));
    } catch (e) {
      /* ignore private-browsing quota errors */
    }
  };

  LD.xhrRequest = function (method, relPath, body, callback, timeoutMs) {
    var xhr = new XMLHttpRequest();
    var done = false;
    function finish(err, data, status) {
      if (done) return;
      done = true;
      callback(err, data, status);
    }

    var url = LD.apiUrl(relPath);
    if (method === 'GET') {
      url += (url.indexOf('?') === -1 ? '?_t=' : '&_t=') + (new Date().getTime());
    }

    try {
      xhr.open(method, url, true);
    } catch (e) {
      finish(e, null, 0);
      return null;
    }

    try {
      xhr.withCredentials = true;
    } catch (e) {
      /* ignore on older browsers */
    }

    xhr.timeout = timeoutMs || 12000;
    if (body !== null && body !== undefined) {
      xhr.setRequestHeader('Content-Type', 'application/json');
    }

    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      var parsed = null;
      var text = xhr.responseText || '';
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch (e) {
          parsed = { raw: text };
        }
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        finish(null, parsed, xhr.status);
      } else {
        var msg = (parsed && parsed.error) ? parsed.error : ('HTTP ' + xhr.status);
        finish(new Error(msg), parsed, xhr.status);
      }
    };

    xhr.ontimeout = function () {
      finish(new Error('Zeitüberschreitung bei Verbindung'), null, 0);
    };

    xhr.onerror = function () {
      finish(new Error('Netzwerkfehler'), null, 0);
    };

    try {
      if (body !== null && body !== undefined) {
        xhr.send(JSON.stringify(body));
      } else {
        xhr.send();
      }
    } catch (e) {
      finish(e, null, 0);
    }
    return xhr;
  };

  LD.xhrGet = function (relPath, callback, timeoutMs) {
    return LD.xhrRequest('GET', relPath, null, callback, timeoutMs);
  };

  LD.xhrPost = function (relPath, body, callback, timeoutMs) {
    return LD.xhrRequest('POST', relPath, body, callback, timeoutMs);
  };

  LD.xhrDelete = function (relPath, callback, timeoutMs) {
    return LD.xhrRequest('DELETE', relPath, null, callback, timeoutMs);
  };

  win.LegacyDash = LD;
})(window);
