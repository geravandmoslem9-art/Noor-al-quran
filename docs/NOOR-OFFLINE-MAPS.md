# Noor offline maps: package architecture

## Current state

The navigation page currently renders the online basemap with Leaflet. The route endpoint still calls the hosted Valhalla service. Saved route geometry and maneuver text are a separate feature: they do not provide an offline basemap or offline route calculation.

The catalog at `public/offline-map-manifest.json` is deliberately empty until real, tested map archives are generated and hosted. The application must never present a planned region as downloadable.

## Package contract

The versioned JSON catalog uses schema version 1. Each published package must contain:

- a unique lowercase `id`, display `name`, and `regionCode`;
- `status: "available"` only after the archive is uploaded and verified;
- an HTTPS `url`, exact `sizeBytes`, and lowercase SHA-256 digest;
- `bounds` in `[west, south, east, north]` order;
- `format: "pmtiles"` and a package `version`.

Validate changes before publishing:

```sh
npm run validate:offline-maps
npm test
```

The catalog validator prevents incomplete or insecure entries from being advertised. It does not generate map data or prove that a remote archive is reachable.

## Data production and licensing

1. Obtain a dated OpenStreetMap regional extract (start with Tehran province as a pilot, then add provinces and a national Iran package).
2. Keep the extract date, source URL, processing version, and ODbL attribution with the build artifacts.
3. Generate vector tiles in PMTiles format with a reproducible, pinned toolchain (for example Planetiler and an appropriate OpenStreetMap profile).
4. Validate archive readability, geographic bounds, zoom coverage, representative labels/roads, file size, and SHA-256.
5. Upload immutable, versioned archives to object storage/CDN. Only then add their HTTPS URLs and verified checksums to the public catalog.
6. Expand beyond Iran by adding region packages using the same contract; do not make a single worldwide download mandatory.

OpenStreetMap data is distributed under ODbL. Preserve attribution and review share-alike obligations for the derived database and distribution model. Public raster tile servers are not a bulk-download source; do not prefetch their tiles.

## Client implementation sequence

1. Add a MapLibre renderer and PMTiles protocol integration behind a feature flag; retain the existing Leaflet path until parity and mobile performance are verified.
2. Fetch the small catalog online and show only packages whose status is `available`.
3. Download archives with visible progress, cancellation, retry/resume where supported, free-space checks, checksum verification, and atomic activation. Store large files in a suitable persistent browser store (prefer OPFS where supported, with a tested fallback); do not rely on the service worker cache for multi-gigabyte archives.
4. Register the locally stored PMTiles archive with the renderer and make the offline state explicit in the UI.
5. Test airplane mode, app restart, storage eviction behavior, low-space errors, corrupt downloads, and package upgrades on Android Chrome/PWA.

## Offline routing is a separate deliverable

PMTiles contains renderable map tiles; it is not a routing graph. Offline turn-by-turn routing needs a compatible local routing engine and graph data, such as a device-side Valhalla build with graph tiles generated from the same regional extract. Evaluate Android packaging/storage limits before selecting the native bridge or embedded runtime. Until that work is complete, the UI must state that new route calculations require connectivity even when a basemap package is installed.

## Initial rollout

- Pilot: Tehran province map package and offline map rendering.
- Iran: province-level packages first, followed by an optional nationwide package after size/performance measurements.
- Global: country/region packages on demand.
- Routing: separate pilot for offline route calculation after map rendering and package storage are stable.

No downloadable map package is published by this foundation change.
