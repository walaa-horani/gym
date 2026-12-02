import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import type { TestProject } from "vitest/node";

/** Creates the test database if needed and applies the real migrations. */
export default async function setup(project: TestProject) {
  const { DATABASE_URL } = project.config.env;
  if (!DATABASE_URL) throw new Error("DATABASE_URL is not set for the tests.");
  const url = new URL(DATABASE_URL);
  const name = url.pathname.slice(1);
  if (!/^\w+_test$/.test(name)) throw new Error("Tests wipe data: the database name must end in _test.");

  const maintenanceUrl = new URL(url);
  maintenanceUrl.pathname = "/postgres";
  const maintenance = new Client({ connectionString: maintenanceUrl.href });
  await maintenance.connect();
  const { rowCount } = await maintenance.query("select 1 from pg_database where datname = $1", [name]);
  if (!rowCount) await maintenance.query(`create database ${name}`);
  await maintenance.end();

  const client = new Client({ connectionString: url.href });
  await client.connect();
  await migrate(drizzle(client), { migrationsFolder: "./db/migrations" });
  await client.end();
}
