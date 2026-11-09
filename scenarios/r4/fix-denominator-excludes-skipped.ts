/**
 * R4 fix leg: the frozen, unmodified `dist/wave-gate.js` at `subagent-workflows`
 * `d2ad4a0` - a real historical fixed artefact (`642ae69`, ADR-016), see
 * `../fixtures/wave-gate/SOURCE.md`.
 *
 * Expected verdict PASS: wave 1 closes with a `lanesToRun` denominator, so wave 2
 * is entered and closes too.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { r4Definition } from "./definition.ts";

export default defineScenario(
  r4Definition({
    target: {
      path: "../fixtures/wave-gate/fix/wave-gate.js",
      sha256: "37fa371178b3a812cb25a024c8239fb5b96e5b50222c842d774e4df3f8560dde",
    },
    reachesWaveTwo: true,
    expect: { verdict: "PASS" },
  }),
);
