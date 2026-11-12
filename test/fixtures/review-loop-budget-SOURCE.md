# Authored targets: bounded / unbounded review loops (R8)

> pi-workflow-simulator#28, incident `subagent-workflows#19`.

## Why these are authored, not frozen

`subagent-workflows#19` reports that `parallel-chains`'s `reviewerTask()` has a **prose**
budget and no executable termination. There is therefore no "fixed" artefact to freeze
and no cap in the original to replay: a verbatim replay of the original can only
reproduce "the reviewer never stops", which is not a verdict.

So this directory holds the two mechanism counterparts the incident asks for:

| File | Role |
| --- | --- |
| `targets/bounded-review.js` | the mechanism: at most `args.maxRounds` rounds, a verdict at the deadline (`ROUNDS_EXHAUSTED`), per-round evidence, and the four prompt elements (#19: commit existence / command cap / verdict at the deadline / `LIE:` slot) |
| `targets/unbounded-review.js` | the incident's shape: no cap at all - the loop keeps asking for another round |

The **defect leg** does not use either: it runs the real, frozen
`../fixtures/parallel-chains/defect/parallel-chains.js`, whose reviewer prompt is what
production ships, and reds because that prompt carries none of the four elements.

## How the unbounded form is exposed without a wall clock

The scenario's result table funds three rounds. The fourth round is a launch the table
does not describe, which is a runner fault (`unknown-call`) and therefore
`SIMULATION_ERROR` - the "virtual watchdog": the world runs out of rounds, not a timer.
`test/scenario/catalog-r8-unbounded.test.ts` asserts exactly that fault code (a `watchdog`
code would mean the simulator really waited, which is what #28 forbids).

## Boundary

These two files are not upstream history and the ledger says so (`fix`/`control` legs
against `scenarios/catalog/review-loop-budget/targets/`). They prove the *mechanism* is
executable and bounded;
they do not claim upstream has adopted it.
