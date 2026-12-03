# Five-minute quick start

Extract the source ZIP into a new directory. With Node 22.13+ and npm in PowerShell:
```powershell
npm ci
npm run workflow:content
```
Open the printed loopback address. Inspect the failed **local-incorrect** content run and select **Minimal failure**. Select **Compare this run** and the corrected build. Under **Rule quality** choose the content suite and its failed retry cell. Stop with Ctrl+C. To inspect bundled samples without PostgreSQL, run `npm run studio -- --samples`. The supplied portable HTML also opens offline with no installation.

## 90-second interview walkthrough

| Time | Show and say |
| --- | --- |
| 0-20s | Two synthetic clips enter the worker and one is retried. The report says three jobs completed. Three is nonnegative, so the sanity check passes. |
| 20-45s | In Rule quality select **Retry double-counted / content.completed-once**. Two logical imports are the denominator. The observed completion count is three; the rule expects two. The transcript store still has two records. |
| 45-65s | Inspect **Minimal failure**. At after-retry, occurrence 1, only the completion and logical-import counts are needed to explain the reporting error. |
| 65-90s | Compare the corrected run. Completed changes from three to two; logical imports stay at two. The fresh regression executes the worker again and passes with corrected reporting. The historical fixture test separately checks the old evidence. |

![Recorded retry quality matrix](screenshots/quality.png)

![Reduced evidence from the executed content demo](screenshots/minimal.png)
