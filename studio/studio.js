"use strict";
const data = JSON.parse(document.getElementById("catalog").textContent);
const runs = data.runs;
const byId = new Map(runs.map((r) => [r.id, r]));
const main = document.getElementById("main");
const views = {
  history: "Run history",
  inspect: "Run inspector",
  compare: "Compare runs",
  quality: "Rule quality",
};
const labels = { PASS: "Passed", FAIL: "Failed", INCONCLUSIVE: "Inconclusive" };
const variants = {
  reference: "Corrected report",
  "all-receipts": "Miscounted sales",
  "stale-report": "Stale report",
};
const fmtDate = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const esc = (value) =>
  String(value ?? "—").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const humanDate = (r) => fmtDate.format(new Date(r.created));
const nice = (r) =>
  r.kind === "application-evidence"
    ? r.variant
    : (variants[r.variant] ?? r.variant);
const badge = (s) =>
  '<span class="badge ' + esc(s) + '">' + esc(labels[s]) + "</span>";
const td = (v) => "<td>" + v + "</td>";
const code = (v) => "<code>" + esc(v) + "</code>";
const row = (cells) => "<tr>" + cells.map(td).join("") + "</tr>";
const table = (headers, rows) =>
  '<div class="scroll"><table><thead><tr>' +
  headers.map((h) => '<th scope="col">' + esc(h) + "</th>").join("") +
  "</tr></thead><tbody>" +
  rows.join("") +
  "</tbody></table></div>";
const empty = (text) => '<div class="empty">' + esc(text) + "</div>";
const btn = (label, action, cls = "") =>
  '<button class="btn ' +
  cls +
  '" data-action="' +
  action +
  '">' +
  esc(label) +
  "</button>";
const section = (title, body, control = "") =>
  '<section class="card"><div class="section-head"><h2>' +
  esc(title) +
  "</h2>" +
  control +
  "</div>" +
  body +
  "</section>";
const head = (title, subtitle, control = "") =>
  '<div class="heading"><div><h1>' +
  esc(title) +
  "</h1>" +
  (subtitle ? '<p class="sub">' + esc(subtitle) + "</p>" : "") +
  "</div>" +
  control +
  "</div>";
const option = (value, label, current) =>
  '<option value="' +
  esc(value) +
  '"' +
  (value === current ? " selected" : "") +
  ">" +
  esc(label) +
  "</option>";
const runTitle = (r) => nice(r) + " · " + r.name + " · " + r.id.slice(0, 8);
const selectRun = (id, choices, selected) =>
  '<select id="' +
  id +
  '">' +
  choices.map((r) => option(r.id, runTitle(r), selected?.id)).join("") +
  "</select>";
const warning = () =>
  data.issues.length
    ? '<details class="warn"><summary>' +
      data.issues.length +
      " catalog notice" +
      (data.issues.length === 1 ? "" : "s") +
      "</summary><ul>" +
      data.issues.map((s) => "<li>" + esc(s) + "</li>").join("") +
      "</ul></details>"
    : "";
let query = "",
  status = "ALL",
  kind = "rules",
  traceOp = "",
  traceLimit = 80;
