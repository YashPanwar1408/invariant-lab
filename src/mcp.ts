import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { isAbsolute, resolve } from "node:path";
import { stat } from "node:fs/promises";
import { catalog, requireRun } from "./evidence-store.js";
import { compareEvidence } from "./comparison.js";
import { reduceFailure } from "./reducer.js";

const uuid = z.uuid(),
  point = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,159}$/);
const occurrence = z.number().int().min(1).max(1000000);
const output = (data: unknown) => {
  const text = JSON.stringify(data);
  if (Buffer.byteLength(text) > 24_000)
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            error: "Response exceeds 24 KB; narrow the query",
          }),
        },
      ],
      isError: true,
    };
  return { content: [{ type: "text" as const, text }] };
};
export async function serveEvidenceMcp(rootArgument: string) {
  if (!isAbsolute(rootArgument))
    throw new Error("MCP requires an explicit absolute --root directory");
  const root = resolve(rootArgument);
  if (!(await stat(root)).isDirectory())
    throw new Error("MCP root must be a directory");
  const server = new McpServer({
    name: "invariantlab-evidence",
    version: "0.3.0-alpha.1",
  });
  const runs = async () => (await catalog(root, "MCP evidence")).runs;
  const find = async (id: string) => requireRun(await runs(), id);
  server.registerTool(
    "list_runs",
    {
      description: "List bounded saved evidence in the configured root",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () =>
      output({
        root,
        runs: (await runs())
          .slice(0, 50)
          .map((r) => ({
            id: r.id,
            kind: r.kind,
            project: r.project,
            scenario: r.scenarioId,
            status: r.status,
            created: r.created,
          })),
      }),
  );
  server.registerTool(
    "failed_rules",
    {
      description: "List failed rule observations for one saved run",
      inputSchema: z.object({ runId: uuid }),
      annotations: { readOnlyHint: true },
    },
    async ({ runId }) => {
      const r = await find(runId);
      return output({
        runId,
        status: r.status,
        findings: r.findings
          .filter((f) => f.status === "FAIL")
          .slice(0, 40)
          .map((f) => ({
            id: f.id,
            point: f.point,
            occurrence: f.occurrence,
            actual: f.actual,
            expected: f.expected,
            expression: f.expression,
          })),
      });
    },
  );
  server.registerTool(
    "explain_observation",
    {
      description: "Show one named observation and its rule findings",
      inputSchema: z.object({ runId: uuid, point, occurrence }),
      annotations: { readOnlyHint: true },
    },
    async ({ runId, point, occurrence }) => {
      const r = await find(runId),
        o = r.observations.find(
          (o) => o.point === point && o.occurrence === occurrence,
        );
      if (!o) return output({ error: "Observation not found" });
      return output({
        runId,
        point,
        occurrence,
        phase: o.phase,
        metrics: o.metrics,
        provenance: o.provenance,
        findings: r.findings
          .filter((f) => f.point === point && f.occurrence === occurrence)
          .map((f) => ({
            id: f.id,
            status: f.status,
            expression: f.expression,
            actual: f.actual,
            expected: f.expected,
          })),
      });
    },
  );
  server.registerTool(
    "compare_runs",
    {
      description:
        "Compare compatible saved runs by stable observation identity",
      inputSchema: z.object({ beforeId: uuid, afterId: uuid }),
      annotations: { readOnlyHint: true },
    },
    async ({ beforeId, afterId }) => {
      if (beforeId === afterId)
        return output({ error: "Choose two different run IDs" });
      const available = await runs();
      const compared = compareEvidence(
        requireRun(available, beforeId),
        requireRun(available, afterId),
      );
      return output({
        beforeId,
        afterId,
        reason: compared.reason,
        findings: compared.findings
          .slice(0, 40)
          .map((p) => ({
            before: p.before && {
              id: p.before.id,
              point: p.before.point,
              occurrence: p.before.occurrence,
              status: p.before.status,
              actual: p.before.actual,
              expected: p.before.expected,
            },
            after: p.after && {
              id: p.after.id,
              point: p.after.point,
              occurrence: p.after.occurrence,
              status: p.after.status,
              actual: p.after.actual,
              expected: p.after.expected,
            },
          })),
        totalFindingPairs: compared.findings.length,
      });
    },
  );
  server.registerTool(
    "minimal_failure",
    {
      description:
        "Reduce a saved failed rule to its essential observation and operands",
      inputSchema: z.object({
        runId: uuid,
        rule: z.string().max(80),
        point,
        occurrence,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ runId, rule, point, occurrence }) =>
      output(reduceFailure(await find(runId), { rule, point, occurrence })),
  );
  await server.connect(new StdioServerTransport());
  return server;
}
