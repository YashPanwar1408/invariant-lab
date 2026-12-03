import type pg from "pg";
import { checkpoint } from "./checkpoints.js";
import type { Delivery, Variant } from "./model.js";

export type Receipt = "confirmed" | "declined" | "rolled-back" | "ack-lost";

/** The single stock row also serializes idempotency decisions for this single-product fixture. */
export async function purchase(
  pool: pg.Pool,
  schema: string,
  request: Delivery,
  acquired: () => void,
): Promise<Receipt> {
  await checkpoint("purchase-admitted");
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const stock = await db.query(
      `SELECT remaining FROM ${schema}.stock WHERE id=1 FOR UPDATE`,
    );
    acquired();
    const prior = await db.query(
      `SELECT confirmed FROM ${schema}.receipts WHERE key=$1`,
      [request.key],
    );
    const confirmed: boolean =
      prior.rows[0]?.confirmed ?? stock.rows[0].remaining >= request.units;
    if (!prior.rowCount) {
      if (confirmed)
        await db.query(
          `UPDATE ${schema}.stock SET remaining=remaining-$1 WHERE id=1`,
          [request.units],
        );
      await db.query(`INSERT INTO ${schema}.receipts VALUES ($1,$2,$3)`, [
        request.key,
        request.units,
        confirmed,
      ]);
    }
    if (request.fault === "before-commit") {
      await db.query("ROLLBACK");
      return "rolled-back";
    }
    await db.query("COMMIT");
    if (request.fault === "lost-ack") return "ack-lost";
    return confirmed ? "confirmed" : "declined";
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    db.release();
  }
}

/** Both views read a single MVCC snapshot. The teaching variant selects the stale report column. */
export async function observe(
  pool: pg.Pool,
  schema: string,
  variant: Variant,
): Promise<Record<string, number>> {
  const remainingColumn = variant === "stale-report" ? "starting" : "remaining";
  const confirmedFilter = variant === "all-receipts" ? "" : "WHERE confirmed";
  const result =
    await pool.query(`SELECT starting, ${remainingColumn} AS remaining,
    orders.units AS "confirmedUnits", orders.n AS "confirmedOrders",
    ${remainingColumn} + orders.units AS "accountedUnits"
    FROM ${schema}.stock CROSS JOIN
    (SELECT COALESCE(sum(units),0)::int AS units,count(*)::int AS n
      FROM ${schema}.receipts ${confirmedFilter}) orders`);
  return result.rows[0];
}
