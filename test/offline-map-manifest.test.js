'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validateManifest } = require('../scripts/validate-offline-map-manifest');

const manifestPath = path.join(__dirname, '..', 'public', 'offline-map-manifest.json');

test('published catalog is valid and does not advertise nonexistent packages', () => {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.deepEqual(validateManifest(manifest), []);
  assert.equal(manifest.packages.length, 0);
});

test('rejects insecure URLs, missing checksums, and invalid bounds', () => {
  const manifest = {
    schemaVersion: 1,
    catalogVersion: 1,
    attribution: '© OpenStreetMap contributors',
    license: 'ODbL-1.0',
    tileArchiveFormat: 'pmtiles',
    packages: [{
      id: 'tehran',
      name: 'Tehran',
      regionCode: 'IR-07',
      status: 'available',
      url: 'http://example.test/tehran.pmtiles',
      sizeBytes: 123,
      sha256: 'not-a-checksum',
      bounds: [54, 40, 50, 35],
      format: 'pmtiles',
      version: '1'
    }]
  };
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('HTTPS')));
  assert.ok(errors.some((error) => error.includes('sha256')));
  assert.ok(errors.some((error) => error.includes('bounds')));
});

test('rejects duplicate package identifiers', () => {
  const base = {
    id: 'tehran', name: 'Tehran', regionCode: 'IR-07', status: 'available',
    url: 'https://maps.example.test/tehran.pmtiles', sizeBytes: 100,
    sha256: 'a'.repeat(64), bounds: [50, 35, 54, 37], format: 'pmtiles', version: '1'
  };
  const manifest = {
    schemaVersion: 1, catalogVersion: 1, attribution: '© OpenStreetMap contributors',
    license: 'ODbL-1.0', tileArchiveFormat: 'pmtiles',
    packages: [base, { ...base, name: 'Tehran duplicate' }]
  };
  assert.ok(validateManifest(manifest).some((error) => error.includes('unique')));
});
