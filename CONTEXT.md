# pi-workflow-simulator

The workflow risk simulator replays trusted incident scenarios against the same unmodified
workflow script and judges in-scenario behavioural invariants from event evidence.

## Language

**Scenario**:
A simulation run with a definite target script, original args, external result control and
scenario assertions; one incident may correspond to several Scenarios.
_Avoid_: template, topology, lane configuration

**Target Script**:
The unmodified workflow JavaScript source that the simulator never rewrites; its path and
content digest together identify the object being simulated.
_Avoid_: rewritten script, embedded mutation logic

**Result Table**:
The data table in a Scenario that specifies external child-run results exactly by the key
and occurrence number of the actual Fake Launch, without prescribing their completion
order; a kernel reuse does not consume a new result.
_Avoid_: call-sequence snapshot, task matching rule, source-level call count

**Control Step**:
A step in a Scenario that, based on observed events, completes, times out or stops one
controlled Fake Launch; it is not a barrier or topology node of the workflow.
_Avoid_: Barrier, Merge, Gate, real wall-clock wait

**Pending Call**:
An external call that has started but whose completion the Scenario has not yet scheduled.
_Avoid_: completed, auto-skipped

**Simulation Verdict**:
The judgement of one Scenario: PASS, VIOLATION, SIMULATION_ERROR or UNSUPPORTED; it is not
an authorisation for real execution.
_Avoid_: test pass rate, production acceptance, review conclusion

**Reproduction Expectation**:
The Simulation Verdict expected for a given target version; it is independent of the actual
verdict and separates a defect-version reproduction from a fixed-version green.
_Avoid_: any failure will do, treating VIOLATION as a simulator fault

**UNSUPPORTED**:
The target script or scenario asked for a runtime capability that is not yet modelled, so
no in-scenario behavioural judgement can be formed.
_Avoid_: empty result, skipped, default success

**Simulation Report**:
A reviewable record of one Scenario, including input identity, compatibility baseline, call
evidence, per-item assertions and the verdict; it keeps the behavioural evidence complete by
default and is not automatically published or submitted.
_Avoid_: sub-agent acceptance report, real-run receipt, automatic redaction summary

**Compatibility Source**:
The fixed upstream version, commit and license source of the workflow validation and
runtime capabilities the simulator inherits; it is not a continuing endorsement of the
simulator by upstream.
_Avoid_: official continuing certification, upstream real-time sync, local `local` branch

**Fake Launch**:
The child-run capability the simulator provides to the workflow runtime kernel: it returns
results and completion steps from the Scenario's result table and starts no real
sub-agent.
_Avoid_: real dispatch, simulated sub-agent construction, real host command

**Execution Outcome**:
The target script's completed, rejected, unsupported or simulation-error result at the
execution boundary; it is separate from the Scenario invariants' Simulation Verdict.
_Avoid_: reading only the ok field, treating a target rejection as a simulator fault

**Fault**:
A named event of an external child run failing or aborting, with its real return/throw
shape, in a Scenario; the fault label does not classify errors on behalf of the target
script.
_Avoid_: global error classifier, deciding retries from fault.kind

**Trace**:
The raw calls, actual Fake Launches, controls, completions, faults and output facts recorded
in monotonic event sequence within one Scenario; pending is an explicit state, not a
presumed success or failure.
_Avoid_: whole-trace golden, wall-clock equivalence, text-only summary

**Invariant Check**:
A named behavioural assertion within a Scenario; an ordinary false is failed, an exception
in the assertion itself is error, and the two must not be conflated.
_Avoid_: global default rule, topology template, checking only the ok field

**Shared Predicate**:
A pure query or comparison function that an Invariant Check calls explicitly; it decides
neither writer identity nor topology constraints nor the scenario verdict.
_Avoid_: global rule registry, inferring read-only from agent name, automatically running
every check

**Evidence Declaration**:
A text or structured declaration provided in the Scenario input, such as
`ticket_delivered:false`; it can verify how a workflow handles the declaration, but does not
prove that the corresponding Git, file or ticket facts really exist.
_Avoid_: real external evidence, actual commit proof, real ticket verification

**Incident Submission**:
The original record of a real orchestration incident in the corresponding project ticket;
whether to turn it into a Scenario is evaluated separately by the simulator project, and
the two do not sync state automatically.
_Avoid_: automatic submission, automatic repair, generating a scenario directly from a
failed tool call

### JSON Scenario Contract

