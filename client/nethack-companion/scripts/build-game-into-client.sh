#!/bin/sh

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
CLIENT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
SOURCE_DIR=$(CDPATH= cd -- "$CLIENT_DIR/../.." && pwd)

case "$(uname -s)" in
  Darwin)
    GOOS_NAME=darwin
    HINT_FILE=hints/macOS.500
    ;;
  Linux)
    GOOS_NAME=linux
    HINT_FILE=hints/linux.500
    ;;
  *)
    echo "This helper currently supports macOS and Linux. Build the Windows NetHack distribution on Windows, then use ‘导入到客户端’." >&2
    exit 1
    ;;
esac

case "$(uname -m)" in
  arm64|aarch64) GOARCH_NAME=arm64 ;;
  x86_64|amd64) GOARCH_NAME=amd64 ;;
  *) GOARCH_NAME=$(uname -m) ;;
esac

TARGET_DIR="$CLIENT_DIR/game/$GOOS_NAME-$GOARCH_NAME/nethackdir"
STATE_BACKUP=$(mktemp -d "${TMPDIR:-/tmp}/nethack-client-state.XXXXXX")
STATE_RESTORED=0

restore_runtime_state() {
  if [ "$STATE_RESTORED" -eq 1 ]; then
    return
  fi
  if [ -d "$TARGET_DIR" ]; then
    for name in save bones perm record logfile xlogfile livelog; do
      if [ -e "$STATE_BACKUP/$name" ]; then
        cp -Rp "$STATE_BACKUP/$name" "$TARGET_DIR/"
      fi
    done
  fi
  STATE_RESTORED=1
}

cleanup() {
  restore_runtime_state
  rm -rf "$STATE_BACKUP"
}

trap cleanup EXIT HUP INT TERM

if [ -d "$TARGET_DIR" ]; then
  for name in save bones perm record logfile xlogfile livelog; do
    if [ -e "$TARGET_DIR/$name" ]; then
      cp -Rp "$TARGET_DIR/$name" "$STATE_BACKUP/"
    fi
  done
fi

echo "Building NetHack into $TARGET_DIR"
cd "$SOURCE_DIR/sys/unix"
sh setup.sh "$HINT_FILE"

cd "$SOURCE_DIR"
make clean
make fetch-Lua
make all HACKDIR="$TARGET_DIR" INSTDIR="$TARGET_DIR" VARDIR="$TARGET_DIR"
make install HACKDIR="$TARGET_DIR" INSTDIR="$TARGET_DIR" VARDIR="$TARGET_DIR" SHELLDIR=
restore_runtime_state

echo "NetHack runtime is ready: $TARGET_DIR"
