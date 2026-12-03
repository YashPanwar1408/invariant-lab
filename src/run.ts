import express from "express";
import { createServer } from "node:http";
import { randomUUID, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type pg from "pg";
import { z } from "zod";
import { BatchGate, withCheckpoints } from "./checkpoints.js";
import { newFixture } from "./database.js";
import { observe, purchase } from "./inventory.js";
import type { Receipt } from "./inventory.js";
import {
  scenarioSchema,
  observationSchema,
  evaluate,
  verdict,
  variants,
} from "./model.js";
import type { Scenario, Observation, Variant, Delivery } from "./model.js";

const builder = "inventory-fixture/1";
const opId = (batch: number, index: number) => `b${batch + 1}.r${index + 1}`;
const receiptSchema = z.enum([
  "confirmed",
  "declined",
  "rolled-back",
  "ack-lost",
]);
const traceSchema = z.strictObject({
  seq: z.number().int(),
  event: z.string().max(100),
  operation: z.string().optional(),
});
export const artifactSchema = z
  .strictObject({
    version: z.literal(1),
    builder: z.literal(builder),
    execution: z.enum(["original", "controlled-order", "replay"]).optional(),
    replayOf: z.uuid().optional(),
    id: z.uuid(),
    created: z.iso.datetime(),
    postgres: z.string().max(100),
    node: z.string().max(100),
    variant: z.enum(variants),
    scenario: scenarioSchema,
    schedule: z.array(z.array(z.string()).max(12)).max(30),
    receipts: z.record(z.string(), receiptSchema),
    events: z.array(traceSchema).max(6000),
    observations: z.array(observationSchema).min(1).max(32),
  })
  .superRefine((a, ctx) => {
    const expected = a.scenario.batches.map((group, i) =>
      group.map((_, j) => opId(i, j)),
    );
    const same = (ids: string[], actual: string[]) =>
      ids.length === actual.length && ids.every((id) => actual.includes(id));
    if (
      a.schedule.length !== expected.length ||
      expected.some((ids, i) => !same(ids, a.schedule[i] ?? [])) ||
      !same(expected.flat(), Object.keys(a.receipts))
    )
      ctx.addIssue({ code: "custom", message: "Invalid operation manifest" });
    const phases = [
      "before-run",
      ...expected.map(() => "after-batch"),
      "after-run",
    ];
    if (
      a.observations.length !== phases.length ||
      phases.some((phase, i) => a.observations[i]?.phase !== phase)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Observation history does not match the scenario",
      });
    }
  });
export type Artifact = z.infer<typeof artifactSchema>;
export function results(a: Artifact) {
  const findings = evaluate(a.scenario.rules, a.observations);
  return { status: verdict(findings), findings };
}

export async function run(
  pool: pg.Pool,
  postgres: string,
  scenario: Scenario,
  variant: Variant,
  replay?: string[][],
  replayOf?: string,
): Promise<Artifact> {
  const { schema, clean } = await newFixture(pool, scenario.initialStock);
  const events: Artifact["events"] = [];
  const emit = (event: string, operation?: string) =>
    events.push({ seq: events.length + 1, event, operation });
  const observations: Observation[] = [];
  const snapshot = async (phase: Observation["phase"]) => {
    observations.push({ phase, metrics: await observe(pool, schema, variant) });
    emit("observed." + phase);
  };
  const receipts: Record<string, Receipt> = {};
  const schedule: string[][] = [];
  type Slot = { request: Delivery; gate: BatchGate; order: string[] };
  const slots = new Map<string, Slot>();
  const token = randomBytes(32).toString("hex");
  const app = express();
  app.disable("x-powered-by");
  app.post("/purchase/:id", async (req, res) => {
    const id = req.params.id;
    const slot = slots.get(id);
    if (req.headers.authorization !== "Bearer " + token || !slot) {
      res.sendStatus(404);
      return;
    }
    slots.delete(id);
    const result = await withCheckpoints(
      async (label) => {
        emit("arrive." + label, id);
        await slot.gate.wait(id);
        emit("released." + label, id);
      },
      () =>
        purchase(pool, schema, slot.request, () => {
          slot.order.push(id);
          emit("stock-locked", id);
        }),
    );
    emit("transaction." + result, id);
    if (slot.request.delayMs) await sleep(slot.request.delayMs);
    if (result === "ack-lost") {
      res.destroy();
      return;
    }
    res
      .status(
        result === "rolled-back" ? 503 : result === "declined" ? 409 : 200,
      )
      .json({ result });
  });
  const server = createServer(app);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("HTTP listener unavailable");
    await snapshot("before-run");
    for (const [batch, group] of scenario.batches.entries()) {
      const ids = group.map((_, index) => opId(batch, index));
      const gate = new BatchGate(ids);
      const order: string[] = [];
      schedule.push(order);
      const tasks = new Map<string, Promise<void>>();
      async function deliver(id: string, request: Delivery) {
        slots.set(id, { request, gate, order });
        emit("send", id);
        const url = `http://127.0.0.1:${(address as { port: number }).port}/purchase/${id}`;
        let response: Response;
        try {
          response = await fetch(url, {
            method: "POST",
            headers: { authorization: "Bearer " + token },
            redirect: "error",
            signal: AbortSignal.timeout(15000),
          });
        } catch (err) {
          // Confirm the server committed before treating a disconnected client as a planned lost acknowledgment.
          if (
            request.fault !== "lost-ack" ||
            !events.some(
              (e) => e.operation === id && e.event === "transaction.ack-lost",
            )
          )
            throw err;
          receipts[id] = "ack-lost";
          emit("client.no-ack", id);
          return;
        }
        const receipt = receiptSchema.parse((await response.json()).result);
        const expectedCode =
          receipt === "rolled-back" ? 503 : receipt === "declined" ? 409 : 200;
        if (response.status !== expectedCode)
          throw new Error("Unexpected inventory response");
        receipts[id] = receipt;
        emit("client." + receipt, id);
      }
      for (const [index, request] of group.entries()) {
        const id = ids[index]!;
        tasks.set(id, deliver(id, request));
      }
      const finished = Promise.all(tasks.values());
      // Propagate early HTTP failures while waiting for checkpoint arrivals.
      try {
        await Promise.race([gate.ready(), finished]);
        if (replay) {
          for (const id of replay[batch]!) {
            gate.release(id);
            await tasks.get(id);
          }
        } else gate.releaseAll();
        await finished;
      } finally {
        gate.releaseAll();
        await Promise.allSettled(tasks.values());
      }
      await snapshot("after-batch");
    }
    await snapshot("after-run");
    return artifactSchema.parse({
      version: 1,
      builder,
      execution: replayOf ? "replay" : replay ? "controlled-order" : "original",
      replayOf,
      id: randomUUID(),
      created: new Date().toISOString(),
      postgres,
      node: process.version,
      variant,
      scenario,
      schedule,
      receipts,
      observations,
      events,
    });
  } finally {
    try {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    } finally {
      await clean();
    }
  }
}
export function equivalent(a: Artifact, b: Artifact) {
  return (
    a.builder === b.builder &&
    JSON.stringify(a.scenario) === JSON.stringify(b.scenario) &&
    JSON.stringify(a.schedule) === JSON.stringify(b.schedule) &&
    Object.keys(a.receipts).every(
      (key) => a.receipts[key] === b.receipts[key],
    ) &&
    JSON.stringify(a.observations) === JSON.stringify(b.observations)
  );
}
