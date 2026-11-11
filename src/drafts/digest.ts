import { createHash } from "node:crypto";

/**
 * The draft writer's one content digest (identity #42 section 1: the content sha
 * *is* the revision).
 *
 * Kept in a single place so the writer, the reader and the archive check can
 * never disagree about which bytes a digest describes: every caller passes the
 * exact buffer it wrote or read, never a re-serialisation.
 */
export function sha256OfBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
