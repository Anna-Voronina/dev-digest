import { constants, type Dirent } from 'node:fs';
import { open, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import picomatch from 'picomatch';
import type { LocalDocument, LocalDocumentReader, LocalDocumentText } from '@devdigest/shared';
import { EXCLUDED_DIRS } from '../../platform/clone-folders.js';
import { ExternalServiceError } from '../../platform/errors.js';

/** The paths that git stores as symlinks in a folder. Rejects when git can't tell. */
type ListSymlinkPathsFn = (folder: string) => Promise<Set<string>>;

/** The client gets this text. Git's own message stays in the error's `cause`, for the log. */
const SYMLINK_CHECK_FAILED_MESSAGE =
  "Git couldn't read the local copy of this repository, so its documents can't be listed. The API log says why.";

const EXCLUDED_FOLDERS: ReadonlySet<string> = new Set(EXCLUDED_DIRS);

/** What a globstar doesn't match. No glob can hold one, because globs are split at them. */
const LINE_BREAKS = /[\n\r\u2028\u2029]/g;

/** A private-use character: wildcards match it, and it is unlikely to be written in a glob. */
const LINE_BREAK_STAND_IN = '\uE000';

/** A fixed locale, so the order is the same on every computer. Ignores case. */
const PATH_COLLATOR = new Intl.Collator('en', { sensitivity: 'accent' });

/**
 * Finds and reads the Markdown documents of a clone. The clone is untrusted: a
 * stranger chooses its paths, symlinks and contents. So a document is always a
 * regular file that is reached without any symlink, and that git doesn't store as one.
 */
export class FileSystemDocumentReader implements LocalDocumentReader {
  private readonly matchesPattern: (path: string) => boolean;
  private readonly maxBytes: number;
  private readonly listSymlinkPaths: ListSymlinkPathsFn;

  /**
   * `pattern` holds one or more globs, separated by spaces. One that starts with `!`,
   * `!(` too, leaves out what the rest of it matches, wherever it stands.
   */
  constructor({
    pattern,
    maxBytes,
    listSymlinkPaths,
  }: {
    pattern: string;
    maxBytes: number;
    listSymlinkPaths: ListSymlinkPathsFn;
  }) {
    const globs = pattern.split(/\s+/).filter((glob) => glob !== '');

    this.matchesPattern = createPathMatcher(globs);
    this.maxBytes = maxBytes;
    this.listSymlinkPaths = listSymlinkPaths;
  }

  async listDocuments(root: string): Promise<LocalDocument[] | null> {
    let entries: Dirent[];

    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch (error) {
      if (isMissingEntry(error)) {
        return null;
      }

      throw error;
    }

    const documents: LocalDocument[] = [];
    await this.collectDocuments(root, '', entries, documents);

    if (documents.length === 0) {
      return documents;
    }

    // Asked once per list, and after the files were read.
    const symlinks = await this.findSymlinks(root);

    return documents
      .filter((document) => {
        return !symlinks.has(document.path);
      })
      .sort(comparePaths);
  }

  async readDocument(root: string, path: string): Promise<LocalDocumentText | null> {
    if (!isPlainRelativePath(path) || !this.isDocumentPath(path)) {
      return null;
    }

    try {
      const expected = join(await realpath(root), path);

      // A symlink anywhere in the path resolves to another one.
      if ((await realpath(expected)) !== expected) {
        return null;
      }

      const document = await this.readRegularFile(expected, path);

      if (!document) {
        return null;
      }

      // Inside the `try`: when git can't tell, the file may be a symlink, so it isn't used.
      const symlinks = await this.listSymlinkPaths(root);

      return symlinks.has(path) ? null : document;
    } catch {
      return null;
    }
  }

  /** For the list: a failed check is an error with a text of our own. */
  private async findSymlinks(root: string): Promise<Set<string>> {
    try {
      return await this.listSymlinkPaths(root);
    } catch (error) {
      const failure = new ExternalServiceError(SYMLINK_CHECK_FAILED_MESSAGE);
      failure.cause = error;

      throw failure;
    }
  }

  private isDocumentPath(path: string): boolean {
    const folders = path.split('/').slice(0, -1);

    return (
      path.endsWith('.md') &&
      !folders.some((folder) => EXCLUDED_FOLDERS.has(folder)) &&
      this.matchesPattern(path)
    );
  }

  /** Walks one folder. Files are read one after another, and no text is kept. */
  private async collectDocuments(
    root: string,
    folder: string,
    entries: Dirent[],
    documents: LocalDocument[],
  ): Promise<void> {
    for (const entry of entries) {
      const path = folder === '' ? entry.name : `${folder}/${entry.name}`;

      // A symlink is neither a directory nor a file here, so it is never followed.
      try {
        if (entry.isDirectory() && !EXCLUDED_FOLDERS.has(entry.name)) {
          const children = await readdir(join(root, path), { withFileTypes: true });
          await this.collectDocuments(root, path, children, documents);
        } else if (entry.isFile() && this.isDocumentPath(path)) {
          const document = await this.readRegularFile(join(root, path), path);

          if (document) {
            const { text: _text, ...listed } = document;
            documents.push(listed);
          }
        }
      } catch (error) {
        // Gone since its folder was listed, for example during a re-sync.
        if (!isMissingEntry(error)) {
          throw error;
        }
      }
    }
  }

  /** Null when it isn't a regular file. A file over the limit isn't read. */
  private async readRegularFile(fullPath: string, path: string): Promise<LocalDocumentText | null> {
    // NOFOLLOW: a symlink that replaced the file after the checks is refused.
    // NONBLOCK: opening a named pipe returns at once instead of waiting.
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
    const file = await open(fullPath, flags);

    try {
      const info = await file.stat();

      if (!info.isFile()) {
        return null;
      }

      if (info.size > this.maxBytes) {
        return { path, sizeBytes: info.size, characters: null, isBlank: false, text: null };
      }

      // Postgres refuses NUL characters in `jsonb`, where a run's trace is saved.
      const text = (await file.readFile('utf8')).replaceAll('\0', '\uFFFD');

      return {
        path,
        sizeBytes: info.size,
        characters: text.length,
        isBlank: text.trim() === '',
        text,
      };
    } finally {
      await file.close();
    }
  }
}

/** A test for the paths that one of the globs matches and no `!` glob leaves out. */
function createPathMatcher(globs: string[]): (path: string) => boolean {
  const included: string[] = [];
  const excluded: string[] = [];

  for (const glob of globs) {
    if (!glob.startsWith('!')) {
      included.push(glob);
    } else if (glob !== '!') {
      excluded.push(glob.slice(1));
    }
  }

  const isIncluded = picomatch(included, { dot: true });
  const isExcluded = picomatch(excluded, { dot: true });

  return (path) => {
    const matched = path.replace(LINE_BREAKS, LINE_BREAK_STAND_IN);

    return isIncluded(matched) && !isExcluded(matched);
  };
}

/** False for an absolute path and for one that could step out of its folder. */
function isPlainRelativePath(path: string): boolean {
  if (isAbsolute(path) || path.includes('\0')) {
    return false;
  }

  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

function isMissingEntry(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

/** Alphabetical order, ignoring case. Paths that differ only in case are in plain order. */
function comparePaths(first: LocalDocument, second: LocalDocument): number {
  const order = PATH_COLLATOR.compare(first.path, second.path);

  if (order !== 0) {
    return order;
  }

  if (first.path === second.path) {
    return 0;
  }

  return first.path < second.path ? -1 : 1;
}
