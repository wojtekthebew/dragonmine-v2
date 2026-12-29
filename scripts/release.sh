#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: ./scripts/release.sh <tag>   (e.g. ./scripts/release.sh v2.0-m2)" >&2
  exit 1
fi

TAG="$1"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_ZIP="/home/antigravity/dragonmine-v2-${TAG}-source.zip"

if [[ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]]; then
  echo "ERROR: Working tree is dirty. Commit or stash changes before releasing." >&2
  exit 1
fi

echo "==> Running DragonMine v2 verification suite..."
node "$REPO_ROOT/tests/verify.js"

if git -C "$REPO_ROOT" rev-parse "$TAG" >/dev/null 2>&1; then
  echo "==> Tag $TAG already exists; archiving existing tag."
else
  git -C "$REPO_ROOT" tag -a "$TAG" -m "DragonMine v2 $TAG release"
  echo "==> Created tag $TAG."
fi

rm -f "$OUT_ZIP"
git -C "$REPO_ROOT" archive --format=zip --output="$OUT_ZIP" "$TAG"

echo "==> Verifying zip integrity & exclusions..."
unzip -t "$OUT_ZIP" | tail -n 2
if unzip -Z1 "$OUT_ZIP" | grep -iE '\.(jks|keystore|p12|pem|apk|aab|idsig|zip)$'; then
  echo "ERROR: Forbidden file found in $OUT_ZIP!" >&2
  exit 1
fi

echo "==> Done: $OUT_ZIP"
ls -lh "$OUT_ZIP"
