'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const JS_DIR = path.join(PUBLIC_DIR, 'js');
const CSS_PATH = path.join(PUBLIC_DIR, 'css', 'style.css');
const HTML_PATH = path.join(PUBLIC_DIR, 'index.html');

test('all frontend JS files parse as strict ES5', () => {
  const files = fs.readdirSync(JS_DIR).filter((f) => f.endsWith('.js'));
  assert.ok(files.length >= 4, 'Expected at least 4 frontend JS files');

  for (const file of files) {
    const code = fs.readFileSync(path.join(JS_DIR, file), 'utf8');
    assert.doesNotThrow(() => {
      acorn.parse(code, { ecmaVersion: 5, sourceType: 'script' });
    }, `${file} contains non-ES5 syntax`);
  }
});

test('frontend JS avoids ES6+ runtime APIs', () => {
  const forbidden = [
    { name: 'fetch()', re: /\bfetch\s*\(/ },
    { name: 'Promise', re: /\bPromise\b/ },
    { name: 'Object.assign', re: /\bObject\.assign\b/ },
    { name: '.includes()', re: /\.includes\s*\(/ },
    { name: 'Array.from', re: /\bArray\.from\b/ },
    { name: 'Map/Set', re: /\bnew\s+(?:Map|Set)\b/ },
    { name: 'Symbol', re: /\bSymbol\b/ },
  ];

  const files = fs.readdirSync(JS_DIR).filter((f) => f.endsWith('.js'));
  for (const file of files) {
    const code = fs.readFileSync(path.join(JS_DIR, file), 'utf8');
    for (const rule of forbidden) {
      assert.equal(rule.re.test(code), false, `${file} must not use ${rule.name}`);
    }
  }
});

test('CSS avoids custom properties, CSS Grid, and flexbox gap', () => {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  assert.equal(/var\s*\(/.test(css), false, 'style.css must not use CSS var()');
  assert.equal(/display\s*:\s*grid\b/i.test(css), false, 'style.css must not use display: grid');
  assert.equal(/(^|[;\s{])gap\s*:/im.test(css), false, 'style.css must not use gap property');
  assert.equal(/(^|[;\s{])row-gap\s*:/im.test(css), false, 'style.css must not use row-gap property');
  assert.equal(/(^|[;\s{])column-gap\s*:/im.test(css), false, 'style.css must not use column-gap property');
});

test('index.html has no external CDN URLs and uses relative asset paths', () => {
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  assert.equal(/https?:\/\//i.test(html), false, 'index.html must not contain external http(s) URLs');
  assert.equal(/(href|src)="\/(?!\/)/i.test(html), false, 'index.html asset paths must be relative for HA Ingress');
  assert.equal(/action="javascript:/i.test(html), false, 'index.html must not use javascript: form actions blocked by CSP');
  assert.ok(html.includes('apple-mobile-web-app-capable'), 'Missing iOS web app meta tag');
  assert.ok(html.includes('mobile-web-app-capable'), 'Missing Android web app meta tag');
});

test('legacy.js escapes stateText unconditionally to prevent XSS', () => {
  const code = fs.readFileSync(path.join(JS_DIR, 'legacy.js'), 'utf8');
  assert.ok(
    code.includes("'<div class=\"tile-state\">' + LD.escapeHtml(stateText) + '</div>'"),
    'stateText must always be escaped via LD.escapeHtml'
  );
  assert.equal(
    /media_player'\s*\?\s*stateText/.test(code),
    false,
    'media_player stateText must not bypass HTML escaping'
  );
});
