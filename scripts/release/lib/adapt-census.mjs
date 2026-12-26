import { adaptExisting, replaceAllLiteral, replaceLiteral, replaceSlice } from "./adapt-kit.mjs";
import { PUBLIC_ANCHOR_REF } from "./census-resign.mjs";

/**
 * B-group public-tree adaptations (pi-workflow-simulator#157): the export-surface guard
 * tests anchor at the pre-release baseline commit carried on `refs/anchors/pre-release`.
 *
 * CI exports `PWS_EXPORT_BASELINE_REF` from real history (ci.yml); a generated public tree
 * has no prior public commit, so the release generator records the ledger as it stood
 * before the public census re-sign on that ref (census-resign.mjs) and the guard tests use
 * it when CI does not supply an anchor. HEAD is never used as the anchor, and
 * `refs/remotes/origin/main` is not synthesised at the release commit.
 */
function adaptBuildStateAnchor(files) {
  const file = "test/guards/export-surface-build-state.test.ts";
  adaptExisting(files, file, (text) => {
    const next = replaceSlice(
      file,
      "build-state-anchor",
      text,
      "/**\n * The commit this lane is based on.",
      'const BASE_REF = "227cff06f91230c1b5ac07fe0c3a361e8a7a0a80";',
      [
        "/**",
        " * The public tree's pre-release census baseline anchor (pi-workflow-simulator#157).",
        " *",
        " * The release generator records the ledger as it stood before the public census re-sign",
        ` * on \`${PUBLIC_ANCHOR_REF}\`, so the working ledger is compared with a committed copy`,
        " * that predates the release change instead of with itself (#97). CI exports",
        " * `PWS_EXPORT_BASELINE_REF` from the real base commit; a generated tree falls back to",
        " * the anchor ref it carries. The measurement copy fetches the anchor commit the same",
        " * way CI's full-history checkout makes the base commit a local object.",
        " */",
        `const BASE_REF = process.env["PWS_EXPORT_BASELINE_REF"] ?? "${PUBLIC_ANCHOR_REF}";`,
      ].join("\n"),
      true,
    );
    return replaceLiteral(
      file,
      "build-state-anchor-fetch",
      next,
      '  git(root, ["fetch", "-q", "--no-tags", REPO_ROOT, "HEAD"]);\n  git(root, ["update-ref", "refs/heads/measurement", "FETCH_HEAD"]);',
      [
        '  git(root, ["fetch", "-q", "--no-tags", REPO_ROOT, "HEAD"]);',
        '  git(root, ["update-ref", "refs/heads/measurement", "FETCH_HEAD"]);',
        "  // The pre-release anchor is not reachable from HEAD in the generated public tree; bring",
        "  // it in as a local object the way CI's fetch-depth: 0 checkout carries the base commit.",
        "  // A CI-provided anchor is a full commit sha from history and rides along with HEAD.",
        '  if (BASE_REF.startsWith("refs/anchors/")) git(root, ["fetch", "-q", "--no-tags", REPO_ROOT, `${BASE_REF}:${BASE_REF}`]);',
      ].join("\n"),
    );
  });
}

function adaptFreezeAnchor(files) {
  const file = "test/guards/export-surface-freeze.test.ts";
  adaptExisting(files, file, (text) => {
    const withAnchor = replaceLiteral(
      file,
      "freeze-anchor-const",
      text,
      'const REGISTRY = join(REPO_ROOT, "config", "export-surface");\nconst VENDOR_PREFIX = "src/vendor/pi-subagents/";',
      [
        'const REGISTRY = join(REPO_ROOT, "config", "export-surface");',
        "/**",
        " * The public tree's pre-release census baseline anchor (pi-workflow-simulator#157).",
        " *",
        " * CI exports `PWS_EXPORT_BASELINE_REF` from the real base commit. A generated public",
        " * tree has no prior public commit, so the release generator records the ledger as it",
        ` * stood before the public census re-sign on \`${PUBLIC_ANCHOR_REF}\`; local runs anchor`,
        " * at that pre-change commit rather than comparing the ledger with itself (#97).",
        " */",
        `const ANCHOR_REF = "${PUBLIC_ANCHOR_REF}";`,
        "const ANCHOR_ENV: Readonly<Record<string, string>> =",
        '  process.env["PWS_EXPORT_BASELINE_REF"] === undefined ? { PWS_EXPORT_BASELINE_REF: ANCHOR_REF } : {};',
        'const VENDOR_PREFIX = "src/vendor/pi-subagents/";',
      ].join("\n"),
    );
    return replaceAllLiteral(
      file,
      "freeze-anchor-env",
      withAnchor,
      "runEntry({ root: REPO_ROOT, reportPath: ",
      "runEntry({ root: REPO_ROOT, env: ANCHOR_ENV, reportPath: ",
      5,
    );
  });
}

function adaptPackageCheckExports(files) {
  const file = "package.json";
  adaptExisting(files, file, (text) =>
    replaceLiteral(
      file,
      "package-check-exports",
      text,
      '    "check:exports": "node scripts/check-export-surface.mjs",',
      [
        '    "check:exports": "node scripts/check-export-surface.mjs --baseline-ref \\"',
        `\${PWS_EXPORT_BASELINE_REF:-${PUBLIC_ANCHOR_REF}}`,
        '\\"",',
      ].join(""),
    ),
  );
}

/** Apply the B-group adaptations to the in-memory public file map. */
export function applyCensusAdaptations(files) {
  adaptBuildStateAnchor(files);
  adaptFreezeAnchor(files);
  adaptPackageCheckExports(files);
}
