#!/usr/bin/env bash
# Runs the Playwright end-to-end suite against a running production preview.
#   npm run build && npx vite preview --port 4173 --strictPort &
#   QA_BASE=http://127.0.0.1:4173/architect-ide/ ./tests/e2e/run_all.sh
set -u
cd "$(dirname "$0")"
export QA_BASE="${QA_BASE:-http://127.0.0.1:4173/architect-ide/}"
status=0
for suite in r1_smoke.py r2_features.py r3_r.py; do
  echo "=== $suite ==="
  python3 "$suite" || status=1
done
exit "$status"
