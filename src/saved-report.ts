import type { EvidenceRun } from "./evidence-store.js";
import { evaluateNamed } from "./reducer.js";
import { verdict } from "./model.js";

// Normalize both artifact kinds once. Every renderer includes the same evidence.
export function savedReport(run: EvidenceRun) {
  const findings = evaluateNamed(run.rules, run.observations).map((f) => ({
    ...f,
    provenance:
      f.observation === null
        ? null
        : run.observations[f.observation]!.provenance,
  }));
  return {
    version: 1,
    kind: run.kind,
    runId: run.id,
    created: run.created,
    project: run.project,
    scenario: run.scenarioId,
    build: run.variant,
    origin: run.origin,
    status: verdict(findings),
    rules: run.rules,
    observations: run.observations,
    findings,
    ...(run.kind === "inventory-fixture"
      ? {
          fixture: {
            postgres: run.postgres,
            node: run.node,
            schedule: run.schedule,
            receipts: run.receipts,
            events: run.events,
          },
        }
      : {}),
  };
}
type Report = ReturnType<typeof savedReport>;
const escape = (value: unknown) =>
  String(value ?? "missing")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "\uFFFD")
    .replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&apos;",
        })[c]!,
    );
const detail = (f: Report["findings"][number]) =>
  `${f.status} ${f.id} [${f.phase} / ${f.point ?? "missing phase"} / ${f.occurrence ?? "missing"}] ${f.expression}; actual ${f.actualOperand}=${f.actual ?? "missing"}; expected ${f.expectedOperand}=${f.expected ?? "missing"}. ${f.detail}`;

export function renderSavedReport(
  run: EvidenceRun,
  format: "text" | "json" | "html" | "junit",
) {
  const report = savedReport(run);
  const serialized = JSON.stringify(report, null, 2);
  if (format === "json") return serialized;
  if (format === "text")
    return (
      `${report.status} ${report.project} / ${report.scenario}\nRun ${report.runId}; build ${report.build}; ${report.origin}\n` +
      report.findings
        .map(
          (f) =>
            `  ${detail(f)}\n    Provenance: ${JSON.stringify(f.provenance)}`,
        )
        .join("\n")
    );
  if (format === "junit") {
    const groups = report.rules.map((rule) => {
      const findings = report.findings.filter((f) => f.id === rule.id);
      return { rule, findings, status: verdict(findings) };
    });
    const rows = groups.map(({ rule, findings, status }) => {
      const message = escape(findings.map(detail).join("\n"));
      const result =
        status === "FAIL"
          ? `<failure message="Business rule failed">${message}</failure>`
          : status === "INCONCLUSIVE"
            ? `<skipped message="Missing evidence">${message}</skipped>`
            : "";
      return `<testcase classname="${escape(report.project + "/" + report.scenario)}" name="${escape(rule.id)}">${result}<system-out>${escape(JSON.stringify(findings))}</system-out></testcase>`;
    });
    return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="${escape(report.scenario)}" tests="${groups.length}" failures="${groups.filter((g) => g.status === "FAIL").length}" skipped="${groups.filter((g) => g.status === "INCONCLUSIVE").length}"><properties><property name="project" value="${escape(report.project)}"/><property name="runId" value="${report.runId}"/><property name="origin" value="${escape(report.origin)}"/></properties>${rows.join("\n")}<system-out>${escape(serialized)}</system-out></testsuite>`;
  }
  const td = (value: unknown) => `<td>${escape(value)}</td>`;
  const rows = report.findings.map(
    (f) =>
      `<tr>${[
        f.status,
        f.id,
        f.phase,
        f.point,
        f.occurrence,
        f.expression,
        f.actualOperand,
        f.actual,
        f.expectedOperand,
        f.expected,
        f.detail,
        JSON.stringify(f.provenance),
      ]
        .map(td)
        .join("")}</tr>`,
  );
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'"><title>${escape(report.project)} / ${escape(report.scenario)} | InvariantLab</title><style>body{font:16px/1.5 system-ui;margin:2rem;color:#192b23}table{border-collapse:collapse}th,td{text-align:left;padding:.7rem;border:1px solid #ccd5cd;vertical-align:top}.scroll{overflow:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body><h1>${escape(report.project)} / ${escape(report.scenario)}</h1><p>${escape(report.status)} | ${escape(report.build)} | ${escape(report.origin)}</p><p>Run ${report.runId} | ${report.created}</p><div class="scroll"><table><thead><tr>${["Result", "Rule", "Phase", "Point", "Occurrence", "Expression", "Actual operand", "Actual", "Expected operand", "Expected", "Detail", "Provenance"].map((s) => `<th scope="col">${s}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div><details><summary>Full report evidence</summary><pre>${escape(serialized)}</pre></details></body></html>`;
}
