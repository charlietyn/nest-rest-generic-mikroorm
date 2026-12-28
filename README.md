# nest-rest-generic-mikroorm

REST resources for NestJS over MikroORM, with the HTTP contract of the Laravel package `rest-generic-class`:
lists with filters, relations, aggregates and pages, writes, soft deletes, trees, exports, and endpoints for
relations and pivots.

The contract lives in a core (`src/core`) shared with the TypeORM and Sequelize libraries. This package adds the
MikroORM adapter. Coming from version 1? Read [CHANGELOG.md](CHANGELOG.md) first: the API changed.

## How it works

The core decides what to read or write; the adapter turns each plan into statements with MikroORM. Relations are
loaded in batches, never one query per row.

```mermaid
flowchart LR
    C["HTTP client"] --> RC["Your controller<br/>extends RestController"]
    RC --> CORE
    subgraph CORE["src/core · the contract"]
        RS["ResourceService<br/>RelationService"]
    end
    CORE -- "plans" --> AD["MikroOrmAdapter<br/>src/adapter"]
    AD --> ORM["MikroORM"] --> DB[("PostgreSQL<br/>MySQL<br/>SQL Server")]
    DB -. "rows" .-> CORE

    classDef own fill:#d1fae5,stroke:#059669,color:#064e3b
    classDef lib fill:#e0e7ff,stroke:#4f46e5,color:#1e1b4b
    class RC own
    class RS,AD lib
```

A write and its relations share one transaction, and the cache is invalidated after the commit:

```mermaid
sequenceDiagram
    participant C as Client
    participant K as Core
    participant A as Adapter
    participant D as Database
    C->>K: POST /products
    K->>K: validates, drops columns not allowed
    K->>A: plan of the write
    A->>D: BEGIN
    A->>D: INSERT
    A->>D: links of the relations
    A->>D: COMMIT
    A-->>K: stored row
    K->>K: invalidates the cache
    K-->>C: 200 · JSON
```

