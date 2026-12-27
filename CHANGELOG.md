# Changelog

## Unreleased

### Changed

- Development tooling only; the published API and the peer ranges are unchanged. TypeScript 6.0, ESLint 10,
  Vitest 5, pdfkit 0.21 and NestJS 12.7 in development. The CommonJS build resolves modules as `Bundler`, since
  TypeScript 6 deprecates `Node10`. TypeScript 7 waits for `typescript-eslint` to support it.

## 2.0.0

First stable version of the 2.x contract. Against 1.x, it has the changes of the two candidates below, which
were never on npm.

## 2.0.0-rc.2 (not published)

### Fixed

- Updates and links answered 500 when the JSON type of a value was not the one the property declares, such as a
  number for a `decimal` or `bigint`. Values are now converted without losing digits; one that is not of the
  column's type answers 422. Send a bigint above 2^53 as text: JSON parsing already rounds the number.
- A many-to-many whose pivot entity declares its foreign keys as plain properties was left out without a message.
  It now works. One whose pivot table or column is not mapped fails at start and is named.
- A route that does not exist answers 404, not 405, when a middleware is mounted on every path (`*`) with a method,
  as the request context of `@mikro-orm/nestjs` is. Paths that exist with other verbs still answer 405.

## 2.0.0-rc.1 (not published)

The library now serves the REST contract of the Laravel package `rest-generic-class` through a core shared,
byte for byte, with the TypeORM and Sequelize libraries. This package adds the MikroORM adapter.

### Added

- Relation and pivot endpoints: list, show, create, update, delete, bulk, attach, detach, sync, toggle, pivot.
- Aggregates, relation filters and sorts, composite keys, hierarchy, exports, field rules by role.
- Several MikroORM contexts (one per database) in one application, with relations between them.
- `useLaravelBodies`, `RestExceptionFilter`, `RestModel`, `RestPivot`, `DatabaseRules` and the rest of the core API.
- `filtering.maxPageSize`: the most rows a list, tree or export may answer. No limit by default.
- `MikroOrmAdapter`, with `transactions.run()` and `afterCommit`.

### Changed (breaking)

| Version 1 | Version 2 |
| --- | --- |
| `new BaseService(em, Entity, config, cache)` | `new BaseService(runtime, Entity, options)`; inject the runtime with `@InjectRestRuntime()` |
| `list_all`, `get_one`, `update_multiple`, `destroybyid`… | `list`, `getOne`, `updateMany`, `destroyMany`, `restoreMany`, `forceDeleteMany` |
| `update(payload, id)`, `show(params, id)` | `update(id, payload)`, `show(id, params)` |
| `exportData` | `exportTable` |
| `RestController<T>` | `RestController`, with `{ relations, operations }` as second argument |
| `beforeCreate` / `beforeUpdate` hooks | a `RequestValidator`, or MikroORM's own hooks and subscribers |
| `GenericRestModule.forRoot({ filtering, cache })` | `GenericRestModule.forRoot({ config: { filtering, cache }, validator, … })` |
| property names in requests and answers (`deletedAt`) | column names (`deleted_at`), as in Laravel |
| cursor: the last key | opaque cursor, as in Laravel |
| `cache`, `cache_ttl`, `soft_delete` in the request | ignored: a client cannot choose the cache nor list trashed rows |
| `filtering.allowedOperators` | removed: the operators are those of the contract |
| `relations` of any depth | at most 5 levels (`filtering.maxRelationDepth`); a longer path answers 400 |
| `fieldsByRole` was only metadata for helpers | protects the model by itself: fields the caller's roles do not hold are dropped. `fieldWriteMode: 'strict'` answers 403; only an explicit `'off'` disables it |
| Creating answers `201` | answers `200`; creating under a relation answers `201` |
| Nest's exceptions for database errors | `RestExceptionFilter`: 409, 422… without SQL, tables or values |

`RgcCacheService`, `DEFAULT_CONFIG`, `mergeConfig`, `RestGenericConfig`, `registerRestEntity` and
`RestGenericEntity` keep their names. `registerRestEntity` still takes `allowedFields` and `hiddenFields`.

### Peer ranges

Narrowed to what is tested: `@mikro-orm/core` `^6.6.21 || ^7.2.16`, `@mikro-orm/nestjs` `^6.1.2 || ^7.1.0`,
`@nestjs/common` and `@nestjs/core` `^11.2.15 || ^12.2.0`.

### Upgrading

1. Replace the constructor of each service and the calls in the table above.
2. Move the module options under `config`, and add `useLaravelBodies(app)` and `app.useGlobalFilters(app.get(RestExceptionFilter))`.
3. List in `relations` of each model what a client may load, and in each controller the relations with endpoints.
4. Send and expect column names.
5. On MikroORM 6 set `forceUtcTimezone: true`; without it dates depend on the time zone of the server.

## 1.0.0

First version.
