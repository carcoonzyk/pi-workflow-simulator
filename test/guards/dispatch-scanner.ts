import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Detector for the no-real-dispatch guard.
 *
 * The rules are evaluated against *module specifiers* and *call sites*, not raw
 * substrings, so a comment or a manifest path that merely mentions
 * "pi-subagents" is not a violation while a real import of it is. The scanner is
 * exported separately from the test so the guard can prove itself non-vacuous
 * with synthetic positive controls.
 */
export interface DispatchFinding {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
  readonly detail: string;
}

const MODULE_PATTERNS: readonly { readonly rule: string; readonly pattern: RegExp }[] = [
  // `import x from "m"`, `export * from "m"`
  { rule: "static-module-specifier", pattern: /(?:^|[\r\n])\s*(?:import|export)\b[^;'"\n]*?\bfrom\s*["']([^"']+)["']/g },
  // `import "m"`
  { rule: "side-effect-module-specifier", pattern: /(?:^|[\r\n])\s*import\s*["']([^"']+)["']/g },
  // `import("m")`
  { rule: "dynamic-module-specifier", pattern: /\bimport\s*\(\s*["']([^"']+)["']/g },
  // `require("m")`
  { rule: "require-module-specifier", pattern: /\brequire\s*\(\s*["']([^"']+)["']/g },
];

/** Specifiers that would let authored code reach a real process or the upstream extension. */
const FORBIDDEN_SPECIFIERS: readonly { readonly rule: string; readonly pattern: RegExp }[] = [
  { rule: "child-process", pattern: /^(?:node:)?child_process$/ },
  { rule: "http-client", pattern: /^(?:node:)?(?:http|https|net|dgram|tls)$/ },
  { rule: "host-extension", pattern: /^@earendil-works\// },
  { rule: "upstream-package", pattern: /^pi-subagents(?:\/|$)/ },
];

/** Direct network call even without an import. */
const FORBIDDEN_CALLS: readonly { readonly rule: string; readonly pattern: RegExp }[] = [{ rule: "network-fetch", pattern: /\bfetch\s*\(/g }];

export function forbiddenSpecifier(specifier: string): { rule: string } | null {
  for (const forbidden of FORBIDDEN_SPECIFIERS) {
    if (forbidden.pattern.test(specifier)) return { rule: forbidden.rule };
  }
  return null;
}

function lineOf(source: string, index: number): number {
  let line = 1;
  for (let cursor = 0; cursor < index; cursor += 1) if (source.charCodeAt(cursor) === 10) line += 1;
  return line;
}

export function scanSource(source: string, file: string): DispatchFinding[] {
  const findings: DispatchFinding[] = [];
  for (const { rule, pattern } of MODULE_PATTERNS) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(source); match !== null; match = pattern.exec(source)) {
      const specifier = match[1] ?? "";
      const forbidden = forbiddenSpecifier(specifier);
      if (forbidden === null) continue;
      findings.push({
        file,
        line: lineOf(source, match.index),
        rule: `${rule}/${forbidden.rule}`,
        detail: `forbidden module specifier "${specifier}"`,
      });
    }
  }
  for (const { rule, pattern } of FORBIDDEN_CALLS) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(source); match !== null; match = pattern.exec(source)) {
      findings.push({ file, line: lineOf(source, match.index), rule, detail: "forbidden network call" });
    }
  }
  return findings.sort((left, right) => left.line - right.line || left.rule.localeCompare(right.rule));
}

/** Concrete files compiled by the project (authored `src`, no vendored tree). */
function authoredFiles(root: string): string[] {
  const srcDir = join(root, "src");
  const found: string[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) {
        const relativeDir = relative(srcDir, absolute).split("\\").join("/");
        // Authored tooling under src/vendor (e.g. manifest.ts) stays in the domain;
        // only the verbatim upstream tree is exempt.
        if (relativeDir === "vendor/pi-subagents") continue;
        walk(absolute);
      } else if (entry.isFile() && entry.name.endsWith(".ts")) {
        found.push(relative(root, absolute).split("\\").join("/"));
      }
    }
  };
  walk(srcDir);
  return found.sort();
}

export interface AuthoredScan {
  /** Every authored file that was actually scanned (proves the guard is not vacuous). */
  readonly files: readonly string[];
  readonly findings: readonly DispatchFinding[];
}

/** Scans the whole authored surface: every `.ts` under `src/` except `src/vendor/**`. */
export function scanAuthoredSources(root: string): AuthoredScan {
  const files = authoredFiles(root);
  const findings = files.flatMap((file) => scanSource(readFileSync(join(root, file), "utf8"), file));
  return { files, findings };
}
