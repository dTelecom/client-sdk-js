#!/usr/bin/env bash
set -euo pipefail

[[ $# == 1 && -f "$1" ]]
archive=$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")
fixture=$(cd "$(dirname "$0")" && pwd -P)
expected_root=$(mktemp -d "${RUNNER_TEMP:-/private/tmp}/sdk.XXXXXXXX")
cd -P "$expected_root"
root=$(cd "$expected_root" && pwd -P)
[[ "$root" != / && "$root" != "$(cd "$HOME" && pwd -P)" && "$root" == "$(pwd -P)" ]]
printf '%s\n' '{"name":"sdk-types-consumer","version":"0.0.0","private":true,"type":"module"}' > package.json
cp "$fixture/consumer.ts" .
cp "$fixture/tsconfig.types.json" tsconfig.json
[[ -f package.json && ! -L package.json && ! -L node_modules && ! -L package-lock.json && ! -L yarn.lock ]]
[[ "$(npm prefix)" == "$root" && "$(npm root)" == "$root/node_modules" ]]
npm install --prefix "$root" --ignore-scripts --no-audit --no-fund --save-exact "$archive" \
  ts42@npm:typescript@4.2.4 ts47@npm:typescript@4.7.4 ts51@npm:typescript@5.1.3
[[ "$(npm prefix)" == "$root" && "$(npm root)" == "$root/node_modules" ]]

check_types() {
  local compiler=$1 resolution=$2 main_path=$3 worker_path=$4
  shift 4
  echo "Checking $compiler with $resolution resolution"
  node "node_modules/$compiler/bin/tsc" --moduleResolution "$resolution" "$@" --listFiles > files.log ||
    { cat files.log; exit 1; }
  grep -Fx "$root/node_modules/@dtelecom/livekit-client/dist/$main_path/index.d.ts" files.log
  grep -Fx "$root/node_modules/@dtelecom/livekit-client/dist/$worker_path/e2ee/worker/e2ee.worker.d.ts" files.log
}

# TS 4.2 lacks the WebRTC encoded frame types and support for typeof this.kind.
check_types ts42 node ts4.2/src ts4.2/src --skipLibCheck
check_types ts47 node ts4.2/src ts4.2/src
check_types ts51 node src src
# TS 4.7 uses exports for the root and typesVersions for the worker in Node16 mode.
check_types ts47 node16 src ts4.2/src --module node16
check_types ts51 node16 src src --module node16
