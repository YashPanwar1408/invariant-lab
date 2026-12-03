# Engineering walkthrough

## Follow a single run

1. `cli.ts` selects the command. `io.ts` reads the scenario and `model.ts` validates its version, rule IDs, delivery keys, quantities and execution limits. Up to 30 batches of 12 deliveries are supported.
2. `database.ts` opens the dedicated demo database and creates a fresh fixture. `cluster.ts` initializes and shuts down a bundled PostgreSQL process for the default mode. Each run gets one product and its own receipt table.
3. `run.ts` starts an Express listener on a random loopback port, generates a session token and registers the exact delivery IDs from the chosen scenario. It dispatches real HTTP requests. Each reaches a cooperative checkpoint in `inventory.ts`. The batch starts its database work after every delivery arrives.
4. Each purchase locks the product row. While holding the lock, the handler checks its receipt key, records a new approved or declined outcome if needed, and updates stock and inserts the receipt in one transaction. The recorded acquisition order describes this fixture's serialized database decisions.
5. The recovery example injects a rollback before commit, then retries. A separate delivery commits and drops the socket before acknowledging. A later delivery with the same key receives the original outcome. A disconnected client counts as an expected lost acknowledgment only when the server trace confirms the matching commit path.
6. Each observation reads the report in one SQL statement. Rules run before the scenario, after each batch or after the final batch, according to configuration. A final-state assertion describes only its sampled state. Each row in the HTML report labels its observation point.
7. The runner stores evidence and releases its listener and fixture. The report shows actual and expected operands even when the entire suite passes.

## Replay boundary

The initial run releases the batch concurrently. PostgreSQL determines who acquires the stock lock first. Replay starts every request in the same batch, waits for all checkpoint arrivals, then releases each request in recorded transaction order and waits for completion before releasing the next one. This preserves the database serialization order for this single-product application. It does not reconstruct original network timing, CPU scheduling or unrelated services.

The replay comparison uses the scenario, transaction order, per-request outcomes and sampled database metrics. The trace, UUID and timestamps belong to the new run. A mismatch yields exit 4. Artifact format and fixture behavior versions are checked on load. Node and PostgreSQL versions are recorded as diagnostic metadata. Artifacts are editable local files with no cryptographic provenance guarantee.

## Explain the engineering decision in an interview

Start with a single stock unit. Run the demo and open the miscounted-sales report. Show both HTTP outcomes and the database-backed report. One customer was declined, yet the report claims two units sold. The nonnegative-stock assertion passes because zero is a valid remaining quantity. The capacity assertion catches the incorrect sales total.

Next open the corrected report and show that the same customers got the same outcomes. The change is the report's filter for confirmed receipts. Finally run the quality matrix and show the stale-report case. Capacity alone also has a blind spot. Accounting for all starting units detects that case.

## Extending a scenario

Add sequential groups under `batches`. Deliveries inside one group are concurrent. Reuse a key with the same quantity to test redelivery. Optional faults are `before-commit` and `lost-ack`. The optional response delay is 0–500 ms. Rules compare a named metric against a number or another metric using `gte`, `lte` or `eq`. Built-in metrics are `starting`, `remaining`, `confirmedUnits`, `confirmedOrders` and `accountedUnits`.

For an independent application, let its integration test manage the operations and collect metrics, then use the evidence API or snapshot adapter. Only add numeric observations needed by the rules. Keep database credentials in environment variables. A passing suite covers the supplied operations, fixtures and phases.
