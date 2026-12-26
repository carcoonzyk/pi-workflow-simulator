# Security Policy

## Supported versions

The project is at `0.1.x`. Security fixes are made on `main`.

## Reporting a vulnerability

Report security problems privately through GitHub's **private vulnerability reporting**
(the "Report a vulnerability" button under the Security tab of this repository). Please
do not open a public issue for a vulnerability.

A useful report contains:

- the affected commit or version,
- a minimal reproduction — a scenario file, a command line, or a report excerpt,
- what you observed and what you expected instead.

## Scope

In scope:

- a path by which the simulator dispatches a real sub-agent, model, tool or worktree, or
  opens a network connection;
- a path by which a simulation writes outside the directories it declares, or reads files
  it was not handed;
- a leak in `sanitize`: a shareable copy that still carries an absolute path, a host
  name, or another field the sanitizer is documented to remove.

Out of scope:

- the narrative content of `scenarios/catalog/` (scenarios are committed evidence, not
  executable input to the host);
- bytes under `src/vendor/pi-subagents/**`: they are byte-identical copies of an upstream
  kernel — report findings there to that project;
- a scenario that judges a workflow PASS when you disagree with the invariant it names:
  report it as a regular issue with the scenario and the invariant named.
