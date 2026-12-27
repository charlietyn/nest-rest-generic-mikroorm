# Verification

CI (`.github/workflows/ci.yml`) is the record: every push builds, lints, typechecks and tests the package.

| Job | Engine of the tests | What runs |
|---|---|---|
| Linux, Node.js 24 and 26 × NestJS 11 and 12 | PostgreSQL 16 | build, lint (NestJS 12), typecheck, `npm test` |
| Windows, Node.js 24 | SQLite | build, typecheck, `npm test` |

## The suites

| Folder | What it checks | Database |
|---|---|---|
| `tests/unit` | Parsing of the request | none |
| `tests/package` | Both builds load through `exports`, work and export the same | SQLite in memory |
| `tests/integration` | Reads, writes, relations, transactions, errors and column types, through the services and over HTTP | SQLite, or the server that `CONTRACT_DATABASE` names |
| `tests/contract` | The recorded Laravel contract, response by response (`npm run contract`) | PostgreSQL, MySQL or SQL Server |

`npm test` builds first: the package tests and the contract import the built package.

## What SQLite does not check

The integration cases that depend on exact numeric types run only on a server engine. SQLite keeps decimals as
floating point, has no 32-bit integer, stores an integer beyond 64 bits as a float without an error, and its
driver reads integers as JavaScript numbers. These cases are marked in `tests/integration/column-types.spec.ts`
(`EXACT`), and CI runs them on PostgreSQL. MySQL and SQL Server are checked by the contract and by `compat.sh`.
