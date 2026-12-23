// Serves the contract's application: node server.js <postgres|mysql|mssql> <port>
// GET on <port + 1> puts the database back to the seed, for `run.mjs --reset-cmd`.
import { createServer } from 'node:http';
import { createCatalogApp } from './support/app.js';
import { Tags } from './support/entities.js';
import { createDatabases, resetDatabase } from './support/database.js';
import type { Database } from './support/database.js';

const database = (process.argv[2] ?? 'postgres') as Database;
const port = Number(process.argv[3] ?? 18220);

await createDatabases(database);
const { app, adapter, runtime, logs } = await createCatalogApp(database);
const orms = { main: adapter.connections.get('main').orm, aux: adapter.connections.get('aux').orm };
const reset = async (): Promise<void> => {
  await resetDatabase(database, orms);
  // The rows changed behind the services' back.
  await runtime.cache.invalidate([adapter.metadata.describe(Tags)]);
};
await reset();
await app.listen(port, '127.0.0.1');
const control = createServer((request, response) => {
  if (request.url === '/logs') return void response.end(logs.splice(0).join('\n'));
  reset().then(
    () => response.end('ok'),
    (error: unknown) => {
      console.error(error);
      response.writeHead(500).end();
    },
  );
}).listen(port + 1, '127.0.0.1');
process.on('SIGTERM', () => {
  control.close();
  void app.close().then(() => process.exit(0));
});
console.log(`ready ${database} ${port}`);
