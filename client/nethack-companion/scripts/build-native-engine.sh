#!/bin/sh

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
CLIENT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
SOURCE_DIR=$(CDPATH= cd -- "$CLIENT_DIR/../.." && pwd)

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) TARGET=darwin-arm64 ;;
  Darwin-x86_64) TARGET=darwin-amd64 ;;
  Linux-aarch64) TARGET=linux-arm64 ;;
  Linux-x86_64) TARGET=linux-amd64 ;;
  *) echo "Unsupported native engine target: $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac

case "$(uname -s)" in
  Darwin) HINT_FILE=hints/macOS.500 ;;
  Linux) HINT_FILE=hints/linux.500 ;;
esac

OUTPUT_DIR="$CLIENT_DIR/engine/bin/$TARGET"
mkdir -p "$OUTPUT_DIR"

cd "$SOURCE_DIR/sys/unix"
sh setup.sh "$HINT_FILE"

cd "$SOURCE_DIR"
make clean
make WANT_LIBNH=1 HACKDIR=. INSTDIR=. VARDIR=. all

CC_BIN=cc
LINK_LIBS="-lm"
if [ "$(uname -s)" = Darwin ]; then
  LINK_LIBS="$LINK_LIBS -framework Foundation"
fi

# shellcheck disable=SC2086
$CC_BIN -std=c11 -O2 -I"$SOURCE_DIR/include" \
  "$CLIENT_DIR/engine/native/nhengine.c" "$SOURCE_DIR/src/libnh.a" \
  $LINK_LIBS -o "$OUTPUT_DIR/nhengine"

chmod 0755 "$OUTPUT_DIR/nhengine"
echo "Structured NetHack engine built: $OUTPUT_DIR/nhengine"
