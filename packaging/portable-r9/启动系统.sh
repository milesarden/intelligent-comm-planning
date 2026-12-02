#!/usr/bin/env bash
set -euo pipefail

ROOT=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
PYTHON="$ROOT/runtime/python/bin/python3.12"

if [[ ! -x "$PYTHON" || ! -d "$ROOT/runtime/site-packages" || ! -f "$ROOT/launcher.py" ]]; then
  printf '%s\n' '程序目录或配套 Linux Python 不完整，请重新核对完整离线包。' >&2
  exit 1
fi

unset PYTHONHOME PYTHONSTARTUP
export PYTHONPATH="$ROOT/runtime/site-packages"
export PYTHONNOUSERSITE=1
export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8
export PYTHONDONTWRITEBYTECODE=1

cd -- "$ROOT"
exec "$PYTHON" -s -B "$ROOT/launcher.py" start "$@"
