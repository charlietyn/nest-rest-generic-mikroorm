import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { GenericRestModuleOptions } from '@charlietyn/nest-rest-generic-mikroorm';
import { createCatalogApp } from './app.js';
import type { CatalogApp } from './app.js';
import { createDatabases, resetDatabase } from './database.js';
import type { Database } from './database.js';

/** Tests read arbitrary paths of a JSON answer. */
export interface Json {
  [key: string]: Json;
}

export interface Answer {
  status: number;
  body: Json;
  text: string;
}

export interface Client extends CatalogApp {
  send(method: string, path: string, options?: { query?: Record<string, unknown>; body?: unknown }): Promise<Answer>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

/** SQLite unless CONTRACT_DATABASE names a server: postgres, mysql or mssql. */
export const DATABASE = (process.env['CONTRACT_DATABASE'] ?? 'sqlite') as Database;

export async function startClient(options: GenericRestModuleOptions = {}): Promise<Client> {
  await createDatabases(DATABASE);
  const catalog = await createCatalogApp(DATABASE, options);
  await catalog.app.listen(0, '127.0.0.1');
  const { port } = (catalog.app.getHttpServer() as Server).address() as AddressInfo;
  const { connections } = catalog.adapter;
  const orms = { main: connections.get('main').orm, aux: connections.get('aux').orm };
  return {
    ...catalog,
    async send(method, path, { query = {}, body } = {}) {
      const pairs = Object.entries(query).map(([name, value]) => [name, typeof value === 'string' ? value : JSON.stringify(value)]);
      const response = await fetch(`http://127.0.0.1:${port}/admin/${path}?${new URLSearchParams(pairs).toString()}`, {
        method,
        headers: { authorization: 'Bearer user-1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      return { status: response.status, body: (text.startsWith('{') ? JSON.parse(text) : {}) as Json, text };
    },
    reset: () => resetDatabase(DATABASE, orms),
    close: () => catalog.app.close(),
  };
}
