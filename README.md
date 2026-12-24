# nest-rest-generic-mikroorm

REST resources for NestJS over MikroORM, with the HTTP contract of the Laravel package `rest-generic-class`:
lists with filters, relations, aggregates and pages, writes, soft deletes, trees, exports, and endpoints for
relations and pivots.

The contract lives in a core (`src/core`) shared with the TypeORM and Sequelize libraries. This package adds the
MikroORM adapter. Coming from version 1? Read [CHANGELOG.md](CHANGELOG.md) first: the API changed.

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

**Validation is yours.** Without a `validator`, payloads are only reduced to the columns that exist. See
`RequestValidator` and `DatabaseRules` in [the core's guide](src/core/README.md).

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

Tests need the disposable databases described in `tests/contract/support/database.ts`.

More: [differences](docs/INTENTIONAL_DIFFERENCES.md) · [parity](docs/PARITY_MATRIX.md) ·
[architecture](docs/ARCHITECTURE.md) · [first steps](docs/GUIDE_FOR_JUNIORS.md)
