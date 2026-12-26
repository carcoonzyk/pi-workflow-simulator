export const HOME_ROOT = "/absolute/project";
export const HOME_PLACEHOLDER = "/absolute/project";
export const ONEDEV_HOST = /(?:www\.)?onedev\.test/g;
export const NEUTRAL_HOST = "example.com";
export const USER_PLACEHOLDER = "project-owner";

const OWNER_FIELD = /("owner"\s*:\s*")((?:\\.|[^"\\])*)(")/g;
const EXPORT_SURFACE_JSON = /^config\/export-surface\/(?:.*\/)?[^/]+\.json$/;

export function isBinary(buffer) {
  return buffer.includes(0);
}

export function decodeUtf8(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return null;
  }
}

function replaceSensitive(text) {
  return text
    .split(HOME_ROOT)
    .join(HOME_PLACEHOLDER)
    .split("carcoonzyk")
    .join(USER_PLACEHOLDER)
    .replace(ONEDEV_HOST, NEUTRAL_HOST);
}

export function sanitizeText(path, text) {
  if (path === "LICENSE") return text;
  if (!EXPORT_SURFACE_JSON.test(path)) return replaceSensitive(text);
  let output = "";
  let last = 0;
  OWNER_FIELD.lastIndex = 0;
  let match = OWNER_FIELD.exec(text);
  while (match !== null) {
    output += replaceSensitive(text.slice(last, match.index));
    output += match[1] + match[2] + match[3];
    last = match.index + match[0].length;
    match = OWNER_FIELD.exec(text);
  }
  output += replaceSensitive(text.slice(last));
  return output;
}

export function sanitizeBuffer(path, buffer) {
  if (isBinary(buffer)) return buffer;
  const text = decodeUtf8(buffer);
  if (text === null) return buffer;
  const sanitized = sanitizeText(path, text);
  return sanitized === text ? buffer : Buffer.from(sanitized, "utf8");
}
