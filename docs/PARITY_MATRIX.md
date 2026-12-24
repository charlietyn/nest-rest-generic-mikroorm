# Parity with `rest-generic-class`

Written by `node tests/contract/parity.mjs` from executed runs of the shared contract: requests recorded on the
Laravel application and repeated here against real databases. Do not edit it by hand.

- **equal**: the answer is the recorded one.
- **decided**: it differs as a numbered decision says; the case holds the answer expected instead.
- **differ**: neither. Every one is listed below the table.

| Feature | PostgreSQL | MySQL | SQL Server |
| --- | --- | --- | --- |
| `aggregate.global` | 26 equal | 24 equal, **2 differ** | 24 equal, **2 differ** |
| `aggregate.relation` | 18 equal | 17 equal, **1 differ** | 17 equal, **1 differ** |
| `auth.required` | 4 equal | 4 equal | 4 equal |
| `bulk.create` | 6 equal, 2 decided | 6 equal, 1 decided, **1 differ** | 6 equal, 1 decided, **1 differ** |
| `bulk.delete` | 7 equal, 1 decided | 7 equal, **1 differ** | 7 equal, **1 differ** |
| `bulk.update` | 7 equal | 7 equal | 7 equal |
| `cache` | 5 equal, 3 decided | 5 equal, 3 decided | 5 equal, 3 decided |
| `connection.aux` | 8 equal, 2 decided | 8 equal, **2 differ** | 8 equal, **2 differ** |
| `crud.destroy` | 4 equal, 1 decided | 4 equal, **1 differ** | 4 equal, **1 differ** |
| `crud.get-one` | 7 equal | 7 equal | 7 equal |
| `crud.index` | 6 equal, 1 decided | 6 equal, 1 decided | 6 equal, 1 decided |
| `crud.show` | 9 equal, 2 decided | 9 equal, **2 differ** | 9 equal, **2 differ** |
| `crud.store` | 11 equal | 11 equal | 11 equal |
| `crud.update` | 10 equal | 10 equal | 10 equal |
| `crud.validate` | 2 equal, 3 decided | 2 equal, 3 decided | 2 equal, 3 decided |
| `cursor` | 10 equal, 1 decided | 10 equal, 1 decided | 10 equal, 1 decided |
| `error.database-read` | 0 equal, 6 decided | 0 equal, **6 differ** | 0 equal, **6 differ** |
| `error.database-write` | 3 equal, 13 decided | 3 equal, 1 decided, **12 differ** | 3 equal, 1 decided, **12 differ** |
| `error.malformed` | 16 equal, 1 decided | 16 equal, **1 differ** | 16 equal, **1 differ** |
| `export.excel` | 10 equal, 3 decided | 10 equal, 3 decided | 10 equal, 2 decided, **1 differ** |
| `export.pdf` | 4 equal | 4 equal | 4 equal |
| `export.relation-m2m` | 12 equal, 3 decided | 12 equal, 3 decided | 12 equal, 3 decided |
| `export.relation-o2m` | 4 equal | 4 equal | 4 equal |
| `filter.attr` | 15 equal | 15 equal | 15 equal |
| `filter.groups` | 8 equal | 8 equal | 8 equal |
| `filter.limits` | 6 equal | 6 equal | 6 equal |
| `filter.oper` | 39 equal | 38 equal, **1 differ** | 36 equal, **3 differ** |
| `filter.oper-errors` | 11 equal, 3 decided | 11 equal, **3 differ** | 11 equal, **3 differ** |
| `filter.relation` | 15 equal | 15 equal | 15 equal |
| `hierarchy.list` | 32 equal | 32 equal | 32 equal |
| `hierarchy.show` | 10 equal, 1 decided | 10 equal, 1 decided | 10 equal, 1 decided |
| `key.composite` | 2 equal, 7 decided | 2 equal, 7 decided | 2 equal, 7 decided |
| `m2m.create` | 3 equal, 3 decided | 3 equal, 3 decided | 3 equal, 3 decided |
| `m2m.delete` | 2 equal, 4 decided | 2 equal, 3 decided, **1 differ** | 2 equal, 3 decided, **1 differ** |
| `m2m.parent-not-user` | 0 equal, 6 decided | 0 equal, 6 decided | 0 equal, 6 decided |
| `m2m.read` | 4 equal, 8 decided | 4 equal, 8 decided | 4 equal, 8 decided |
| `m2m.update` | 2 equal, 2 decided | 2 equal, 2 decided | 2 equal, 2 decided |
| `nested` | 6 equal, 1 decided | 6 equal, 1 decided | 6 equal, 1 decided |
| `orderby` | 18 equal | 13 equal, **5 differ** | 13 equal, **5 differ** |
| `page` | 19 equal, 2 decided | 19 equal, 2 decided | 19 equal, 2 decided |
| `pivot.attach` | 4 equal, 3 decided | 4 equal, 2 decided, **1 differ** | 4 equal, 2 decided, **1 differ** |
| `pivot.attach-bulk` | 0 equal, 3 decided | 0 equal, 2 decided, **1 differ** | 0 equal, 2 decided, **1 differ** |
| `pivot.detach` | 0 equal, 2 decided | 0 equal, 2 decided | 0 equal, 2 decided |
| `pivot.detach-bulk` | 1 equal, 3 decided | 1 equal, 3 decided | 1 equal, 3 decided |
| `pivot.read` | 3 equal, 6 decided | 3 equal, 6 decided | 3 equal, 6 decided |
| `pivot.sync` | 1 equal, 6 decided | 1 equal, 5 decided, **1 differ** | 1 equal, 5 decided, **1 differ** |
| `pivot.toggle` | 0 equal, 2 decided | 0 equal, 2 decided | 0 equal, 2 decided |
| `pivot.update` | 0 equal, 4 decided | 0 equal, 4 decided | 0 equal, 4 decided |
| `pivot.update-bulk` | 0 equal, 2 decided | 0 equal, 2 decided | 0 equal, 2 decided |
| `relation.aggregate` | 4 equal | 3 equal, **1 differ** | 3 equal, **1 differ** |
| `relation.create` | 9 equal, 2 decided | 9 equal, **2 differ** | 9 equal, **2 differ** |
| `relation.create-bulk` | 4 equal, 1 decided | 4 equal, **1 differ** | 4 equal, **1 differ** |
| `relation.delete` | 5 equal | 5 equal | 5 equal |
| `relation.delete-bulk` | 4 equal | 4 equal | 4 equal |
| `relation.list` | 17 equal, 1 decided | 17 equal, 1 decided | 17 equal, 1 decided |
| `relation.oper` | 20 equal, 4 decided | 20 equal, 4 decided | 20 equal, 4 decided |
| `relation.page` | 4 equal | 4 equal | 4 equal |
| `relation.show` | 6 equal, 1 decided | 6 equal, 1 decided | 6 equal, 1 decided |
| `relation.update` | 7 equal, 1 decided | 7 equal, **1 differ** | 7 equal, **1 differ** |
| `relation.update-bulk` | 3 equal | 3 equal | 3 equal |
| `relations` | 17 equal, 5 decided | 17 equal, 5 decided | 17 equal, 5 decided |
| `roles.fields` | 7 equal | 7 equal | 7 equal |
| `route.module-root` | 1 equal | 1 equal | 1 equal |
| `route.not-found` | 3 equal, 1 decided | 3 equal, **1 differ** | 3 equal, **1 differ** |
| `scenario.override` | 0 equal, 8 decided | 0 equal, 8 decided | 0 equal, 8 decided |
| `select` | 12 equal, 1 decided | 12 equal, 1 decided | 12 equal, 1 decided |
| `softdelete.force` | 3 equal, 1 decided | 3 equal, **1 differ** | 3 equal, **1 differ** |
| `softdelete.force-bulk` | 2 equal | 2 equal | 2 equal |
| `softdelete.param` | 10 equal | 10 equal | 10 equal |
| `softdelete.restore` | 4 equal | 4 equal | 4 equal |
| `softdelete.restore-bulk` | 4 equal | 4 equal | 4 equal |
| `validation.fields` | 16 equal, 2 decided | 16 equal, 1 decided, **1 differ** | 16 equal, 1 decided, **1 differ** |
| `validation.id-cache` | 0 equal, 2 decided | 0 equal, 2 decided | 0 equal, 2 decided |
| `validation.rules` | 35 equal, 3 decided | 35 equal, 3 decided | 35 equal, 3 decided |
| **Total** | 587 equal, 143 decided | 577 equal, 103 decided, **50 differ** | 575 equal, 102 decided, **53 differ** |

