# Migration from `rest-generic-class`

| Laravel | Here |
| --- | --- |
| `const MODEL`, `RELATIONS`, `HIERARCHY_FIELD_ID`, `$hidden`, `$fillable` | `@RestModel({ model, relations, hierarchy, hidden, fillable })` |
| `SoftDeletes` | `softDelete: 'deleted_at'` |
| `$connection` | the MikroORM context that registers the entity |
| `withPivot(...)`, `as(...)` | `@RestPivot({ as, columns })` on the collection |
| `BaseFormRequest`, scenarios | a `RequestValidator`; the scenario comes from the handler, never from the request |
| `DB::transaction`, `afterCommit` | `adapter.transactions.run(connection, (tx) => …)`, `tx.afterCommit` |
| `config/rest-generic-class.php` | `GenericRestModule.forRoot({ config })` |

Requests and answers keep their format. What changes on purpose is in
[INTENTIONAL_DIFFERENCES.md](INTENTIONAL_DIFFERENCES.md).
