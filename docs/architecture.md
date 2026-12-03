# Where the verdict comes from

```mermaid
flowchart LR
  fixture["Scheduled inventory HTTP and PostgreSQL fixture"] --> observed["Ordered observations"]
  sdk["Application test or read-only summary view"] --> observed
  observed --> evaluator["Numeric rule evaluator"]
  rules["Rules for this phase"] --> evaluator
  evaluator --> files["Local run and findings"]
  files --> studio["Studio and portable HTML"]
  files --> reader["Read-only MCP"]
  files --> reduced["Minimal failed observation"]
  reduced --> fresh["Regression test with fresh provider"]
```

Inventory replay admits requests in recorded transaction order. Application recordings carry only supplied measurements and provenance. Missing operands are inconclusive. Reduction preserves a failed point and operands, not a causal explanation of application execution.
