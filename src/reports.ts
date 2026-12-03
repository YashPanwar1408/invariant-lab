import type { Artifact } from "./run.js";
import { results } from "./run.js";
import { verdict } from "./model.js";
import type { Rule, Finding } from "./model.js";
const escape = (value: unknown) =>
  String(value).replace(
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

export function junit(a: Artifact) {
  return findingsXml(a.scenario.name, a.scenario.rules, results(a).findings);
}
export function findingsXml(name: string, rules: Rule[], findings: Finding[]) {
  let failures = 0,
    skipped = 0;
  const rows = rules.map((r) => {
    const samples = findings.filter((f) => f.id === r.id);
    const status = verdict(samples);
    const detail = samples
      .filter((f) => f.status !== "PASS")
      .map(
        (f) =>
          `${f.phase} #${f.observation ?? "—"}: ${f.expression}, actual ${f.actual}, expected ${f.expected}. ${f.detail}`,
      )
      .join("\n");
    let content = "";
    if (status === "FAIL") {
      failures++;
      content = "<failure>" + escape(detail) + "</failure>";
    }
    if (status === "INCONCLUSIVE") {
      skipped++;
      content = '<skipped message="' + escape(detail) + '"/>';
    }
    return (
      '<testcase classname="business-invariants" name="' +
      escape(r.id) +
      '">' +
      content +
      "</testcase>"
    );
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="${escape(name)}" tests="${rows.length}" failures="${failures}" skipped="${skipped}">${rows.join("\n")}</testsuite>\n`;
}

export function html(a: Artifact) {
  const { status, findings } = results(a);
  const td = (s: unknown) => "<td>" + escape(s ?? "—") + "</td>";
  const badge = (s: string) =>
    '<b class="' + escape(s) + '">' + escape(s) + "</b>";
  const rows = findings.map(
    (f) =>
      "<tr><td>" +
      badge(f.status) +
      "</td><td><strong>" +
      escape(f.id) +
      "</strong><br>" +
      escape(f.description) +
      "</td>" +
      td(f.phase + " · " + (f.observation ?? "—")) +
      td(f.expression) +
      td(f.actual) +
      td(f.expected) +
      "</tr>",
  );
  const table = (headers: string[], body: string[]) =>
    '<div class="scroll"><table><thead><tr>' +
    headers.map((h) => "<th>" + escape(h) + "</th>").join("") +
    "</tr></thead><tbody>" +
    body.join("") +
    "</tbody></table></div>";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(a.scenario.name)} | InvariantLab</title><style>
*{box-sizing:border-box}body{background:#f1f4f2;color:#192a26;margin:0;font:16px/1.55 system-ui,sans-serif}main{max-width:1050px;margin:auto;padding:2rem 1.2rem 4rem}header{border-bottom:2px solid #294c43;padding-bottom:1rem}h1{font-size:clamp(2rem,5vw,3.4rem);letter-spacing:-.045em;margin:.4rem 0}h2{font-size:1.3rem;margin:2rem 0 .65rem}p{margin:.5rem 0}.scroll{overflow:auto;background:white;border:1px solid #c7d3ce;border-radius:8px}table{width:100%;border-collapse:collapse;font-size:.9rem}td,th{text-align:left;padding:.7rem .8rem;border-bottom:1px solid #e4eae7}th{color:#37564d;background:#e2ebe6}.PASS,.FAIL,.INCONCLUSIVE{display:inline-block;border-radius:4px;padding:.15em .5em}.PASS{background:#d2ebda;color:#14482a}.FAIL{background:#ffdfdb;color:#7a2319}.INCONCLUSIVE{background:#ffedc0;color:#674704}code{overflow-wrap:anywhere}summary{cursor:pointer;font-weight:650;padding:.6rem 0}</style>
<main><header><strong>InvariantLab / Run report</strong><h1>${escape(a.scenario.name)}</h1><p>${badge(status)} &nbsp; ${escape(a.variant)} · PostgreSQL ${escape(a.postgres)}</p>
<code>${escape(a.id)}</code></header><h2>Business rules</h2>${table(["Result", "Rule", "Observation", "Condition", "Actual", "Expected"], rows)}
<h2>State observations</h2>${table(
    ["Phase", "Metrics"],
    a.observations.map(
      (o) =>
        "<tr>" +
        td(o.phase) +
        td(
          Object.entries(o.metrics)
            .map(([k, v]) => k + " = " + v)
            .join(" · "),
        ) +
        "</tr>",
    ),
  )}
<h2>Transaction order</h2>${table(
    ["Batch", "Acquired stock lock in order"],
    a.schedule.map(
      (group, i) => "<tr>" + td(i + 1) + td(group.join(" → ")) + "</tr>",
    ),
  )}
<h2>Execution events</h2><details><summary>Inspect ${a.events.length} events</summary>${table(
    ["Sequence", "Event", "Operation"],
    a.events.map(
      (e) => "<tr>" + td(e.seq) + td(e.event) + td(e.operation) + "</tr>",
    ),
  )}</details></main></html>`;
}
