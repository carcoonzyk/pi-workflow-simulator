/**
 * Dual-key census between the incident ledger and the tables it is authored from
 * (pi-workflow-simulator#73).
 *
 * Until #73 the only guard across that seam ran over the **document path set**: the
 * ledger's documents were compared with the carriers on disk
 * (`test/scenario/migration-census.test.ts`). A path set is blind to everything that
 * happens *inside* a document - a repeated id, a leg dropped from a three-case pack, a
 * leg repointed at another case of the same document - so the ledger could grow a leg
 * nothing claims, or lose one, and stay green.
 *
 * This module is the missing direction, expressed as a pure function over data: the
 * committed gate calls it with the real ledger and the two authored tables, and the
 * synthetic control calls it with in-memory copies to prove it names a defect instead
 * of a settled tree.
 *
 * Two keys, both compared both ways:
 *
 * - **selection** - `document#case`: the selections the tables claim and the selections
 *   the ledger carries must be the same set, so a leg the ledger dropped (`missing`) and
 *   a leg it invented (`orphans`) are each named by key;
 * - **id** - an id may not repeat on its own side (`duplicateIds`), and a leg's id must
 *   be the id its table keys it by (`mismatchedIds`).
 *
 * ## Why the id half is only checked where both sides author one
 *
 * The R9-R13 carrier table identifies a leg by its selection alone: its `carrier`
 * (`governed-lane`) is not the ledger's id (`r10-clean-pass`), and the `rN-` prefix is a
 * corpus label with no tabular counterpart. Re-typing the ledger's id list into that
 * table would be the second transcription of the same fact that #73 forbids, so the id
 * half runs over the rows that do author one (R1-R8's migration map, whose key stem *is*
 * the leg id) and reports how many it compared (`idChecked`), which is what keeps it
 * from going quietly vacuous.
 *
 * No duplicate id and one agreed id per joined selection is exactly id-set equality, so
 * the two fields `duplicateIds` + `mismatchedIds` are the two-way id comparison: an id
 * only on the ledger side and an id only on the table side both surface as a duplicate
 * (the survivor is shared) or a mismatch (the pair disagrees).
 */

/** Which side of the census a key was found on. */
export type CensusSide = "ledger" | "table";

/** One leg, reduced to the keys the ledger and the authored tables share. */
export interface CensusLeg {
  /** The ledger's leg id; `null` where the table identifies a leg by its selection alone. */
  readonly id: string | null;
  /** Package-relative POSIX path of the catalog document the leg selects. */
  readonly document: string;
  /** Pack case name; `null` for a single-scenario document. */
  readonly caseName: string | null;
}

/** A key a side carries more than once, named with the side that repeated it. */
export interface RepeatedCensusKey {
  readonly side: CensusSide;
  readonly key: string;
  readonly count: number;
}

/** One selection both sides claim, with the ids they disagree on. */
export interface IdDisagreement {
  readonly selection: string;
  readonly ledgerId: string;
  readonly tableId: string;
}

/** The census result; every array is empty on a settled tree. */
export interface LegCensus {
  readonly selections: { readonly ledger: number; readonly table: number };
  /** Joined selections whose id was compared; `0` would mean the id half proved nothing. */
  readonly idChecked: number;
  readonly duplicateSelections: readonly RepeatedCensusKey[];
  readonly duplicateIds: readonly RepeatedCensusKey[];
  /** Selections the tables claim that no ledger leg covers: the ledger lost a leg. */
  readonly missing: readonly string[];
  /** Ledger selections no table row claims: the ledger invented a leg. */
  readonly orphans: readonly string[];
  readonly mismatchedIds: readonly IdDisagreement[];
}

/** `document#case` - the selection key both sides are compared on. */
export function selectionOf(leg: CensusLeg): string {
  return leg.document + "#" + (leg.caseName ?? "");
}

function repeatsOf(legs: readonly CensusLeg[], side: CensusSide, keyOf: (leg: CensusLeg) => string | null): RepeatedCensusKey[] {
  const counts = new Map<string, number>();
  for (const leg of legs) {
    const key = keyOf(leg);
    if (key === null) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([key, count]) => ({ side, key, count }));
}

/**
 * Compares the ledger with the authored tables. A repeated key is reported per side and
 * does **not** stop the set comparison, so a caller that sees `duplicateSelections` must
 * treat the set half as incomplete - the collapsed map hid one of the copies.
 */
export function censusLegs(ledger: readonly CensusLeg[], table: readonly CensusLeg[]): LegCensus {
  const ledgerBySelection = new Map(ledger.map((leg) => [selectionOf(leg), leg]));
  const tableBySelection = new Map(table.map((row) => [selectionOf(row), row]));
  const mismatchedIds: IdDisagreement[] = [];
  let idChecked = 0;
  for (const [selection, leg] of ledgerBySelection) {
    const row = tableBySelection.get(selection);
    if (row === undefined || row.id === null || leg.id === null) continue;
    idChecked += 1;
    if (row.id !== leg.id) mismatchedIds.push({ selection, ledgerId: leg.id, tableId: row.id });
  }
  return {
    selections: { ledger: ledger.length, table: table.length },
    idChecked,
    duplicateSelections: [...repeatsOf(ledger, "ledger", selectionOf), ...repeatsOf(table, "table", selectionOf)],
    duplicateIds: [...repeatsOf(ledger, "ledger", (leg) => leg.id), ...repeatsOf(table, "table", (row) => row.id)],
    missing: [...tableBySelection.keys()].filter((key) => !ledgerBySelection.has(key)).sort(),
    orphans: [...ledgerBySelection.keys()].filter((key) => !tableBySelection.has(key)).sort(),
    mismatchedIds: mismatchedIds.sort((left, right) => (left.selection < right.selection ? -1 : 1)),
  };
}
