/**
 * Reviewed upstream ranges carried by the vendored extractions.
 *
 * Single source for the range goldens: `test/agents/vendor-regions.test.ts`
 * hashes the committed slices against them, and `test/vendor/baseline-pairing.test.ts`
 * pairs them with the baseline commit and the projection expectations
 * (pi-workflow-simulator#106).
 *
 * These values change only when someone re-vendors against a new upstream commit;
 * the pairing guard makes a one-sided change (commit or expectations) fail.
 */
export interface RangeGolden {
  readonly from: number;
  readonly to: number;
  readonly sha256: string;
}

/** One manifest entry plus the reviewed shape it must keep declaring. */
export interface Extraction {
  readonly vendoredPath: string;
  readonly upstreamPath: string;
  readonly headerLines: number;
  readonly ranges: readonly RangeGolden[];
}

// src/agents/agents.ts: the agent-name resolution surface (upstream line ranges).
export const AGENT_NAME_RANGES: readonly RangeGolden[] = [
  { from: 37, to: 37, sha256: "731580169a542c5b896ef685a82ec7a4565f773eb721d86b4e56ecad3393cfb0" },
  { from: 272, to: 278, sha256: "2caa7a0b95fdda41474b23b7fe674ae98a6659d4aa8654eef8f67c5b20358c43" },
  { from: 280, to: 283, sha256: "dff076d888cb7f1dd276d0232d39608f993bf78ea78376fee824cda02b887b2f" },
  { from: 285, to: 300, sha256: "7599773f8ed4cf0230b23a1ec0dc4fd28310e01d5ec3d1dd14ecd783c5f4c5f3" },
  { from: 349, to: 362, sha256: "cdbd01c1d7be06022cca3e94b9f15622a5b7882a2efdba446084dbedb1ef8a72" },
  { from: 364, to: 367, sha256: "e5b2166a1f811b2661e94e79967bc1ee77503f7280bf6840fd209a7cf633e903" },
  { from: 731, to: 739, sha256: "031580793af95655b99c43cdd7dadacaf15eacbf456061f795e9fe38da2b7cf7" },
  { from: 741, to: 767, sha256: "3c70804a6c732070d20709b5d50d5b30f26e997f851cac313027034d51cf4ae7" },
];

// src/shared/edit-distance.ts: the closestMatch dependency, carried as its own entry.
export const EDIT_DISTANCE_RANGES: readonly RangeGolden[] = [
  { from: 1, to: 15, sha256: "6aa871a79c12aca722fad35d367a0a3ac0c0beab18d31c6ac8d239ff6984a4fe" },
  { from: 17, to: 24, sha256: "e80692c8bf180111a24eb4112070dfdbb9d2c99ee15867e70fe8e97b0e5251d0" },
  { from: 26, to: 33, sha256: "351a84c15a94bf454d69ad701e4dfc7961621e70dd9144049a244e2e21598772" },
];

export const EXTRACTIONS: readonly Extraction[] = [
  {
    vendoredPath: "src/vendor/pi-subagents/agent-names.ts",
    upstreamPath: "src/agents/agents.ts",
    headerLines: 1,
    ranges: AGENT_NAME_RANGES,
  },
  {
    vendoredPath: "src/vendor/pi-subagents/shared/edit-distance.ts",
    upstreamPath: "src/shared/edit-distance.ts",
    headerLines: 0,
    ranges: EDIT_DISTANCE_RANGES,
  },
];
