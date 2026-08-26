#!/bin/bash

# Exit on error
set -e

ZIP_NAME="trickletype.zip"

echo "Creating extension build zip file..."

# Remove old zip if exists
if [ -f "$ZIP_NAME" ]; then
  rm "$ZIP_NAME"
fi

# Zip only the required files and folders for Chrome Web Store submission
zip -r "$ZIP_NAME" \
  manifest.json \
  background.js \
  content.js \
  sidepanel.html \
  sidepanel.js \
  sidepanel.css \
  onboarding.html \
  onboarding.js \
  onboarding.css \
  fonts/Inter-latin.woff2 \
  icons/icon16.png \
  icons/icon48.png \
  icons/icon128.png

echo "Success! Created $ZIP_NAME ready for Chrome Web Store submission."
ls -lh "$ZIP_NAME"
