#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
npm ci
npm test
npm run build
npx cap sync android
cd android
./gradlew :app:assembleDebug
printf '\nAPK: android/app/build/outputs/apk/debug/app-debug.apk\n'
