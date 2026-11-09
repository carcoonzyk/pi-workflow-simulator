/**
 * R4 defect leg: the frozen `dist/wave-gate.js` bytes with the pre-fix closing
 * denominator restored verbatim (`../fixtures/wave-gate/patches.ts`, SOURCE.md
 * section 2 records why the whole `7414663` build is not used).
 *
 * Expected verdict VIOLATION, failing *only* on
 * `wrong-denominator-does-not-block-later-waves`.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R4_CHECK_NAMES, r4Definition } from "./definition.ts";

export default defineScenario(
  r4Definition({
    target: {
      path: "../fixtures/wave-gate/defect/wave-gate.js",
      sha256: "25e6f119cd5aeeb5fc875fb26dca3729e4bf595508f529d8a76f62ac360363b8",
    },
    reachesWaveTwo: false,
    expect: { verdict: "VIOLATION", failedChecks: [R4_CHECK_NAMES.laterWaves] },
  }),
);
