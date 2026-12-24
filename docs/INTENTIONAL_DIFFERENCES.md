# Differences from Laravel

## By decision, in the three libraries

- Hidden columns cannot be filtered, sorted or aggregated by (400); in `select` they are dropped.
- The scenario comes from the handler. `_scenario` and `_specific` in a request do nothing.
- Declared pivot columns are returned; undeclared ones are ignored. Composite keys are used in full.
- Pivot tables have no public resource. An update cannot move a record to another parent unless the relation allows it.
- `soft_delete` in a request is ignored: trashed rows are never listed.
- An invalid relation filter is a 400, not an unfiltered list.
- A path in `relations` has at most 5 levels; Laravel has no limit.
- A write invalidates the cache of its model, whichever service made it.
- Relations load even if their key was not selected. Cycles in a tree are cut, not dropped.
- Database errors carry a type, a code and a field; never SQL, table names or values.
- A failed write rolls back on the connection of the model. Laravel opens the transaction on the default one.

## Of this adapter

- A NUL character inside a text is refused by PostgreSQL (422). PostgreSQL cannot store it. Laravel
  answers 200 for text it cannot have stored whole (decision D22). MySQL and SQL Server store it.
- A list or an object sent for a text column is a 422.
- The time zone of a date is ignored and its time kept as written, as Laravel does.
- Relations over several columns are not offered.

## By database

PostgreSQL is the reference. The others answer as they are:

| | MySQL | SQL Server |
| --- | --- | --- |
| `error.code` | MySQL's number | SQL Server's number |
| `NULL` when sorting ascending | first | first |
| `like` | ignores case (collation) | ignores case (collation) |
| `avg` | 4 decimals more than the column | up to 6 decimals |
| `regexp` | yes, with MySQL's syntax | not supported: 400 |
| Key out of the integer range | 404 | 404 |
| JSON in an export | keys in MySQL's order | keys as they were written |
