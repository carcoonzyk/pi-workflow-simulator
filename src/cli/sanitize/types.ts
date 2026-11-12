/**
 * Inputs and outputs of the `sanitize` command (pi-workflow-simulator#27 split, #53).
 *
 * Kept in their own module so both export formats (ReportV1 and ReportV2) can name
 * them without importing each other - a module cycle here would be caught by
 * `dpdm` but it is cheaper not to create one.
 */

export interface SanitizeIo {
  readonly write: (text: string) => void;
  readonly writeError: (text: string) => void;
}

export interface SanitizeResult {
  readonly exitCode: 0 | 2 | 4;
  readonly dir: string | null;
  readonly removedFieldCount: number;
  readonly message: string;
}
