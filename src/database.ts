import { randomUUID } from "node:crypto";
import { startCluster } from "./cluster.js";
import { createServer } from "node:net";
import pg from "pg";

async function freePort(): Promise<number> {
  const probe = createServer();
  return new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (!address || typeof address === "string")
        return probe.close(() => reject(new Error("No TCP port")));
      probe.close((err) => (err ? reject(err) : resolve(address.port)));
    });
  });
}

export async function openDatabase() {
  let shutdown = async () => {};
  let connection: pg.PoolConfig;
  const url = process.env.INVARIANTLAB_DEMO_DB;
  if (url) {
    const db = new URL(url);
    if (
      db.protocol !== "postgresql:" ||
      db.hostname !== "127.0.0.1" ||
      db.pathname !== "/invariantlab_demo" ||
      db.search ||
      db.hash
    ) {
      throw new Error(
        "Expected a dedicated postgresql:// connection to 127.0.0.1/invariantlab_demo",
      );
    }
    connection = { connectionString: url };
  } else {
    const port = await freePort();
    const { password, close } = await startCluster(port);
    shutdown = close;
    connection = {
      host: "127.0.0.1",
      port,
      user: "il_demo",
      password,
      database: "postgres",
    };
  }
  const pool = new pg.Pool({
    ...connection,
    max: 14,
    connectionTimeoutMillis: 5000,
    statement_timeout: 8000,
  });
  try {
    const version = (await pool.query("SHOW server_version")).rows[0]
      .server_version as string;
    return {
      pool,
      version,
      close: async () => {
        try {
          await pool.end();
        } finally {
          await shutdown();
        }
      },
    };
  } catch (err) {
    await pool.end();
    await shutdown();
    throw err;
  }
}

export async function newFixture(pool: pg.Pool, initialStock: number) {
  const schema = "il_" + randomUUID().replaceAll("-", "");
  // Only this internally generated identifier is interpolated into SQL.
  await pool.query("CREATE SCHEMA " + schema);
  const clean = () => pool.query("DROP SCHEMA " + schema + " CASCADE");
  try {
    await pool.query(`CREATE TABLE ${schema}.stock (
      id integer PRIMARY KEY CHECK (id = 1), starting integer NOT NULL, remaining integer NOT NULL CHECK (remaining >= 0)
    ); CREATE TABLE ${schema}.receipts (
      key text PRIMARY KEY, units integer NOT NULL CHECK (units > 0), confirmed boolean NOT NULL
    )`);
    await pool.query(`INSERT INTO ${schema}.stock VALUES (1, $1, $1)`, [
      initialStock,
    ]);
    return { schema, clean };
  } catch (err) {
    await clean();
    throw err;
  }
}
