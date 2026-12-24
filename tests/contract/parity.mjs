// Writes docs/PARITY_MATRIX.md from the results of the contract runs, and from nothing else.
// Usage: node tests/contract/parity.mjs [folder of mikroorm-<database>.json]
import { readFileSync, writeFileSync } from 'node:fs';

const folder = process.argv[2] ?? '../../.argens-homologation/contract/results';
const DATABASES = [['postgres', 'PostgreSQL'], ['mysql', 'MySQL'], ['mssql', 'SQL Server']];
const runs = DATABASES.map(([id]) => JSON.parse(readFileSync(`${folder}/mikroorm-${id}.json`, 'utf8')).results);
const reference = new Map(runs[0].map((result) => [result.id, result]));

/** Why a server answers otherwise. A case without a reason is shown as unexplained. */
const REASONS = [
  [/^orderby\./, 'The server sorts NULL first when ascending; PostgreSQL sorts it last'],
  [/^filter\.oper\.like$/, 'The default collation ignores case'],
  [/^(aggregate|relation\.aggregate)\./, 'The server gives averages another scale; the number is the same'],
  [/regexp$/, 'SQL Server 2022 has no regular expressions', 'mssql'],
  [/^crud\.show\.id-overflow$/, 'The server compares a number beyond the column range; no row has it'],
  [/^error\.malformed\.nul-byte$/, 'The server stores a NUL character, and D22 keeps its 200'],
  [/^export\.excel\.products$/, 'JSON is stored as text, with its keys as written; jsonb reorders them', 'mssql'],
];
const reasonOf = (id, database) =>
  REASONS.find(([pattern, , only]) => pattern.test(id) && (!only || only === database))?.[1] ?? '**Unexplained**';

const failed = ({ verdict }) => verdict === 'fail';
/** Only the native code of the server's error differs. */
const codeOnly = ({ differences }) => differences.length > 0 && differences.every((line) => /\.error\.code: /.test(line));
const cell = (results) => {
  const count = (verdict) => results.filter((result) => result.verdict === verdict).length;
  const parts = [`${count('pass') + count('matches-golden')} equal`];
  if (count('expected-difference')) parts.push(`${count('expected-difference')} decided`);
  if (count('fail')) parts.push(`**${count('fail')} differ**`);
  return parts.join(', ');
};
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');
const escape = (line) => line.replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 160);

const features = [...new Set(runs[0].map(({ feature }) => feature))].sort();
const totals = runs.map((results) => cell(results));
const open = runs[0].filter(failed);
const own = (results) => results.filter((result) => failed(result) && !failed(reference.get(result.id)));

const lines = [
  '# Parity with `rest-generic-class`',
  '',
  'Written by `node tests/contract/parity.mjs` from executed runs of the shared contract: requests recorded on the',
  'Laravel application and repeated here against real databases. Do not edit it by hand.',
  '',
  '- **equal**: the answer is the recorded one.',
  '- **decided**: it differs as a numbered decision says; the case holds the answer expected instead.',
  '- **differ**: neither. Every one is listed below the table.',
  '',
  table(['Feature', ...DATABASES.map(([, name]) => name)], [
    ...features.map((feature) => [`\`${feature}\``, ...runs.map((results) => cell(results.filter((result) => result.feature === feature)))]),
    ['**Total**', ...totals],
  ]),
  '',
  '## PostgreSQL, the reference: cases that differ',
  '',
  open.length
    ? table(['Case', 'First difference'], open.map(({ id, differences }) => [`\`${id}\``, escape(differences[0] ?? '')]))
    : 'None.',
  ...DATABASES.slice(1).flatMap(([database, name], index) => {
    const results = own(runs[index + 1]);
    const codes = results.filter(codeOnly);
    const others = results.filter((result) => !codeOnly(result));
    return [
      '',
      `## ${name}: what differs only there`,
      '',
      `${codes.length} cases differ only in \`error.code\`, which is the server's own. The rest:`,
      '',
      others.length
        ? table(['Case', 'First difference', 'Reason'], others.map(({ id, differences }) => [`\`${id}\``, escape(differences[0] ?? ''), reasonOf(id, database)]))
        : 'None.',
    ];
  }),
  '',
  'The reasons are in [INTENTIONAL_DIFFERENCES.md](INTENTIONAL_DIFFERENCES.md).',
  '',
];
writeFileSync('docs/PARITY_MATRIX.md', lines.join('\n'));
console.log(DATABASES.map(([, name], index) => `${name}: ${totals[index]}`).join('\n'));
