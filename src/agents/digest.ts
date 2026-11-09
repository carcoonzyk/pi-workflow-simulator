/**
 * agentsDigest: the identity of the agent-resolution context (lane A2).
 *
 * pi-workflow-simulator#7 section 3 requires `preflight.agentsDigest` so a report
 * can prove which agent definitions produced its validation result. Every
 * definition contributes the five fields that decide name resolution —
 * `{ name, localName, aliases, source, scope }` — plus its launchability.
 *
 * Why the extra `disabled` key (pi-workflow-simulator#12 asks for the five fields):
 * the three states of a name are not interchangeable. Enabled resolves; disabled
 * fails with "disabled by a settings override"; absent fails as unknown. Hashing
 * only the five fields cannot tell "ghost is disabled" from "ghost is enabled",
 * so a report could carry an identical digest across two different validation
 * outcomes — precisely the false green this project exists to prevent. The five
 * resolution fields are unchanged and still the payload's core.
 */

import { createHash } from "node:crypto";
import { compareText } from "./ordering.ts";

export interface AgentDigestEntry {
  readonly name: string;
  readonly localName: string;
  readonly aliases: readonly string[];
  readonly source: string;
  readonly scope: string;
  /** True when the definition is parsed but not launchable; part of the resolution context. */
  readonly disabled?: boolean;
}

/**
 * Lowercase sha256 over the canonical JSON array of `entries`.
 *
 * Canonical means: sorted by `name` (code-unit order, locale independent), then
 * `source`, then `localName`; one object per definition with a fixed key order
 * (`name`, `localName`, `aliases`, `source`, `scope`, `disabled`); aliases in
 * declaration order; `disabled` always emitted as a boolean. Same environment in,
 * same digest out — and the ordering of the caller's array is not part of the
 * identity.
 */
export function agentsDigest(entries: readonly AgentDigestEntry[]): string {
  return createHash("sha256").update(canonicalAgentDigestInput(entries)).digest("hex");
}

/** The canonical JSON string that {@link agentsDigest} hashes (exported for reports and audit). */
export function canonicalAgentDigestInput(entries: readonly AgentDigestEntry[]): string {
  const sorted = [...entries].sort(
    (left, right) =>
      compareText(left.name, right.name) ||
      compareText(left.source, right.source) ||
      compareText(left.localName, right.localName),
  );
  return JSON.stringify(
    sorted.map((entry) => ({
      name: entry.name,
      localName: entry.localName,
      aliases: [...entry.aliases],
      source: entry.source,
      scope: entry.scope,
      disabled: entry.disabled === true,
    })),
  );
}