**Contract Version**:
The explicit major version of the Scenario input semantics; the historical TS module is 1
and pure-data JSON is 2; after the hard cutover production accepts only 2. It is independent
of the Report Schema version and the JSON Schema dialect.
_Avoid_: conflating schemaVersion, treating the report version or dialect as the scenario
contract version

**Draft Scenario**:
A Scenario input expressed as pure-data JSON and located in drafts; each run takes the
current bytes as its identity, and it has not been promoted through the Curated Catalog.
_Avoid_: temporary TypeScript rules, executable drafts, session patches

**Curated Catalog**:
The Scenario collection curated after source, Teeth Control and independent review; it is
isolated from drafts and is never promoted automatically from Draft Scenarios.
_Avoid_: global rule library, fixed workflow template, automatic inclusion directory

**Promotion Candidate**:
A catalog-profile Scenario waiting for independent review, located in candidates and
frozen in bytes during review; it may not enter the Catalog Index or be published without
passing review.
_Avoid_: curated scenario, third Schema, draft still editable during review

**Draft Revision**:
A read-only snapshot of a Draft Scenario saved under its old content digest before it is
overwritten; content-addressed and never overwritten, and selectable explicitly by later
runs.
_Avoid_: versioning by timestamp, overwriting old drafts, automatic simulator archiving

**Validation Profile**:
The contract strictness applied according to the Scenario's directory; draft and catalog
share the base semantics, and catalog additionally requires source, Teeth Control and
Review Reference.
_Avoid_: skippable lint, a profile field self-reported by JSON

**Validation Outcome**:
The valid/invalid result, issues and optional Scenario Identity obtained after statically
reading and validating a Scenario Snapshot; it is not a Simulation Verdict and produces no
simulation report.
_Avoid_: validation passing means PASS, validate produces simulation artifacts

**Catalog Index**:
A read-only build-time index from Scenario Reference to package-relative path and content
digest, generated from the Curated Catalog; it is only for discovery, and the runtime must
still verify identity against the actual Scenario Snapshot.
_Avoid_: in-memory draft index, using the index instead of content as the source of truth,
self-reported catalogVersion field

**Hard Cutover**:
Removing TS scenario execution and ReportV1 production once, after full migration and
acceptance; Git history and old evidence are retained, and production provides no dual
runtime or legacy switch.
_Avoid_: long-lived dual track, deleting the old path after a partial migration, silently
deleting old evidence

**Legacy Evidence Sanitizer**:
A read-only redaction tool for old ReportV1 evidence, independent of the production
runtime, located in scripts/legacy; it is not loaded by pi, takes no part in new simulations
and does not enter the release package.
_Avoid_: production dual-version reports, continuing to produce the old format, importing
from dist

**Predicate Spec**:
The pure-data call declaration by which a JSON Invariant Check invokes a Shared Predicate;
it consists of a name, a predicate identifier and typed parameters, and carries no
executable code.
_Avoid_: function strings, eval, dynamic import, global automatic rules

**Predicate Registry**:
The set of pure-predicate implementations and parameter Schemas shipped with the plugin
and indexed by ID@version; the runtime accepts no session registrations, and its
implementation digest is part of the ReportV2 evidence identity.
_Avoid_: session registration point, global automatic rules, synonym aliases registered per
incident name

**Field Assertion**:
A pure-data comparison of a structured evidence path with equals/notEquals/length/exists/absent;
apart from absent, a missing path means failed rather than pass or a type exception.
_Avoid_: arbitrary expressions, missing means not equal, silent type coercion

**Wildcard Text Match**:
Deterministic text matching using only literal fragments and `*`; it compiles no regular
expression and supports no arbitrary pattern syntax.
_Avoid_: JS RegExp, lookaround, backreference, using includes instead of a declared criterion

**Scenario Reference**:
A stable logical scenario reference composed of family/name, which does not change when a
file moves between drafts/catalog or is renamed.
_Avoid_: using a local path as rule identity, bare filename

**Scenario Pack**:
A pure-data collection of two or more Carrier Cases under the same carrier and the same
target/args/context; it shares pack-level fields but allows no runtime include or case-level
override of the target binding.
_Avoid_: fixed workflow template, topology DSL, implicit run-all

**Carrier Case**:
A Scenario in a Scenario Pack that can be selected, simulated and reported independently;
its reference is family/<carrier>--<case.name>, and it shares the pack scenarioSha with the
other cases.
_Avoid_: treating the whole pack as one simulation, copying a template per incident name

