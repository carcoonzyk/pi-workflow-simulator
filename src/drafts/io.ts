import { linkSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";

/**
 * The filesystem seam the draft writer publishes through (ticket #72).
 *
 * The writer's invariant is an *ordering* of filesystem effects - bytes are complete
 * before a final name becomes visible - so the operations whose order matters are
 * named here instead of being imported ad hoc by the writer. The default is plain
 * `node:fs` (`NODE_FS_IO`), which is what production uses; a test can hand the
 * writer a seam that dies or refuses at one exact operation and observe the tree
 * afterwards, instead of racing two processes and hoping the window opens.
 *
 * The seam is deliberately narrow: directory inspection and creation stay in
 * `layout.ts`, because they decide *which* tree is written, not *when* a name
 * becomes visible. `writeFileExclusive` is the one primitive that publishes bytes
 * and a name in the same call (`open(O_CREAT|O_EXCL)` then `write`), which is
 * exactly the window this ticket removes from the archive path.
 */
export interface DraftIo {
  /** Reads a whole file; a missing file throws an ENOENT `ErrnoException`. */
  readFile(path: string): Uint8Array;
  /** Creates `path` exclusively and writes every byte; an existing name throws EEXIST. */
  writeFileExclusive(path: string, bytes: Uint8Array): void;
  /** Replaces `to` with `from` atomically (the current-draft publication). */
  rename(from: string, to: string): void;
  /** Hard-links `from` to `to`; an existing `to` throws EEXIST (the archive publication). */
  link(from: string, to: string): void;
  /** Removes one staging fragment. */
  unlink(path: string): void;
}

/** Production seam: the writer's only door to `node:fs`. */
export const NODE_FS_IO: DraftIo = {
  readFile: (path) => readFileSync(path),
  writeFileExclusive: (path, bytes) => {
    writeFileSync(path, bytes, { flag: "wx" });
  },
  rename: (from, to) => {
    renameSync(from, to);
  },
  link: (from, to) => {
    linkSync(from, to);
  },
  unlink: (path) => {
    unlinkSync(path);
  },
};
