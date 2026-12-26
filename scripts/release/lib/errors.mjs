export class ReleaseError extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.name = "ReleaseError";
    this.code = code;
    this.details = details;
  }
}

export function usageError(tool, message) {
  return new ReleaseError("usage-error", `${tool}: ${message}`);
}

export function reportError(tool, error) {
  if (error instanceof ReleaseError) {
    process.stderr.write(`${tool}: refused: ${error.code}: ${error.message}\n`);
    for (const detail of error.details) process.stderr.write(`- ${detail}\n`);
    return error.code === "usage-error" ? 2 : 1;
  }
  process.stderr.write(`${tool}: failed: ${error instanceof Error ? error.message : String(error)}\n`);
  return 1;
}
