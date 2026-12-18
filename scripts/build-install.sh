#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ANDROID_DIR="${APP_DIR}/android"
APK_PATH="${ANDROID_DIR}/app/build/outputs/apk/release/app-release.apk"
APP_PACKAGE="com.rinol.quickmess"
MIN_AVAIL_MB=1200

export ANDROID_HOME="/home/rinolj/Android/Sdk"
export JAVA_HOME="/usr/lib/jvm/java-17-openjdk-amd64"
export NODE_ENV="production"

if [[ ! -d "${JAVA_HOME}" ]]; then
  echo "Error: JAVA_HOME not found at ${JAVA_HOME}" >&2
  exit 1
fi

if [[ ! -d "${ANDROID_HOME}" ]]; then
  echo "Error: ANDROID_HOME not found at ${ANDROID_HOME}" >&2
  exit 1
fi

avail_mb="$(free -m | awk '/^Mem:/ {print $7}')"
if [[ -z "${avail_mb}" ]]; then
  echo "Warning: Could not determine available RAM via free -m; aborting for safety." >&2
  exit 1
fi

if (( avail_mb < MIN_AVAIL_MB )); then
  echo "Warning: Only ${avail_mb} MB RAM available (minimum required: ${MIN_AVAIL_MB} MB)." >&2
  echo "Please free some RAM before running the release build to avoid swap thrashing." >&2
  exit 1
fi

echo "Available RAM: ${avail_mb} MB — starting low-RAM release build..."
cd "${ANDROID_DIR}"
./gradlew assembleRelease --no-daemon --max-workers=1

if [[ ! -f "${APK_PATH}" ]]; then
  echo "Error: Expected APK not found at ${APK_PATH}" >&2
  exit 1
fi

echo "Build complete: ${APK_PATH}"

if command -v adb >/dev/null 2>&1; then
  device_serial="$(adb devices | awk 'NR>1 && $2=="device" {print $1; exit}')"
  if [[ -n "${device_serial}" ]]; then
    echo "Installing APK on device ${device_serial}..."
    adb -s "${device_serial}" install -r "${APK_PATH}"
    echo "Launching ${APP_PACKAGE}..."
    adb -s "${device_serial}" shell monkey -p "${APP_PACKAGE}" -c android.intent.category.LAUNCHER 1 >/dev/null
    echo "Done! ${APP_PACKAGE} is running on ${device_serial}."
  else
    echo "No Android device connected via adb. Skipping install."
  fi
else
  echo "adb not found in PATH. Skipping install."
fi
