/**
 * Public surface of the ReportV2 lane (pi-workflow-simulator#53).
 *
 * ReportV1 stays exported from `../index.ts` as a frozen contract fixture: since the
 * hard cutover (pi-workflow-simulator#68) no production module builds one, so a reader
 * always picks the version it asked for.
 */
export type {
  PreflightResultV2,
  ReportCheckV2,
  ReportInputV2,
  ReportRuntimeV2,
  ReportV2,
} from "./types.ts";
