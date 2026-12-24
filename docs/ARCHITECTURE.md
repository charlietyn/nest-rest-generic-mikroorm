# Architecture

```
request ─► RestController ─► ResourceService / RelationService ─► ports ─► MikroOrmAdapter ─► MikroORM
                     src/core (shared, never edited here)                     src/adapter
```

The core parses, authorises, plans and serialises. The adapter runs complete plans.

| File in `src/adapter` | Job |
| --- | --- |
| `contexts.ts` | The MikroORM instances by name; which entity manager to use |
| `metadata.ts`, `columns.ts` | ORM metadata → model definitions; values in and out of each column |
| `sql.ts` | Filters, sorts and metrics → fragments with `?`. Every name comes from the metadata, already quoted |
| `reads.ts` | Runs a plan with the query builder. Client aliases never reach the statement: outputs are numbered |
| `writes.ts` | Unit of Work for records, native statements for links |
| `transactions.ts` | One fork and one transaction per outermost call; `afterCommit` queue |
| `errors.ts` | Driver errors without the statement MikroORM adds to them |

## Decisions

- **Rows, not entities, on reads.** A list never fills an identity map, triggers a lazy relation or applies a global filter.
- **A write re-reads the stored row**, so the answer has the database's defaults and formats.
- **A transaction opened with `em.transactional()` is refused**, not joined: `afterCommit` could not be honoured.
- **Contract names are column names.** A foreign key mapped as a value and as a relation is written through the value.
