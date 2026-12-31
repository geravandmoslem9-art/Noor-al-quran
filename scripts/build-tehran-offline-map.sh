#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK_DIR="${WORK_DIR:-$ROOT_DIR/.offline-map-build}"
OUTPUT_DIR="${OUTPUT_DIR:-$ROOT_DIR/dist/offline-maps}"
PBF_URL="https://download.geofabrik.de/asia/iran/iran-latest.osm.pbf"
PLANETILER_VERSION="0.12.0"
PLANETILER_SHA256="ac28bc89eeca0067519fcb98996a6b4ed662e1c0cd3afdb2952e7174c19f6352"
# Tehran metro pilot bounds: west,south,east,north.
BOUNDS="50.8,35.4,51.8,36.1"

for command in curl osmium java sha256sum python3; do
  command -v "$command" >/dev/null 2>&1 || {
    echo "Missing required command: $command" >&2
    exit 1
  }
done

mkdir -p "$WORK_DIR" "$OUTPUT_DIR"
PBF="$WORK_DIR/iran-latest.osm.pbf"
TEHRAN_PBF="$WORK_DIR/tehran-pilot.osm.pbf"
JAR="$WORK_DIR/planetiler.jar"
OUTPUT="$OUTPUT_DIR/tehran-pilot.pmtiles"

echo "Downloading public Geofabrik Iran extract..."
curl --fail --location --retry 3 --retry-delay 3 "$PBF_URL" -o "$PBF"

echo "Extracting Tehran pilot bounds with smart relation/way handling..."
osmium extract --bbox="$BOUNDS" --strategy=smart --output="$TEHRAN_PBF" "$PBF"

echo "Downloading pinned Planetiler $PLANETILER_VERSION..."
curl --fail --location --retry 3 \
  "https://github.com/onthegomap/planetiler/releases/download/v$PLANETILER_VERSION/planetiler.jar" \
  -o "$JAR"
echo "$PLANETILER_SHA256  $JAR" | sha256sum --check -

echo "Generating Tehran PMTiles (Persian, English, Arabic labels)..."
java -Xmx10g -jar "$JAR" \
  --osm-path="$TEHRAN_PBF" \
  --bounds="$BOUNDS" \
  --output="$OUTPUT" \
  --maxzoom=14 \
  --languages=fa,en,ar \
  --storage=mmap \
  --force

python3 - "$OUTPUT" "$OUTPUT_DIR/package-metadata.json" "$BOUNDS" "$PBF_URL" <<'PY'
import hashlib, json, os, sys
archive, metadata_path, bounds, source = sys.argv[1:]
with open(archive, "rb") as f:
    magic = f.read(7)
if magic != b"PMTiles":
    raise SystemExit("Output is not a PMTiles archive (invalid magic header).")
digest = hashlib.sha256()
with open(archive, "rb") as f:
    for chunk in iter(lambda: f.read(1024 * 1024), b""):
        digest.update(chunk)
west, south, east, north = [float(v) for v in bounds.split(",")]
metadata = {
    "id": "tehran-pilot",
    "name": "تهران و پیرامون (بسته آزمایشی)",
    "regionCode": "IR-07-TEHRAN-PILOT",
    "version": os.environ.get("GITHUB_RUN_ID", "local"),
    "format": "pmtiles",
    "sizeBytes": os.path.getsize(archive),
    "sha256": digest.hexdigest(),
    "bounds": [west, south, east, north],
    "source": source,
    "sourceLicense": "ODbL-1.0",
    "attribution": "© OpenStreetMap contributors",
    "planetilerVersion": "0.12.0",
    "status": "built-not-published"
}
with open(metadata_path, "w", encoding="utf-8") as f:
    json.dump(metadata, f, ensure_ascii=False, indent=2)
    f.write("\n")
print(json.dumps(metadata, ensure_ascii=False, indent=2))
PY

echo "Build complete: $OUTPUT"