**Exact Case Digest**:
A canonical JSON digest over target/args/results/controls/checks/expect after applying
defaults, used to find fully behaviour-duplicate cases; path/meta/source/reviewRef/teeth do
not participate, and a digest conflict only prompts a human, never merges automatically.
_Avoid_: text similarity deduplication, automatic deletion, automatic criterion edits

**Scenario Snapshot**:
The immutable JSON bytes uniquely consumed by one simulation together with the parse and
compile results derived from them; later changes to the file on disk belong only to the next
Scenario Snapshot.
_Avoid_: reusing an old parse by path, mixing two byte versions during a run, re-reading to
fill in the digest when writing the report

**Scenario Identity**:
The composite identity that distinguishes a Scenario Snapshot's location, contract version,
content digest, source directory and Scenario Reference; no single dimension may stand in
for the complete evidence identity.
_Avoid_: versioning by filename or path alone, self-reported draftRevision/catalogVersion

**Teeth Control**:
A rerunnable Scenario and report reference proving that one Invariant Check fails precisely
on a named defect or mutation; an ordinary green, any failure, or the mere existence of an
evidence file does not constitute a Teeth Control.
_Avoid_: verbal validity, only is_err()/len()>0, only log text or source existence

**Review Reference**:
An evidence reference pointing at an independent review comment; the review fact must be
verified outside the promotion gate and cannot be self-proven by the Scenario.
_Avoid_: reviewed:true, self-approval, replacing independent review with a simulation PASS

### Export Surface Governance

The terms and the rationale for the rulings are in
[ADR-002](docs/decisions/ADR-002-export-surface-governance.md); this page only fixes the
meanings.

**Export Surface**:
The named export set (values and types) that the package publishes, identified along the
real release chain; legality does not follow automatically from the directory a symbol
lives in.
_Avoid_: treating an index file as the whole public API, guessing the contract surface from
directories

**Scan Profile**:
An observation angle of the same census: default covers the whole report domain, production
ignores paths referenced only by tests; the two are not subsets of each other and cannot
substitute for each other.
_Avoid_: one scan represents everything, passing off either profile's result as the other

**Logical Finding**:
The stable identity of an export-surface problem, composed of the issue category, the
normalized module path and the exported symbol (plus the underlying declaration identity
when necessary); line/column and raw text are diagnostics only.
_Avoid_: disambiguating by line number or first occurrence, treating text drift as the
problem disappearing

**Actionable Finding**:
A finding not covered by the public contract, vendor parity or a reviewed exception and
therefore required to be cleaned up; it is the only category whose terminal state is zero.
_Avoid_: treating the raw report count as debt, leaving governable problems as unowned
stock

**Legal Finding**:
A finding established as legitimate by independent evidence; there are only two kinds:
public-contract exports protected by the real release chain, and vendored exports bound by
vendor parity.
_Avoid_: allow-list, whole-directory exemption, calling a contract protection an exception

**Unclassified**:
A finding already recorded in the ledger but with no legitimate home; unlike "new", it must
also be zero.
_Avoid_: letting it pass by default, relabeling instead of classifying

**Production Cascade**:
The case where an export lives in a module reachable from the production graph, while its
only consumer is reported as an unused file by the same production profile; the category is
derived from the tree, frozen item by item, and deliberately not counted as legal or
actionable.
_Avoid_: legitimate exemption, historical debt, expanding the exception with arbitrary dead
exports

**Reanchor**:
An explicit one-to-one declaration that "the same finding changed module or symbol": the
old identity must disappear, the new identity must appear, the category must stay the same,
the profile must not expand, and extra evidence must be bound; it is not automatic rename
detection.
_Avoid_: automatic reanchoring by name similarity, one-to-many/many-to-one, chained or
cyclic reanchors

**Census Change**:
The reviewed record of the old and new raw censuses after a tool, configuration, entry or
scan-semantics change: pin the before and after commits, keep both raw outputs, and sign in
each addition/removal/migration item by item.
_Avoid_: one-click ledger rebuild, treating input drift as a new problem, passing off a
signature as an allow-list

**Census Build**:
The prescribed preparation state of the measured tree before the census (how to build,
artifact directories, required artifacts); if it is not met, classification is refused
rather than choosing between the two populations.
_Avoid_: depending on the caller's local dist, treating "happens to have artifacts" as
prepared

**Export-Surface Ledger**:
The reviewed source of truth for export-surface governance: the versioned set of legal
classifications, reviewed exceptions, actionable ledger, reanchor records and refreeze
evidence; raw tool output is only generating evidence.
_Avoid_: hand-editing raw reports, automatically updating the ledger as a snapshot