## PostgreSQL, the reference: cases that differ

None.

## MySQL: what differs only there

38 cases differ only in `error.code`, which is the server's own. The rest:

| Case | First difference | Reason |
| --- | --- | --- |
| `crud.show.id-overflow` | step1.status: expected 422, got 404 | The server compares a number beyond the column range; no row has it |
| `filter.oper.like` | step1.body.data.1: expected (absent), got {"id":4,"name":"phone mini"} | The default collation ignores case |
| `orderby.nulls` | step1.body.data.0.id: expected 9, got 6 | The server sorts NULL first when ascending; PostgreSQL sorts it last |
| `orderby.belongs-to` | step1.body.data.0.id: expected 1, got 9 | The server sorts NULL first when ascending; PostgreSQL sorts it last |
| `orderby.nested-relation` | step1.body.data.0.id: expected 8, got 5 | The server sorts NULL first when ascending; PostgreSQL sorts it last |
| `orderby.has-many` | step1.body.data.0.id: expected 4, got 1 | The server sorts NULL first when ascending; PostgreSQL sorts it last |
| `orderby.many-to-many` | step1.body.data.0.id: expected 5, got 6 | The server sorts NULL first when ascending; PostgreSQL sorts it last |
| `aggregate.global.all-functions` | step1.body.data.mean: expected "517.7580000000000000", got "517.758000" | The server gives averages another scale; the number is the same |
| `aggregate.global.avg-integers` | step1.body.data.a: expected "119.4000000000000000", got "119.4000" | The server gives averages another scale; the number is the same |
| `aggregate.relation.avg-max` | step1.body.data.0.stars: expected "4.5000000000000000", got "4.5000" | The server gives averages another scale; the number is the same |
| `relation.aggregate.global` | step1.body.data.stars: expected "4.5000000000000000", got "4.5000" | The server gives averages another scale; the number is the same |
| `error.malformed.nul-byte` | step1.status: expected 422, got 200 | The server stores a NUL character, and D22 keeps its 200 |

