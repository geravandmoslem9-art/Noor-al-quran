# Noor offline maps: package architecture

## Current application state

The navigation page currently renders the online basemap with Leaflet. The route endpoint still calls the hosted Valhalla service. Saved route geometry and maneuver text are a separate feature: they do not provide an offline basemap or offline route calculation.

The catalog at `public/offline-map-manifest.json` is deliberately empty until real, tested map archives are generated, hosted, and verified. The application must never present a planned region as downloadable.

## Tehran pilot build

A reproducible, manually triggered GitHub Actions workflow builds a first Tehran metropolitan PMTiles pilot:

- Workflow: `.github/workflows/build-tehran-offline-map.yml`
- Build script: `scripts/build-tehran-offline-map.sh`
- Source: public daily Geofabrik Iran OSM PBF extract
- Pilot bounds: west 50.8, south 35.4, east 51.8, north 36.1
- Extract strategy: Osmium smart strategy to retain complete ways and relevant relations
- Tile builder: Planetiler v0.12.0, pinned JAR SHA-256
- Output: PMTiles, zoom levels up to 14, Persian/English/Arabic labels
- Artifact: `tehran-pilot.pmtiles` and `package-metadata.json`, retained for 14 days

Run it from GitHub Actions using **Build Tehran offline map package → Run workflow**. The job downloads the current Iran extract, clips the pilot area, generates the archive, verifies its PMTiles magic header, computes SHA-256, and uploads a build artifact.

This is a pilot bounding box, not the administrative boundary of Tehran province. It is not yet a public download and is not added to the app catalog. A successful CI build still needs inspection in a PMTiles viewer and on an Android device before publication.

Local prerequisites: Java 25, `osmium-tool`, curl, sha256sum, and Python 3. Run:

```sh
bash scripts/build-tehran-offline-map.sh
```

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

OpenStreetMap data is distributed under ODbL. Preserve attribution and review share-alike obligations for the derived database and distribution model. The Geofabrik public extract omits contributor personal metadata. Keep the extract date, source URL, processing version, and ODbL attribution with the build artifacts.

Public raster tile servers are not a bulk-download source; do not prefetch their tiles.

## Client implementation sequence

1. Inspect the generated Tehran PMTiles archive for readable vector layers, labels, roads, coverage gaps, and file size.
2. Add a MapLibre renderer and PMTiles protocol integration behind a feature flag; retain the existing Leaflet path until parity and mobile performance are verified.
3. Fetch the small catalog online and show only packages whose status is `available`.
4. Download archives with visible progress, cancellation, retry/resume where supported, free-space checks, checksum verification, and atomic activation. Store large files in a suitable persistent browser store (prefer OPFS where supported, with a tested fallback); do not rely on the service worker cache for multi-gigabyte archives.
5. Register the locally stored PMTiles archive with the renderer and make the offline state explicit in the UI.
6. Test airplane mode, app restart, storage eviction behavior, low-space errors, corrupt downloads, and package upgrades on Android Chrome/PWA.

## Offline routing is a separate deliverable

PMTiles contains renderable map tiles; it is not a routing graph. Offline turn-by-turn routing needs a compatible local routing engine and graph data, such as a device-side Valhalla build with graph tiles generated from the same regional extract. Evaluate Android packaging/storage limits before selecting the native bridge or embedded runtime. Until that work is complete, the UI must state that new route calculations require connectivity even when a basemap package is installed.

## Rollout

- Pilot: Tehran metropolitan bounding-box package.
- Iran: province-level packages first, followed by an optional nationwide package after size/performance measurements.
- Global: country/region packages on demand.
- Routing: separate pilot for offline route calculation after map rendering and package storage are stable.

No downloadable map package is published by this foundation change.
