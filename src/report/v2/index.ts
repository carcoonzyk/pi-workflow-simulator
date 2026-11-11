/**
 * Public surface of the ReportV2 lane (pi-workflow-simulator#53).
 *
 * ReportV1 stays exported from `../index.ts`: the legacy TS path is not retired
 * here (that is C5/C6). A reader therefore always picks the version it asked for.
 */
export type {
  PreflightResultV2,
  ReportCheckV2,
  ReportInputV2,
  ReportRuntimeV2,
  ReportV2,
} from "./types.ts";