`src/core` is authored in [nest-rest-generic-typeorm](https://github.com/charlietyn/nest-rest-generic-typeorm) and
copied here unchanged. More: [architecture](docs/ARCHITECTURE.md).

## Requirements

Node.js 22 or newer, an Express application, and one of these tested combinations:

| MikroORM | `@mikro-orm/nestjs` | NestJS |
| --- | --- | --- |
| 6.6 | 6.1 | 11 |
| 7.2 | 7.1 | 11 |
| 7.2 | 7.1 | 12 |

MikroORM 6 with NestJS 12 is not possible: `@mikro-orm/nestjs` 6 does not accept it.
PostgreSQL is the reference. MySQL and SQL Server run the same contract with the
[differences of each server](docs/INTENTIONAL_DIFFERENCES.md#by-database).

```bash
npm install @charlietyn/nest-rest-generic-mikroorm @mikro-orm/core @mikro-orm/nestjs @mikro-orm/postgresql
npm install exceljs pdfkit   # only for the exports
```

### A clean `npm audit`

`exceljs` 4.4 and the drivers of MikroORM 6 depend on versions with known vulnerabilities, and npm lets only the
application replace them. Add to its `package.json` the entries of what it installs:

```json
{
  "overrides": {
    "exceljs": { "unzipper": "0.12.5", "uuid": "11.1.1" },
    "@mikro-orm/mysql": { "mysql2": "3.25.0" },
    "@mikro-orm/mssql": { "tedious": "20.6.0" }
  }
}
```

The last two are only for MikroORM 6: version 7 already uses them. With these overrides `compat.sh` finds no
vulnerabilities and the contract gives the same answers. If npm had already installed the old versions, delete
`node_modules` and `package-lock.json` first.

The package has an ES module and a CommonJS build. MikroORM 7 is ESM only; Node 22 loads it from CommonJS too.

## Use

```ts
// app.module.ts
@Module({
  imports: [
    MikroOrmModule.forRoot({ ...options, forceUtcTimezone: true }),
    GenericRestModule.forRoot({ config: { filtering: { maxDepth: 5 } }, userModel: User, validator }),
  ],
})
export class AppModule {}

// main.ts
useLaravelBodies(app); // a broken JSON body answers 406, after the guards
app.useGlobalFilters(app.get(RestExceptionFilter));
```

Declare what a client may see of each entity. Names are those of the **columns**, in requests and answers.

```ts
@RestModel({
  relations: ['category', 'tags'],   // may be loaded, filtered and sorted by
  hidden: ['internal_code'],         // never returned, filtered or sorted by
  softDelete: 'deleted_at',
  aggregates: { '*': ['count'], price: ['sum', 'avg'] },
})
@Entity()
export class Product { /* MikroORM's mapping */ }
```

Entities made with `defineEntity` or `EntitySchema` use `registerModelOptions(Product, { … })`.

```ts
@Injectable()
export class ProductService extends BaseService<Product> {
  constructor(@InjectRestRuntime() runtime: CoreRuntime) {
    super(runtime, Product);
  }
}

@Controller('products')
export class ProductController extends RestController {
  constructor(service: ProductService) {
    super(service, { relations: { tags: { writes: 'links', pivotColumns: ['position'] } } });
  }
}
```

```http
GET /products?select=["id","name"]&relations=["category:id,name"]&oper={"and":["price|>=|10"]}&pagination={"page":1,"pageSize":20}
```

`fieldsByRole: { Administrator: ['price'] }` in `@RestModel` protects those columns by itself: callers without the
role cannot write them. The fields are dropped, or answered with 403 if `fieldWriteMode` is `'strict'`, in the module or
in a service. Only an explicit `'off'` disables it.

**Validation is yours.** Without a `validator`, payloads are only reduced to the columns that exist. See
`RequestValidator` and `DatabaseRules` in [the core's guide](src/core/README.md).

### Limits

`GenericRestModule.forRoot({ config: { filtering: { … } } })`. Going over any of them is a 400.

| Option | Default | Limits |
| --- | --- | --- |
| `maxDepth`, `maxConditions` | 5, 100 | levels and conditions of `oper` |
| `maxRelationDepth` | 5 | levels of a path in `relations`: `reviews.user` is two. No statement is sent for a longer one |
| `maxPageSize` | none | rows of a list, tree or export, with pages or without. A list is refused, never cut |

Without `maxPageSize` a list without `pagination` returns every row, as in Laravel. Set it for public endpoints.

## Several databases

Give each `MikroOrmModule.forRoot` a `contextName` and list them. Each entity is found in the context that registers it.

```ts
MikroOrmModule.forRoot({ ...main, contextName: 'main' }),
MikroOrmModule.forRoot({ ...audit, contextName: 'audit' }),
GenericRestModule.forRoot({ connections: ['main', 'audit'] }),
```

MikroORM cannot map a relation between databases. Declare it, and it is loaded and filtered in batches:

```ts
@RestModel({
  relations: ['notes'],
  crossConnectionRelations: {
    notes: { kind: 'hasMany', target: () => AuditNote, localKey: 'id', foreignKey: 'product_id' },
  },
})
```

Each transaction belongs to one database. A failure on one does not undo what another already committed.

## Transactions

```ts
await adapter.transactions.run('default', async (tx) => {
  await products.create({ … });
  await orders.create({ … });            // same transaction
  tx.afterCommit(() => queue.add(…));    // once, after the outermost commit; never after a rollback
});
```

Services called inside `run()` join it. Calling one inside your own `em.transactional()` is refused, because its
writes would commit apart from yours. `tx.native` is the `EntityManager` of the transaction.

## How it uses MikroORM

- Each request reads and writes with its own fork of the entity manager. Nothing loaded by one is seen by another.
- Writes go through the Unit of Work: hooks, subscribers, versions and custom types apply. Links of a pivot are
  written in one native statement, without hooks.
- Reads use the query builder and return rows, not entities: the ORM's global filters do not apply. Relations are
  loaded by the core, one query per relation and 500 keys (`config.relations.batchSize`), not by `populate`.
- MikroORM writes the values into the statement itself, escaped by the platform; it does not send bound parameters
  to the driver, in either version. Do not disable MySQL's backslash escapes (`NO_BACKSLASH_ESCAPES`).

## Development

```bash
npm run lint && npm run typecheck && npm run build && npm test
npm run contract -- postgres 18220          # the contract, against a real database
bash tests/contract/compat.sh <tarball> <directory>   # the combinations above
npm run core:check                          # src/core is a copy: never edit it here
```

`npm test` needs no database: it runs on SQLite files in the temporary folder. To run it on a server engine, as CI
does with PostgreSQL, name it and give the password of the disposable databases described in
`tests/contract/support/database.ts`:

```bash
CONTRACT_DATABASE=postgres HOMOL_DB_PASSWORD=disposable npm test   # also mysql or mssql
```

On SQLite a few cases are skipped: decimals and bigints beyond a double, and integers out of a column's range,
which SQLite stores without an error.

More: [differences](docs/INTENTIONAL_DIFFERENCES.md) · [parity](docs/PARITY_MATRIX.md) ·
[architecture](docs/ARCHITECTURE.md) · [first steps](docs/GUIDE_FOR_JUNIORS.md)
