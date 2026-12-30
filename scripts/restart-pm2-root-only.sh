#!/usr/bin/env bash
# Restart skyvolt-app on port 6001 (run as root). Uses existing .next-deploy-live build.
# Usage: su - root -c 'SKIP_BUILD=1 bash /opt/skyvolt-app/scripts/deploy-restart-root.sh'
set -euo pipefail
export SKIP_BUILD=1
exec bash /opt/skyvolt-app/scripts/deploy-restart-root.sh
