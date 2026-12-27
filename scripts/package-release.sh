#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_root"

npm run lint
npm run build

plugin_id="$(node -p 'JSON.parse(require("node:fs").readFileSync("manifest.json", "utf8")).id')"
version="$(node -p 'JSON.parse(require("node:fs").readFileSync("manifest.json", "utf8")).version')"
minimum_app_version="$(node -p 'JSON.parse(require("node:fs").readFileSync("manifest.json", "utf8")).minAppVersion')"

if [[ "$plugin_id" != "margin-annotator" ]]; then
  printf 'Unexpected plugin ID: %s\n' "$plugin_id" >&2
  exit 1
fi

if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  printf 'Version must use x.y.z format: %s\n' "$version" >&2
  exit 1
fi

node - "$version" "$minimum_app_version" <<'NODE'
const fs = require('node:fs');
const [version, minimum] = process.argv.slice(2);
for (const file of ['package.json', 'package-lock.json']) {
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (pkg.version !== version || (pkg.packages && pkg.packages[''].version !== version)) {
    throw new Error(file + ' must match manifest version ' + version);
  }
}
const versions = JSON.parse(fs.readFileSync('versions.json', 'utf8'));
if (versions[version] !== minimum) {
  throw new Error(`versions.json must map ${version} to ${minimum}`);
}
NODE

release_dir="dist/$plugin_id"
mkdir -p "$release_dir"
cp main.js manifest.json styles.css "$release_dir/"
(
  cd dist
  zip -q -X -r "$plugin_id-$version.zip" "$plugin_id"
)

printf 'Release assets are ready in %s and dist/%s-%s.zip\n' \
  "$release_dir" "$plugin_id" "$version"
