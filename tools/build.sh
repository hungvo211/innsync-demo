#!/bin/sh
# Builds index.html (Vietnamese + English, switchable in-app) from src/app.html
set -e
cd "$(dirname "$0")/.."
python3 tools/i18n/build_en.py
python3 tools/i18n/build_combined.py src/app.html .build-en.html index.html .build-x.json
rm -f .build-en.html .build-x.json