## SQL Server: what differs only there

37 cases differ only in `error.code`, which is the server's own. The rest:

| Case | First difference | Reason |
| --- | --- | --- |
| `crud.show.id-overflow` | step1.status: expected 422, got 404 | The server compares a number beyond the column range; no row has it |
| `filter.oper.like` | step1.body.data.1: expected (absent), got {"id":4,"name":"phone mini"} | The default collation ignores case |
| `filter.oper.regexp` | step1.status: expected 200, got 400 | SQL Server 2022 has no regular expressions |
| `filter.oper.not-regexp` | step1.status: expected 200, got 400 | SQL Server 2022 has no regular expressions |
| `filter.oper-errors.bad-regexp` | step1.status: expected 422, got 400 | SQL Server 2022 has no regular expressions |
| `orderby.nulls` | step1.body.data.0.id: expected 9, got 6 | The server sorts NULL first when ascending; PostgreSQL sorts it last |
| `orderby.belongs-to` | step1.body.data.0.id: expected 1, got 9 | The server sorts NULL first when ascending; PostgreSQL sorts it last |
| `orderby.nested-relation` | step1.body.data.0.id: expected 8, got 5 | The server sorts NULL first when ascending; PostgreSQL sorts it last |
| `orderby.has-many` | step1.body.data.0.id: expected 4, got 1 | The server sorts NULL first when ascending; PostgreSQL sorts it last |
| `orderby.many-to-many` | step1.body.data.0.id: expected 5, got 6 | The server sorts NULL first when ascending; PostgreSQL sorts it last |
| `aggregate.global.all-functions` | step1.body.data.mean: expected "517.7580000000000000", got "517.758000" | The server gives averages another scale; the number is the same |
| `aggregate.global.avg-integers` | step1.body.data.a: expected "119.4000000000000000", got "119.4" | The server gives averages another scale; the number is the same |
| `aggregate.relation.avg-max` | step1.body.data.0.stars: expected "4.5000000000000000", got "4.5" | The server gives averages another scale; the number is the same |
| `relation.aggregate.global` | step1.body.data.stars: expected "4.5000000000000000", got "4.5" | The server gives averages another scale; the number is the same |
| `export.excel.products` | step1.xlsx.Worksheet.1.10: expected "{\"tags\":[\"usb-c\",\"hdmi\"],\"color\":\"silver\",\"ports\":3}", got "{\"color\":\"silver\",\"ports\":3,\"tags\":[\"usb-c | JSON is stored as text, with its keys as written; jsonb reorders them |
| `error.malformed.nul-byte` | step1.status: expected 422, got 200 | The server stores a NUL character, and D22 keeps its 200 |

The reasons are in [INTENTIONAL_DIFFERENCES.md](INTENTIONAL_DIFFERENCES.md).
