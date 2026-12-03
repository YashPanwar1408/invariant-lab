---
name: explain-invariant-failure
description: Explain a saved InvariantLab finding using observed operands, then verify the same observation in a corrected build.
---

Use the local stdio MCP server with an explicit absolute run root. Identify both run IDs with list_runs. Inspect failed_rules and explain_observation (runId, point, occurrence). Cite the run, rule ID, phase, point/occurrence, expression, actual and expected values. If a row or required metric is absent, report INCONCLUSIVE and identify the missing measurement.

For FAIL, use minimal_failure with runId, rule, point and occurrence, or run `invariantlab reduce RUN_ID --root RUN_DIRECTORY --rule RULE --point POINT --occurrence N`. This re-evaluates saved measurements; it does not replay execution.

Call compare_runs with beforeId and afterId. Report incompatibility if the service refuses the pair. Verify that the corrected side contains the same observation with PASS and cite both operands. An absent failure row alone is insufficient. Run the fresh-state regression if a provider is available; distinguish current execution from historical evidence.
