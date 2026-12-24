#!/usr/bin/env bash
# Installs the packed library in a clean project for each supported combination, loads it as CommonJS and as an ES
# module, checks its types and serves the contract with it. Needs .contract (run.sh compiles it) and a tarball.
# Usage: compat.sh <tarball> <work directory> [port] [combination...]
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
tarball=$(realpath "$1"); work=$2; port=${3:-18224}; shift $(( $# < 3 ? $# : 3 ))
export HOMOLOGATION_DIR=${HOMOLOGATION_DIR:-$root/../../.argens-homologation}
declare -A orm=([6-11]=6 [7-11]=7 [7-12]=7) nest=([6-11]=11 [7-11]=11 [7-12]=12)
failed=0
for name in ${*:-6-11 7-11 7-12}; do
  dir=$work/$name
  rm -rf "${dir:?}"; mkdir -p "$dir"; cd "$dir"
  echo '{"name":"compat","private":true,"type":"module"}' > package.json
  m=${orm[$name]}; n=${nest[$name]}
  npm install --no-audit --no-fund --loglevel=error "$tarball" @mikro-orm/{core,postgresql,mysql,mssql}@^$m @mikro-orm/nestjs@^$m \
    @nestjs/{common,core,platform-express}@^$n reflect-metadata@^0.2 rxjs@^7.8 exceljs@^4.4.0 pdfkit typescript@^5.8 @types/node@^24
  echo "== $name: $(node -p "['@mikro-orm/core','@mikro-orm/nestjs','@nestjs/core'].map(n=>n+' '+JSON.parse(require('fs').readFileSync('node_modules/'+n+'/package.json')).version).join(', ')")"
  cp -r "$root/.contract" app
  cat > cjs.cjs <<'J'
const lib = require('@charlietyn/nest-rest-generic-mikroorm');
if (typeof lib.BaseService !== 'function' || !require.resolve('@charlietyn/nest-rest-generic-mikroorm').includes('/cjs/')) process.exit(1);
console.log('commonjs ok', Object.keys(lib).length);
J
  cat > esm.mjs <<'J'
import * as lib from '@charlietyn/nest-rest-generic-mikroorm';
if (typeof lib.BaseService !== 'function' || !import.meta.resolve('@charlietyn/nest-rest-generic-mikroorm').includes('/esm/')) process.exit(1);
console.log('esm ok', Object.keys(lib).length);
J
  cat > types.ts <<'J'
import { EntitySchema } from '@mikro-orm/core';
import { BaseService, GenericRestModule, RestController, type CoreRuntime } from '@charlietyn/nest-rest-generic-mikroorm';
class Tag { id!: number; name!: string }
export const schema = new EntitySchema<Tag>({ class: Tag, properties: { id: { type: 'integer', primary: true }, name: { type: 'string' } } });
export class Tags extends BaseService<Tag> { constructor(runtime: CoreRuntime) { super(runtime, Tag); } }
export class TagsController extends RestController { constructor(service: Tags) { super(service); } }
export const module = GenericRestModule.forRoot({ connections: ['main'], config: { cache: { enabled: true } } });
J
  node cjs.cjs && node esm.mjs || failed=1
  node_modules/.bin/tsc --noEmit --strict --skipLibCheck --module nodenext --target es2022 --experimentalDecorators types.ts && echo "types ok" || failed=1
  node app/server.js postgres "$port" > server.log 2>&1 & server=$!
  for _ in $(seq 150); do grep -q '^ready' server.log && break; kill -0 $server 2>/dev/null || break; sleep 0.2; done
  if grep -q '^ready' server.log; then
    node "$HOMOLOGATION_DIR/contract/run.mjs" --base-url "http://127.0.0.1:$port" --reset-cmd "curl -sf http://127.0.0.1:$((port + 1))/" \
      --target candidate --check --results "$HOMOLOGATION_DIR/contract/results/mikroorm-compat-$name.json" > contract.log 2>&1 || true
    grep '^check' contract.log || { tail -5 contract.log; failed=1; }
  else tail -20 server.log; failed=1; fi
  kill $server 2>/dev/null || true; wait $server 2>/dev/null || true
done
exit $failed
