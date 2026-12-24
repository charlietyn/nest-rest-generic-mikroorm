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
  m=${orm[$name]}; n=${nest[$name]}
  # The overrides of the README. The drivers of MikroORM 7 need none.
  drivers=; [ "$m" != 6 ] || drivers=',"@mikro-orm/mysql":{"mysql2":"3.25.0"},"@mikro-orm/mssql":{"tedious":"20.6.0"}'
  echo '{"name":"compat","private":true,"type":"module","overrides":{"exceljs":{"unzipper":"0.12.5","uuid":"11.1.1"}'"$drivers"'}}' > package.json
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
  npm audit > audit.log 2>&1 && echo "audit ok: $(tail -1 audit.log)" || { cat audit.log; failed=1; }
  # What exceljs uses the replaced packages for: writing (uuid) and reading a stream (unzipper).
  cat > excel.mjs <<'J'
import ExcelJS from 'exceljs';
const book = new ExcelJS.Workbook();
const sheet = book.addWorksheet('s');
sheet.addRow(['a', 1]);
sheet.addConditionalFormatting({ ref: 'B1', rules: [{ type: 'dataBar', priority: 1, cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: 'FF00FF00' } }] });
await book.xlsx.writeFile('book.xlsx');
const rows = [];
for await (const page of new ExcelJS.stream.xlsx.WorkbookReader('book.xlsx')) for await (const row of page) rows.push(row.values.slice(1));
if (JSON.stringify(rows) !== '[["a",1]]') throw new Error(JSON.stringify(rows));
console.log('exceljs ok');
J
  node excel.mjs || failed=1
  for database in ${COMPAT_DATABASES:-postgres mysql mssql}; do
    node app/server.js "$database" "$port" > "server-$database.log" 2>&1 & server=$!
    for _ in $(seq 150); do grep -q '^ready' "server-$database.log" && break; kill -0 $server 2>/dev/null || break; sleep 0.2; done
    if grep -q '^ready' "server-$database.log"; then
      results=$HOMOLOGATION_DIR/contract/results/mikroorm-compat-$name-$database.json
      node "$HOMOLOGATION_DIR/contract/run.mjs" --base-url "http://127.0.0.1:$port" --reset-cmd "curl -sf http://127.0.0.1:$((port + 1))/" \
        --target candidate --check --results "$results" > "contract-$database.log" 2>&1 || true
      echo "$database $(grep '^check' "contract-$database.log" || echo 'did not finish')"
      # The same cases must fail as in the run of run.sh, with the same differences.
      node --input-type=module - "$results" "$HOMOLOGATION_DIR/contract/results/mikroorm-$database.json" <<'J' || failed=1
import { readFileSync } from 'node:fs';
const [mine, reference] = process.argv.slice(2).map((path) =>
  new Map(JSON.parse(readFileSync(path, 'utf8')).results.map((r) => [r.id, r.verdict === 'fail' ? JSON.stringify(r.differences) : 'ok'])));
const other = [...reference].filter(([id, result]) => mine.get(id) !== result).map(([id]) => id);
if (other.length || mine.size !== reference.size) { console.log('  not as the reference run:', other.join(', ')); process.exit(1); }
console.log('  same as the reference run');
J
    else tail -20 "server-$database.log"; failed=1; fi
    kill $server 2>/dev/null || true; wait $server 2>/dev/null || true
  done
done
exit $failed