let chosen = runs.find((r) => r.status === "FAIL")?.id ?? runs[0]?.id;
let comparison;
let selectedSuite = 0, selectedCell = [0, 0], selectedFailure = 0;
document.getElementById("source").textContent = data.label;
function go(view, id = chosen, peer) {
  const next = [view, id, peer].filter(Boolean).join("/");
  if (location.hash.slice(1) === next) render();
  else location.hash = next;
}
function route() {
  const [part, id, peer] = location.hash.slice(1).split("/");
  if (byId.has(id) && id !== chosen) {
    chosen = id;
    traceOp = "";
    traceLimit = 80;
    selectedFailure = 0;
  }
  if (byId.has(peer)) comparison = peer;
  return Object.hasOwn(views, part) ? part : "history";
}
function runButton(r) {
  return (
    '<button class="runlink" data-open="' +
    r.id +
    '">' +
    esc(r.name) +
    '</button><div class="idline">' +
    esc(r.id.slice(0, 8)) +
    "</div>"
  );
}
function historyRows() {
  const q = query.trim().toLowerCase();
  const list = runs.filter(
    (r) =>
      (status === "ALL" || r.status === status) &&
      [r.name, r.variant, nice(r), r.id, r.status].some((k) =>
        k.toLowerCase().includes(q),
      ),
  );
  return (
    (list.length
      ? table(
          [
            "Project / scenario / run",
            "Build or variant",
            "Result",
            "Rules failed",
            "Recorded",
          ],
          list.map((r) => {
            const failed = new Set(
              r.findings.filter((f) => f.status === "FAIL").map((f) => f.id),
            ).size;
            const total = new Set(r.findings.map((f) => f.id)).size;
            return row([
              runButton(r),
              esc(nice(r)) + '<div class="data-line">' + esc(r.origin) + "</div>",
              badge(r.status),
              esc(failed + " / " + total),
              esc(humanDate(r)),
            ]);
          }),
        )
      : empty(
          runs.length
            ? "No matching runs. Try a different search or status."
            : "Run npm run demo, then refresh Studio.",
        )) +
    '<div class="footerline" role="status">' +
    esc(list.length) +
    " of " +
    esc(runs.length) +
    " runs</div>"
  );
}
function history() {
  const scenarioCount = new Set(runs.map((r) => JSON.stringify([r.kind, r.project, r.scenarioId]))).size;
  const counts = Object.fromEntries(
    Object.keys(labels).map((s) => [
      s,
      runs.filter((r) => r.status === s).length,
    ]),
  );
  const failures = new Map();
  for (const r of runs)
    for (const id of new Set(
      r.findings.filter((f) => f.status === "FAIL").map((f) => f.id),
    ))
      failures.set(id, 1 + (failures.get(id) ?? 0));
  const ordered = [...failures]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3);
  const samples = runs.length
    ? Math.round((100 * counts.PASS) / runs.length) + "%"
    : "—";
  const blocks = [...runs]
    .reverse()
    .map(
      (r) =>
        '<button class="segment s-' +
        r.status +
        '" data-open="' +
        r.id +
        '" title="' +
        esc(runTitle(r) + " · " + labels[r.status]) +
        '" aria-label="' +
        esc("Inspect " + runTitle(r)) +
        '"></button>',
    )
    .join("");
  const summary =
    '<div class="summary"><section class="panel outcomes"><h2>Run outcomes</h2><div class="pair"><strong class="big">' +
    samples +
    '</strong><small>Pass rate</small></div><div class="segments">' +
    blocks +
    '</div><div class="legend">' +
    Object.entries(labels)
      .map(
        ([s, l]) =>
          '<span><i class="s-' +
          s +
          '"></i>' +
          counts[s] +
          " " +
          esc(l.toLowerCase()) +
          "</span>",
      )
      .join("") +
    "</div></section>" +
    '<section class="panel"><h2>Most frequent rule failures</h2><div class="ranks">' +
    (ordered.length
      ? ordered
          .map(
            ([id, n]) =>
              '<div class="rank">' +
              code(id) +
              "<strong>" +
              n +
              " " +
              (n === 1 ? "run" : "runs") +
              "</strong></div>",
          )
          .join("")
      : empty("No recorded rule failures.")) +
    "</div></section></div>";
  const filters =
    '<div class="filters"><input type="search" id="search" aria-label="Search runs" placeholder="Search scenario or run ID" value="' +
    esc(query) +
    '"><select id="status" aria-label="Filter by result">' +
    option("ALL", "All results", status) +
    Object.entries(labels)
      .map(([s, l]) => option(s, l, status))
      .join("") +
    "</select></div>";
  return (
    head(
      "Run history",
      runs.length +
        (runs.length === 1 ? " recorded run · " : " recorded runs · ") +
        scenarioCount +
        (scenarioCount === 1 ? " scenario" : " scenarios"),
      data.live ? btn("Refresh runs", "refresh") : "",
    ) +
    warning() +
    summary +
    '<section class="card"><div class="section-head"><h2>Saved runs</h2>' +
    filters +
    '</div><div id="rows">' +
    historyRows() +
    "</div></section>"
  );
}
function rules(r) {
  return section(
    "Rule observations",
    table(
      ["Rule", "Result", "Observation", "Condition", "Actual", "Expected"],
      r.findings.map((f) =>
        row([
          "<b>" +
            esc(f.id) +
            '</b><div class="data-line">' +
            esc(f.description) +
            "</div>",
          badge(f.status),
          esc(
            f.phase +
              " · " +
              (f.point ?? "Missing phase") +
              " / " +
              (f.occurrence ?? "—"),
          ),
          code(f.expression) +
            (f.status === "INCONCLUSIVE"
              ? '<div class="data-line">' + esc(f.detail) + "</div>"
              : ""),
          code(f.actual),
          code(f.expected),
        ]),
      ),
    ),
  );
}
function states(r) {
  if (r.kind === "application-evidence") {
    return section(
      "Application observations",
      r.observations.length
        ? table(
            ["Point / occurrence", "Phase", "Measurements", "Provenance"],
            r.observations.map((o) =>
              row([
                code(o.point + " / " + o.occurrence),
                esc(o.phase),
                Object.entries(o.metrics)
                  .map(([k, v]) => code(k) + " = " + code(v))
                  .join("<br>"),
                esc(o.provenance.kind) +
                  "<br>" +
                  esc(
                    o.provenance.source ??
                      o.provenance.schema + "." + o.provenance.view,
                  ) +
                  "<br>" +
                  esc(o.provenance.capturedAt) +
                  (o.provenance.columns
                    ? "<br>Columns: " + esc(o.provenance.columns.join(", "))
                    : ""),
              ]),
            ),
          )
        : empty("No observations were supplied; rules remain inconclusive."),
    );
  }
  const keys = [
    ...new Set(r.observations.flatMap((o) => Object.keys(o.metrics))),
  ];
  return (
    section(
      "Database observations",
      table(
        ["Observation", ...keys],
        r.observations.map((o, i) =>
          row([
            esc("#" + i + " · " + o.phase),
            ...keys.map((k) => code(o.metrics[k])),
          ]),
        ),
      ),
    ) +
    section(
      "Transaction order",
      table(
        ["Batch", "Stock lock acquisition order"],
        r.schedule.map((ops, i) => row([esc(i + 1), code(ops.join(" → "))])),
      ),
    ) +
    section(
      "Request outcomes",
      table(
        ["Operation", "Receipt"],
        Object.entries(r.receipts).map(([id, s]) => row([code(id), esc(s)])),
      ),
    )
  );
}
function trace(r) {
  if (r.kind === "application-evidence")
    return empty(
      "No execution trace was supplied. Recorded measurements do not imply checkpoint events, transaction schedules or HTTP receipts.",
    );
  const operations = Object.keys(r.receipts);
  const filtered = r.events.filter((e) => !traceOp || e.operation === traceOp);
  const rows = filtered
    .slice(0, traceLimit)
    .map(
      (e) =>
        '<li><span class="seq">#' +
        esc(e.seq) +
        '</span><span class="event">' +
        esc(e.event) +
        "</span>" +
        code(e.operation ?? "Run") +
        "</li>",
    )
    .join("");
  return section(
    "Execution trace",
    '<ol class="trace-list">' +
      rows +
      '</ol><div class="footerline">' +
      Math.min(traceLimit, filtered.length) +
      " of " +
      filtered.length +
      " events" +
      (traceLimit < filtered.length ? btn("Show more", "more") : "") +
      "</div>",
    '<select id="op" aria-label="Filter trace by operation">' +
      option("", "All operations", traceOp) +
      operations.map((id) => option(id, id, traceOp)).join("") +
      "</select>",
  );
}
function inspect(r) {
  if (!r) return head("Run inspector", "") + empty("No saved runs to inspect.");
  const tabs = [
    ["rules", "Business rules"],
    [
      "states",
      r.kind === "application-evidence"
        ? "Observations & provenance"
        : "Database state",
    ],
    ["trace", "Execution trace"],
    ["minimal", "Minimal failure"],
  ];
  return (
    head(
      r.name,
      "Run inspector · " + nice(r),
      runs.length > 1 ? btn("Compare this run", "compare", "primary") : "",
    ) +
    '<label class="select-block">Selected run' +
    selectRun("pick", runs, r) +
    '</label><div class="meta">' +
    badge(r.status) +
    code(r.id) +
    "<span>" +
    esc(humanDate(r)) +
    "</span>" +
    (r.kind === "application-evidence"
      ? "<span>Application evidence</span>"
      : "<span>PostgreSQL " +
        esc(r.postgres) +
        "</span><span>Node " +
        esc(r.node) +
        "</span>") +
    "</div>" +
    '<div class="tabs" aria-label="Inspection views">' +
    tabs
      .map(
        ([s, l]) =>
          '<button data-tab="' +
          s +
          '" aria-pressed="' +
          (kind === s) +
          '">' +
          esc(l) +
          "</button>",
      )
      .join("") +
    '</div><div id="evidence">' +
    (kind === "states" ? states(r) : kind === "trace" ? trace(r) : kind === "minimal" ? minimal(r) : rules(r)) +
    "</div>"
  );
}
function minimal(r) {
  const failures = r.findings.filter((f) => f.status === "FAIL" && f.point);
  if (!failures.length) return empty("This run has no observed failed assertion to reduce.");
  const f = failures[selectedFailure] ?? failures[0];
  const reduced = reduceFailure(r, { rule: f.id, point: f.point, occurrence: f.occurrence });
  return section("Minimal saved failure", '<p>Reduction re-evaluated each accepted change. It did not replay application execution.</p>' +
    '<label class="select-block">Failed assertion<select id="failure" aria-label="Failed assertion">' +
    failures.map((x,i) => option(String(i), x.id + " · " + x.point + " / " + x.occurrence, String(selectedFailure))).join("") +
    '</select></label>' +
    '<div class="facts"><div class="fact"><b>' + reduced.originalSize.bytes + '</b>Original bytes</div>' +
    '<div class="fact"><b>' + reduced.reducedSize.bytes + '</b>Reduced bytes</div>' +
    '<div class="fact"><b>' + reduced.evaluations + '</b>Evaluations</div></div>' +
    '<p>' + esc(reduced.explanation) + '</p>' +
    table(["Retained", "Identity / value"], [
      row(["Rule", code(f.id) + " · " + code(f.expression)]),
      row(["Observation", code(f.point + " / " + f.occurrence) + " (original index " + reduced.mapping[0].originalIndex + ")"]),
      ...Object.entries(reduced.evidence.observations[0].metrics).map(([key,value]) => row([code(key), code(value)])),
    ]) +
    '<details><summary>Evidence fixture and regression command</summary><pre class="evidence-json">' + esc(JSON.stringify(reduced, null, 2)) + '</pre>' +
    '<p>Export files: <code>node dist/cli.js regression ' + esc(r.id) + ' --rule ' + esc(f.id) + ' --point ' + esc(f.point) + ' --occurrence ' + f.occurrence + '</code></p></details>');
}
function qualityView() {
  const suites = data.suites ?? [];
  if (!suites.length) return head("Rule quality", "") + empty("No quality suites loaded. Start Studio with --quality PATH_TO_SUITE to inspect your own cases.");
  const suite = suites[selectedSuite] ?? suites[0];
  const [caseIndex, ruleIndex] = selectedCell;
  const selectedCase = suite.cases[caseIndex] ?? suite.cases[0];
  const check = selectedCase.checks[ruleIndex] ?? selectedCase.checks[0];
  const selectedRule = suite.rules.find((r) => r.id === check.id);
  const findings = check.findings;
  const matrix = table(["Case / provenance", ...suite.rules.map((r) => r.id)], suite.cases.map((c, ci) => row([
    '<b>' + esc(c.name) + '</b><div class="data-line">' + esc(c.kind + " · " + c.origin) + '</div>',
    ...c.checks.map((cell, ri) => '<button class="cell-button" data-cell="' + ci + ':' + ri + '" aria-label="' +
      esc(c.name + ", " + cell.id + ": " + labels[cell.status]) + '" aria-pressed="' + (ci === caseIndex && ri === ruleIndex) + '">' + badge(cell.status) + '</button>'),
  ])));
  const details = section("Selected case and rule", '<p><b>' + esc(selectedCase.name) + '</b> · ' + esc(selectedCase.kind + " · " + selectedCase.origin) + '</p>' +
    '<p>' + code(selectedRule.id) + ' · ' + esc(selectedRule.description) + '</p>' +
    table(["Point / occurrence", "Result", "Expression", "Actual operand", "Expected operand"], findings.map((f) => row([
      code((f.point ?? "Missing phase") + " / " + (f.occurrence ?? "—")), badge(f.status), code(f.expression),
      code(f.actualOperand) + " = " + code(f.actual), code(f.expectedOperand) + " = " + code(f.expected),
    ]))) + '<p>' + esc(selectedCase.source.kind === "recorded-run" ? "Evidence from saved run " + selectedCase.source.runId : selectedCase.source.description) + '</p>');
  return head("Rule quality", "Named valid and deliberately invalid cases evaluated against the same assertion engine as recorded runs.") +
    '<label class="select-block">Quality suite<select id="suite" aria-label="Quality suite">' +
    suites.map((s,i) => option(String(i), s.name + " · " + s.project, String(selectedSuite))).join("") + '</select></label>' +
    '<div class="facts"><div class="fact"><b>' + suite.detected + ' / ' + suite.total + '</b>Invalid examples caught</div>' +
    '<div class="fact"><b>' + suite.missed.length + '</b>Missed invalid examples</div>' +
    '<div class="fact"><b>' + suite.falseAlarms.length + '</b>False alarms on valid examples</div></div>' +
    section("Case-by-rule matrix", matrix) + details +
    section("Rule quality findings", '<p>Missed invalid: ' + esc(suite.missed.join(", ") || "none") + '</p><p>False alarms: ' +
      esc(suite.falseAlarms.map((x) => x.case + " / " + x.rule).join(", ") || "none") +
      '</p><p>Never detects a supplied invalid example: ' + esc(suite.neverDetects.join(", ") || "none") +
      '</p><p>Inconclusive cases: ' + esc(suite.inconclusiveCases.join(", ") || "none") + '</p>');
}
const compatible = (r) =>
  runs.filter((x) => x.id !== r.id && !compatibility(r, x));
