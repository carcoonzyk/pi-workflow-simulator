/**
 * RFC6901 JSON Pointer resolution (#39 Q3/Q8).
 *
 * Two facts are kept apart: "the path exists" and "the value is undefined". A
 * pointer resolves against *own* properties only, so `absent` means "no own
 * property at this path" (the prototype chain is not evidence) and `exists` stays
 * true for a `null` value. Array indices follow RFC6901: no leading zeros, and an
 * index must really be inside the array.
 */
import { isRecord } from "../contracts/primitives.ts";

export type JsonPointerParse =
  | { readonly ok: true; readonly tokens: readonly string[] }
  | { readonly ok: false; readonly message: string };

export interface JsonPointerHit {
  readonly present: boolean;
  readonly value?: unknown;
}

/** `""` is the whole document; anything else must be `/token` sequences. */
export function parseJsonPointer(path: string): JsonPointerParse {
  if (path === "") return { ok: true, tokens: [] };
  if (!path.startsWith("/")) {
    return { ok: false, message: `'${path}' is not an RFC6901 JSON pointer: it must be empty (the whole document) or start with '/'` };
  }
  const tokens: string[] = [];
  for (const raw of path.slice(1).split("/")) {
    let token = "";
    for (let index = 0; index < raw.length; index += 1) {
      const char = raw[index] as string;
      if (char !== "~") {
        token += char;
        continue;
      }
      const next = raw[index + 1];
      if (next === "0") {
        token += "~";
        index += 1;
        continue;
      }
      if (next === "1") {
        token += "/";
        index += 1;
        continue;
      }
      return {
        ok: false,
        message: `'${path}' has an invalid escape '~${next ?? ""}' at character ${index}; RFC6901 allows only ~0 (for '~') and ~1 (for '/')`,
      };
    }
    tokens.push(token);
  }
  return { ok: true, tokens };
}

function isArrayIndex(token: string): boolean {
  if (token === "0") return true;
  if (token === "" || token.startsWith("0")) return false;
  for (const char of token) {
    if (char < "0" || char > "9") return false;
  }
  return true;
}

/** Walks own properties; returns `{present:false}` as soon as a token is missing. */
export function resolveJsonPointer(root: unknown, tokens: readonly string[]): JsonPointerHit {
  let current = root;
  for (const token of tokens) {
    if (Array.isArray(current)) {
      if (!isArrayIndex(token)) return { present: false };
      const index = Number(token);
      if (index >= current.length) return { present: false };
      current = current[index];
      continue;
    }
    if (!isRecord(current)) return { present: false };
    if (!Object.hasOwn(current, token)) return { present: false };
    current = current[token];
  }
  return { present: true, value: current };
}
