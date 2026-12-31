'use strict';

const fs = require('node:fs');
const path = require('node:path');

function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['Manifest must be a JSON object.'];
  }
  if (manifest.schemaVersion !== 1) errors.push('schemaVersion must be 1.');
  if (!Number.isInteger(manifest.catalogVersion) || manifest.catalogVersion < 1) {
    errors.push('catalogVersion must be a positive integer.');
  }
  if (typeof manifest.attribution !== 'string' || !manifest.attribution.trim()) {
    errors.push('attribution is required.');
  }
  if (manifest.license !== 'ODbL-1.0') errors.push('license must identify ODbL-1.0.');
  if (manifest.tileArchiveFormat !== 'pmtiles') errors.push('tileArchiveFormat must be pmtiles.');
  if (!Array.isArray(manifest.packages)) {
    errors.push('packages must be an array.');
    return errors;
  }

  const ids = new Set();
  for (const [index, item] of manifest.packages.entries()) {
    const prefix = 'packages[' + index + ']';
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(prefix + ' must be an object.');
      continue;
    }
    if (typeof item.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.id)) {
      errors.push(prefix + '.id must be a lowercase slug.');
    } else if (ids.has(item.id)) {
      errors.push(prefix + '.id must be unique.');
    } else {
      ids.add(item.id);
    }
    if (typeof item.name !== 'string' || !item.name.trim()) errors.push(prefix + '.name is required.');
    if (typeof item.regionCode !== 'string' || !item.regionCode.trim()) errors.push(prefix + '.regionCode is required.');
    if (item.status !== 'available') errors.push(prefix + '.status must be available; unpublished packages must not be listed.');
    if (typeof item.url !== 'string') {
      errors.push(prefix + '.url must be an HTTPS URL.');
    } else {
      try {
        if (new URL(item.url).protocol !== 'https:') errors.push(prefix + '.url must use HTTPS.');
      } catch {
        errors.push(prefix + '.url must be a valid HTTPS URL.');
      }
    }
    if (!Number.isSafeInteger(item.sizeBytes) || item.sizeBytes <= 0) {
      errors.push(prefix + '.sizeBytes must be a positive safe integer.');
    }
    if (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)) {
      errors.push(prefix + '.sha256 must be a lowercase 64-character SHA-256 digest.');
    }
    if (!Array.isArray(item.bounds) || item.bounds.length !== 4 ||
        !item.bounds.every(Number.isFinite) ||
        item.bounds[0] < -180 || item.bounds[0] > 180 ||
        item.bounds[2] < -180 || item.bounds[2] > 180 ||
        item.bounds[1] < -90 || item.bounds[1] > 90 ||
        item.bounds[3] < -90 || item.bounds[3] > 90 ||
        item.bounds[0] >= item.bounds[2] || item.bounds[1] >= item.bounds[3]) {
      errors.push(prefix + '.bounds must be [west, south, east, north] geographic coordinates.');
    }
    if (item.format !== 'pmtiles') errors.push(prefix + '.format must be pmtiles.');
    if (typeof item.version !== 'string' || !item.version.trim()) errors.push(prefix + '.version is required.');
  }
  return errors;
}

if (require.main === module) {
  const manifestPath = path.resolve(process.argv[2] || 'public/offline-map-manifest.json');
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const errors = validateManifest(manifest);
    if (errors.length) {
      process.stderr.write(errors.map((error) => '- ' + error).join('\n') + '\n');
      process.exitCode = 1;
    } else {
      process.stdout.write('Offline map manifest is valid (' + manifest.packages.length + ' published package(s)).\n');
    }
  } catch (error) {
    process.stderr.write('Could not read/parse manifest: ' + error.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = { validateManifest };
