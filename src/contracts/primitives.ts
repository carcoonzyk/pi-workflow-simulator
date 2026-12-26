import { isAbsolute } from "node:path";

const SHA256_HEX = /^[0-9a-f]{64}$/;
const COMMIT_SHA_HEX = /^[0-9a-f]{40}$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** SHA-256 digests are stored lowercase hex; uppercase or "sha256:" prefixes are rejected. */
export function isSha256Hex(value: unknown): value is string {
  return typeof value === "string" && SHA256_HEX.test(value);
}

/** Full 40-character git commit, no abbreviations. */
export function isCommitShaHex(value: unknown): value is string {
  return typeof value === "string" && COMMIT_SHA_HEX.test(value);
}

export function isAbsolutePath(value: unknown): value is string {
  return isNonEmptyString(value) && isAbsolute(value);
}

export function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}
