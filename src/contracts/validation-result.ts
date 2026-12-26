/**
 * Result shape shared by every pure contract validator in this directory.
 *
 * Validators never throw on malformed input: callers (CLI, codemode tool,
 * tests) receive a deterministic problem list so a rejected contract stays
 * falsifiable instead of collapsing into one opaque exception.
 */
export interface ContractProblem {
  /** Dotted path of the offending field, e.g. `checks[2].status`. */
  readonly path: string;
  readonly message: string;
}

export interface ContractValidationResult {
  readonly valid: boolean;
  readonly problems: readonly ContractProblem[];
}

export function contractInvalid(problems: readonly ContractProblem[]): ContractValidationResult {
  return { valid: false, problems: [...problems] };
}

export function contractProblems(problems: readonly ContractProblem[]): ContractValidationResult {
  return problems.length === 0 ? { valid: true, problems: [] } : contractInvalid(problems);
}
