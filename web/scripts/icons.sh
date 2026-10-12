#!/usr/bin/env bash
# Renders the app icons in public/icons from the SVG sources (needs ImageMagick).
set -euo pipefail
cd "$(dirname "$0")/../public/icons"
render() { convert -background none -density 384 "$1" -resize "$2x$2" -depth 8 "$3"; }
render icon.svg 192 icon-192.png
render icon.svg 512 icon-512.png
render maskable.svg 512 maskable-512.png
render maskable.svg 180 apple-touch-icon.png