function compare(a) {
  if (!a)
    return (
      head("Compare runs", "") +
      empty("Record two runs of the same scenario to compare them.")
    );
  const choices = runs.filter((r) => r.id !== a.id);
  const b =
    choices.find((x) => x.id === comparison) ??
    compatible(a).find(
      (x) => x.variant === "reference" || x.build === "local-corrected",
    ) ??
    compatible(a)[0] ??
    choices[0];
  comparison = b?.id;
  const title = head(
    "Compare runs",
    "Compare compatible rules at named observation points. Differences do not establish causation.",
  );
  const pick =
    '<section class="panel picker"><label>Before' +
    selectRun("before", runs, a) +
    "</label><label>After" +
    (b ? selectRun("after", choices, b) : "<span>No matching run</span>") +
    "</label></section>";
  if (!b)
    return (
      title +
      pick +
      empty("Choose a different first run or record this scenario again.")
    );
  const compared = compareEvidence(a, b);
  if (compared.reason)
    return title + pick + empty("Cannot compare: " + compared.reason);
  let resolved = 0,
    newFails = 0,
    changed = 0;
  const pairs = compared.findings.map(({ before: f, after: g }) => {
    const finding = f ?? g;
    if (f?.status === "FAIL" && g?.status === "PASS") resolved++;
    if (f && f.status !== "FAIL" && g?.status === "FAIL") newFails++;
    if (f && g && f.status !== g.status) changed++;
    return row([
      code(finding.id) +
        '<div class="data-line">' +
        esc(
          finding.phase +
            " · " +
            (finding.point ?? "Missing phase") +
            " / " +
            (finding.occurrence ?? "—"),
        ) +
        "</div>",
      f ? badge(f.status) : "Added observation",
      g ? badge(g.status) : "Removed observation",
      code(f?.actual) + " → " + code(g?.actual),
      code(f?.expected) + " → " + code(g?.expected),
    ]);
  });
  const metrics = compared.observations.flatMap(({ before, after }) => {
    const am = before?.metrics ?? {},
      bm = after?.metrics ?? {};
    const point = before ?? after;
    return [...new Set([...Object.keys(am), ...Object.keys(bm)])].map((k) => {
      const x = Object.hasOwn(am, k) ? am[k] : null,
        y = Object.hasOwn(bm, k) ? bm[k] : null;
      const diff = x === null || y === null ? null : BigInt(y) - BigInt(x);
      return row([
        code(point.point + " / " + point.occurrence + " / " + point.phase),
        code(k),
        code(x),
        code(y),
        code(diff === null ? "—" : diff > 0n ? "+" + diff : String(diff)),
      ]);
    });
  });
  return (
    title +
    pick +
    '<div class="facts">' +
    [
      [resolved, "Resolved failures"],
      [newFails, "New failures"],
      [changed, "Changed verdicts"],
    ]
      .map(([v, l]) => '<div class="fact"><b>' + v + "</b>" + l + "</div>")
      .join("") +
    "</div>" +
    section(
      "Rule observations",
      table(
        [
          "Rule / observation",
          "Before",
          "After",
          "Actual · before → after",
          "Expected · before → after",
        ],
        pairs,
      ),
    ) +
    section(
      "Measurements by observation point",
      table(
        ["Point / occurrence / phase", "Metric", "Before", "After", "Change"],
        metrics,
      ),
    )
  );
}
function render() {
  const view = route();
  for (const a of document.querySelectorAll("[data-nav]")) {
    a.href =
      "#" +
      [a.dataset.nav, ["inspect", "compare"].includes(a.dataset.nav) ? chosen : undefined]
        .filter(Boolean)
        .join("/");
    if (a.dataset.nav === view) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  document.getElementById("crumb").textContent = views[view];
  document.title = views[view] + " · InvariantLab Studio";
  const current = byId.get(chosen);
  main.innerHTML =
    view === "history"
      ? history()
      : view === "inspect"
        ? inspect(current)
        : view === "compare" ? compare(current) : qualityView();
}
main.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.open) {
    kind = "rules";
    go("inspect", b.dataset.open);
  }
  if (b.dataset.tab) {
    kind = b.dataset.tab;
    render();
    main.querySelector('[data-tab="' + kind + '"]').focus();
  }
  if (b.dataset.action === "refresh") location.reload();
  if (b.dataset.action === "compare") go("compare", chosen);
  if (b.dataset.action === "more") {
    traceLimit += 80;
    render();
    main.querySelector('[data-action="more"]')?.focus();
  }
  if (b.dataset.cell) {
    selectedCell = b.dataset.cell.split(":").map(Number);
    render();
    main.querySelector('[data-cell="' + b.dataset.cell + '"]')?.focus();
  }
});
main.addEventListener("input", (e) => {
  if (e.target.id === "search") {
    query = e.target.value;
    document.getElementById("rows").innerHTML = historyRows();
  }
});
main.addEventListener("change", (e) => {
  const { id, value } = e.target;
  if (id === "status") {
    status = value;
    document.getElementById("rows").innerHTML = historyRows();
  }
  if (id === "pick") go("inspect", value);
  if (id === "before") {
    comparison = undefined;
    go("compare", value);
  }
  if (id === "after") go("compare", chosen, value);
  if (id === "op") {
    traceOp = value;
    traceLimit = 80;
    render();
    document.getElementById("op").focus();
  }
  if (id === "suite") { selectedSuite = Number(value); selectedCell = [0,0]; render(); document.getElementById("suite")?.focus(); }
  if (id === "failure") { selectedFailure = Number(value); render(); document.getElementById("failure")?.focus(); }
});
document.querySelector(".skip").addEventListener("click", (e) => {
  e.preventDefault();
  main.focus();
});
window.addEventListener("hashchange", render);
render();
