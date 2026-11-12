# Removed fields

This directory is a **shared copy, not evidence**: `report.sanitized.json` has no
`reportSchemaVersion` on purpose, so `validateReportV1` refuses it.

- source: `report.json` (report schema 1), sha256 `42048619337a35df8dedffdd9fe60b6d2e505064deac3cc23300343989d1a775`
- export: `report.sanitized.json` (sanitized report version 1)
- fields removed: **11**

| # | field | policy | detail |
| --- | --- | --- | --- |
| 1 | `scenario.path` | `local-path-basename` | 49 characters removed |
| 2 | `target.path` | `local-path-basename` | 45 characters removed |
| 3 | `preflight.cwd` | `local-path` | 35 characters removed |
| 4 | `preflight.agents[0].path` | `local-path` | 25 characters removed |
| 5 | `preflight.scenario.path` | `local-path-basename` | 20 characters removed |
| 6 | `preflight.target.path` | `local-path-basename` | 25 characters removed |
| 7 | `calls[0].params.task` | `free-text-task` | 47 characters removed |
| 8 | `calls[1].params.task` | `free-text-task` | 46 characters removed |
| 9 | `artifacts.reportPath` | `local-path` | 134 characters removed |
| 10 | `artifacts.tracePath` | `local-path` | 134 characters removed |
| 11 | `artifacts.summaryPath` | `local-path` | 133 characters removed |

## Policies

- `local-path`: the absolute local path is replaced by the marker; nothing of it is kept.
- `local-path-basename`: the same, but the file name is kept so a reader still knows what ran.
- `free-text-task`: `params.task` is replaced by the marker; only its length is kept, because the text can carry a whole brief or a credential.

## Kept on purpose

`preflight.args`, `calls[].result`, `checks[].message`, `target.sha256`, the verdict and the
expectation block are untouched: they are evidence, and design #7 section 5 forbids
guess-based redaction. If `preflight.args` itself carries a credential, this export is not
safe to share either.

## Still unsanitized: trace.jsonl

`trace.jsonl` is not part of this export. Its `call.opened` events carry `params`, so the raw
trace can contain `params.task`; attach it only after its own review.
