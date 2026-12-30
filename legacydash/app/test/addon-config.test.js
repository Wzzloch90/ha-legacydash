'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const ADDON_DIR = path.join(__dirname, '..', '..');
const REPO_DIR = path.join(ADDON_DIR, '..');

function loadYaml(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return yaml.load(raw);
}

test('all YAML manifests parse cleanly', () => {
  const files = [
    path.join(REPO_DIR, 'repository.yaml'),
    path.join(REPO_DIR, 'docker-compose.yml'),
    path.join(ADDON_DIR, 'config.yaml'),
    path.join(ADDON_DIR, 'build.yaml'),
    path.join(ADDON_DIR, 'translations', 'de.yaml'),
    path.join(ADDON_DIR, 'translations', 'en.yaml'),
  ];
  for (const f of files) {
    assert.ok(fs.existsSync(f), `Missing ${f}`);
    const parsed = loadYaml(f);
    assert.equal(typeof parsed, 'object', `${f} did not parse to object`);
  }
});

test('config.yaml options match schema and both translations', () => {
  const cfg = loadYaml(path.join(ADDON_DIR, 'config.yaml'));
  const de = loadYaml(path.join(ADDON_DIR, 'translations', 'de.yaml'));
  const en = loadYaml(path.join(ADDON_DIR, 'translations', 'en.yaml'));

  assert.equal(cfg.image, undefined, 'config.yaml must not hardcode image so HA builds locally');
  assert.ok(Array.isArray(cfg.arch) && cfg.arch.includes('amd64') && cfg.arch.includes('aarch64'));
  assert.equal(cfg.ingress, true);
  assert.equal(cfg.ingress_port, 8099);
  assert.equal(cfg.ports['8099/tcp'], 8099);

  const optionKeys = Object.keys(cfg.options);
  assert.ok(optionKeys.length > 0);
  for (const key of optionKeys) {
    assert.ok(key in cfg.schema, `Option "${key}" missing from schema`);
    assert.ok(de.configuration && key in de.configuration, `Option "${key}" missing from translations/de.yaml`);
    assert.ok(en.configuration && key in en.configuration, `Option "${key}" missing from translations/en.yaml`);
  }
});

test('run.sh uses pure LF line endings and valid shebang', () => {
  const buf = fs.readFileSync(path.join(ADDON_DIR, 'run.sh'));
  assert.equal(buf.includes(0x0d), false, 'run.sh must not contain CR (CRLF) bytes');
  const text = buf.toString('utf8');
  assert.ok(text.startsWith('#!/usr/bin/env bash\n') || text.startsWith('#!/bin/sh\n'));
});

test('icon.png and logo.png exist and are valid PNGs', () => {
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const name of ['icon.png', 'logo.png']) {
    const buf = fs.readFileSync(path.join(ADDON_DIR, name));
    assert.ok(buf.length > 100, `${name} seems too small`);
    assert.equal(buf.subarray(0, 8).equals(pngSig), true, `${name} is not a valid PNG`);
  }
});

test('repository contains no personal hostnames, IPs, or dashboard names', () => {
  const forbidden = [/rinn/i, /homeassistant\.home/i, /192\.168\./];
  const ignoreDirs = new Set(['node_modules', '.git', 'data']);
  const textExts = new Set(['.md', '.yaml', '.yml', '.json', '.js', '.css', '.html', '.sh']);

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (ignoreDirs.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (
        entry.name === 'Dockerfile' ||
        textExts.has(path.extname(entry.name).toLowerCase())
      ) {
        if (entry.name === 'package-lock.json') continue;
        // Skip self-reference inside this test file
        if (path.resolve(full) === path.resolve(__filename)) continue;
        const content = fs.readFileSync(full, 'utf8');
        for (const re of forbidden) {
          assert.equal(
            re.test(content),
            false,
            `Personal reference matching ${re} found in ${path.relative(REPO_DIR, full)}`
          );
        }
      }
    }
  }

  walk(REPO_DIR);
});
