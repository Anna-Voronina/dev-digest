import { constants, type Dirent } from 'node:fs';
import { open, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import picomatch from 'picomatch';
import type { LocalDocument, LocalDocumentReader, LocalDocumentText } from '@devdigest/shared';
import { EXCLUDED_DIRS } from '../../platform/clone-folders.js';

const EXCLUDED_FOLDERS: ReadonlySet<string> = new Set(EXCLUDED_DIRS);

/**
 * Finds and reads the Markdown documents of a clone. The clone is untrusted: a
 * stranger chooses its paths, symlinks and contents. So a document is always a
 * regular file that is reached without any symlink.
 */
export class FileSystemDocumentReader implements LocalDocumentReader {
  private readonly matchesPattern: (path: string) => boolean;
  private readonly maxBytes: number;

  /** `pattern` holds one or more globs, separated by spaces. */
  constructor({ pattern, maxBytes }: { pattern: string; maxBytes: number }) {
    const globs = pattern.split(/\s+/).filter((glob) => glob !== '');

    this.matchesPattern = picomatch(globs, { dot: true });
    this.maxBytes = maxBytes;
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

    return documents.sort(comparePaths);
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

      return await this.readRegularFile(expected, path);
    } catch {
      return null;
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

/** Plain string order, so the list is the same on every computer. */
function comparePaths(first: LocalDocument, second: LocalDocument): number {
  if (first.path === second.path) {
    return 0;
  }

  return first.path < second.path ? -1 : 1;
}
