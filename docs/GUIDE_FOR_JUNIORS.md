# First steps

A resource needs three classes: an entity, a service and a controller. `examples/` has the five files of a complete one.

1. **Entity.** Map the table with MikroORM as usual. Then say what a client may use, with `@RestModel` or
   `registerModelOptions`. What you do not list in `relations` cannot be loaded.
2. **Service.** Extend `BaseService` and give it the runtime and the entity. Put business rules here.
3. **Controller.** Extend `RestController`. You get every route: list, one, show, create, update, delete, restore, exports.

Then try it:

| Request | Meaning |
| --- | --- |
| `GET /products?attr={"status":"active"}` | equal to |
| `GET /products?oper={"and":["price\|>=\|10","name\|like\|%pro%"]}` | other operators |
| `GET /products?oper={"tags":{"and":["name\|=\|eco"]}}` | products with such a tag |
| `GET /products?relations=["category:id,name"]` | with its category |
| `GET /products?orderby=[{"price":"desc"}]&pagination={"page":1,"pageSize":20}` | sorted, by pages |
| `DELETE /products/1`, then `POST /products/1/restore` | soft delete and back |

## Common mistakes

- **"Column 'createdAt' does not exist".** Requests use column names: `created_at`.
- **"Relation 'x' is not allowed".** Add it to `relations` of that entity.
- **Relation routes answer 404.** List the relation in the controller too: `{ relations: { tags: {} } }`.
- **"A transaction … was opened with em.transactional()".** Use `adapter.transactions.run()`.
- **Dates move by some hours.** Set `forceUtcTimezone: true` in MikroORM 6.
- **Anything is accepted on create.** You have not given `GenericRestModule` a `validator`.
