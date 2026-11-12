/**
 * The logical-finding identity used by the export-surface guard
 * (pi-workflow-simulator#91, mechanism ADR #89).
 *
 * A stable identity is `kind:module#symbol` where `symbol` is
 * `namespace.member` for namespace members. Line, column and byte offset never
 * enter the identity: they are diagnostics, so editing an unrelated line of a file
 * cannot launder a finding into a "new" one, and a genuine move cannot be hidden by
 * matching positions.
 */

/** The four issue kinds this guard governs (#88 D2). Order is part of the contract. */
export const GOVERNED_KINDS = Object.freeze(["exports", "types", "nsExports", "nsTypes"]);

/** The scan profiles, each a full independent knip run (#88 D2). */
export const PROFILES = Object.freeze(["default", "production"]);

/** knip kinds this guard does not govern; they stay visible as counts, never as findings. */
export const IGNORED_KINDS = Object.freeze([
  "dependencies",
  "devDependencies",
  "duplicates",
  "files",
  "optionalPeerDependencies",
  "unlisted",
  "unresolved",
]);

/** @type {ReadonlySet<string>} */
const GOVERNED = new Set(GOVERNED_KINDS);
/** @type {ReadonlySet<string>} */
const KNOWN = new Set([...GOVERNED_KINDS, ...IGNORED_KINDS]);

/** @param {string} kind */
export function isKnownKnipKind(kind) {
  return KNOWN.has(kind);
}

/**
 * Normalise a repository-relative POSIX module path.
 *
 * Throws on anything that cannot be a first-party module path: absolute paths,
 * Windows separators, parent escapes and the `#`/`:` separators used by the
 * identity grammar. Being strict here is what keeps the identity text unambiguous.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeModulePath(value) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError("module path must be a non-empty string");
  }
  if (value.includes("\\")) throw new TypeError(`module path must use POSIX separators: ${value}`);
  let path = value;
  while (path.startsWith("./")) path = path.slice(2);
  if (path.startsWith("/")) throw new TypeError(`module path must be repository-relative: ${value}`);
  if (path.split("/").includes("..")) throw new TypeError(`module path must not escape the root: ${value}`);
  if (path.includes("#") || path.includes(":")) throw new TypeError(`module path must not contain identity separators: ${value}`);
  if (path.length === 0) throw new TypeError(`module path is empty after normalisation: ${value}`);
  return path;
}

/**
 * The symbol slot of an identity. Namespace members are qualified because two
 * namespaces in one module may export the same member name.
 *
 * @param {string} name
 * @param {string | undefined} namespace
 */
export function symbolText(name, namespace) {
  return namespace === undefined || namespace === "" ? name : `${namespace}.${name}`;
}

/**
 * @param {string} kind
 * @param {string} module
 * @param {string} symbol
 * @returns {string}
 */
export function identityKey(kind, module, symbol) {
  if (!GOVERNED.has(kind)) throw new TypeError(`not a governed issue kind: ${kind}`);
  if (symbol.length === 0) throw new TypeError("symbol must be non-empty");
  return `${kind}:${normalizeModulePath(module)}#${symbol}`;
}

/**
 * Parse an identity string back into its three slots.
 *
 * @param {unknown} value
 * @returns {{ identity: string, kind: string, module: string, symbol: string }}
 */
export function parseIdentity(value) {
  if (typeof value !== "string") throw new TypeError("identity must be a string");
  const hash = value.indexOf("#");
  const colon = value.indexOf(":");
  if (colon <= 0 || hash <= colon + 1 || hash === value.length - 1) {
    throw new TypeError(`identity must look like kind:module#symbol: ${value}`);
  }
  const kind = value.slice(0, colon);
  if (!GOVERNED.has(kind)) throw new TypeError(`identity uses an ungoverned kind: ${value}`);
  const module = normalizeModulePath(value.slice(colon + 1, hash));
  const symbol = value.slice(hash + 1);
  if (symbol.includes("#")) throw new TypeError(`identity symbol must not contain '#': ${value}`);
  return { identity: value, kind, module, symbol };
}

/**
 * Does `module` sit inside the directory `prefix` (which always ends with '/')?
 *
 * @param {string} module
 * @param {string} prefix
 */
export function moduleHasPrefix(module, prefix) {
  return module.startsWith(prefix);
}
