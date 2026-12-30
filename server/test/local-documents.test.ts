import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { FileSystemDocumentReader } from '../src/adapters/local-documents/index.js';
import { listSymlinkPaths } from '../src/adapters/git/simple-git.js';
import { ExternalServiceError } from '../src/platform/errors.js';

const DEFAULT_PATTERN = '**/{specs,docs,insights}/**/*.md **/INSIGHTS.md';
const MAX_BYTES = 102_400;

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

async function createFolder(files: Record<string, string> = {}): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'devdigest-documents-'));
  folders.push(folder);

  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }

  return folder;
}

function createReader(pattern: string = DEFAULT_PATTERN, listLinks = listSymlinkPaths) {
  return new FileSystemDocumentReader({ pattern, maxBytes: MAX_BYTES, listSymlinkPaths: listLinks });
}

async function listPaths(root: string, pattern?: string): Promise<string[] | undefined> {
  const documents = await createReader(pattern).listDocuments(root);

  return documents?.map((document) => document.path);
}

function runGit(folder: string, args: string[]): void {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
    cwd: folder,
    stdio: 'ignore',
  });
}

describe('which files are documents', () => {
  it('finds .md files at any depth of specs, docs and insights, and INSIGHTS.md anywhere, but not in skipped folders', async () => {
    const root = await createFolder({
      'specs/auth.md': 'a',
      'server/docs/deep/er/model.md': 'a',
      'client/insights/notes.md': 'a',
      'INSIGHTS.md': 'a',
      'server/src/INSIGHTS.md': 'a',
      '.devdigest/specs/hidden.md': 'a',
      'README.md': 'a',
      'src/guide.md': 'a',
      'docs/notes.txt': 'a',
      'node_modules/pkg/docs/a.md': 'a',
      'vendor/docs/a.md': 'a',
      'dist/docs/a.md': 'a',
      'build/docs/a.md': 'a',
      'coverage/docs/a.md': 'a',
      '.next/docs/a.md': 'a',
      'out/docs/a.md': 'a',
      'server/node_modules/INSIGHTS.md': 'a',
    });

    expect((await listPaths(root))?.sort()).toEqual(
      [
        '.devdigest/specs/hidden.md',
        'INSIGHTS.md',
        'client/insights/notes.md',
        'server/docs/deep/er/model.md',
        'server/src/INSIGHTS.md',
        'specs/auth.md',
      ].sort(),
    );
    await expect(createReader().readDocument(root, 'vendor/docs/a.md')).resolves.toBeNull();
    await expect(createReader().readDocument(root, 'README.md')).resolves.toBeNull();
  });

  it('uses another pattern of several globs instead of the default, still without skipped folders and other files', async () => {
    const root = await createFolder({
      'README.md': 'a',
      'guides/a.md': 'a',
      'guides/a.txt': 'a',
      'specs/auth.md': 'a',
      'node_modules/guides/b.md': 'a',
    });

    expect(await listPaths(root, 'README.md **/guides/*')).toEqual(['guides/a.md', 'README.md']);
  });

  it.each<[string, string, string[]]>([
    ['the leaving-out glob comes second', '**/*.md !**/drafts/**', ['docs/a.md', 'guides/b.md']],
    ['the leaving-out glob comes first', '!**/drafts/** **/*.md', ['docs/a.md', 'guides/b.md']],
    ['every glob starts with "!"', '!**/drafts/** !guides/**', []],
    ['there is a lone "!" beside another glob', '! guides/*.md', ['guides/b.md']],
  ])('leaves files out when %s', async (_name, pattern, expected) => {
    const root = await createFolder({ 'docs/a.md': 'a', 'docs/drafts/c.md': 'a', 'guides/b.md': 'a' });

    expect(await listPaths(root, pattern)).toEqual(expected);
  });

  it('takes "!(a|b)/**" as leaving out the top folders a and b only', async () => {
    const root = await createFolder({
      'a/x.md': 'a',
      'b/x.md': 'a',
      'ab/x.md': 'a',
      'api/x.md': 'a',
      'docs/a/x.md': 'a',
    });

    expect(await listPaths(root, '**/*.md !(a|b)/**')).toEqual(['ab/x.md', 'api/x.md', 'docs/a/x.md']);
  });

  it('lists paths alphabetically, ignoring case', async () => {
    const root = await createFolder({ 'docs/b.md': 'a', 'docs/C.md': 'a', 'docs/A.md': 'a', 'Specs/z.md': 'a' });

    expect(await listPaths(root, '**/*.md')).toEqual(['docs/A.md', 'docs/b.md', 'docs/C.md', 'Specs/z.md']);
  });

  it('keeps the real path of a folder whose name has a line break or U+2028', async () => {
    const root = await createFolder({ 'docs/two\nlines/a.md': 'first', 'sep\u2028arated/docs/b.md': 'second' });

    expect((await listPaths(root))?.sort()).toEqual(['docs/two\nlines/a.md', 'sep\u2028arated/docs/b.md']);
    await expect(createReader().readDocument(root, 'docs/two\nlines/a.md')).resolves.toMatchObject({ text: 'first' });
  });
});

describe('reading stays inside the local copy', () => {
  it('neither lists nor reads through "..", an absolute path or a symlink, also one that points inside', async () => {
    const outside = await createFolder({ 'docs/secret.md': 'SECRET' });
    const root = await createFolder({ 'docs/real.md': 'real', 'other/inner.md': 'inner' });
    await symlink(join(outside, 'docs', 'secret.md'), join(root, 'docs', 'link-out.md'));
    await symlink(join(root, 'docs', 'real.md'), join(root, 'docs', 'link-in.md'));
    await symlink(join(outside, 'docs'), join(root, 'docs', 'folder-out'));
    await symlink(join(root, 'docs'), join(root, 'specs'));
    const reader = createReader();

    expect(await listPaths(root)).toEqual(['docs/real.md']);
    await expect(reader.readDocument(root, 'docs/real.md')).resolves.toMatchObject({ text: 'real' });

    for (const path of [
      'docs/link-out.md',
      'docs/link-in.md',
      'docs/folder-out/secret.md',
      'specs/real.md',
      'docs/../docs/real.md',
      `../${outside.split('/').pop()}/docs/secret.md`,
      join(outside, 'docs', 'secret.md'),
      join(root, 'docs', 'real.md'),
    ]) {
      await expect(reader.readDocument(root, path), path).resolves.toBeNull();
    }
  });

  it('works when the root itself is a symlink, and answers null for a root that does not exist', async () => {
    const root = await createFolder({ 'docs/a.md': 'text' });
    const holder = await createFolder();
    const linkedRoot = join(holder, 'linked');
    await symlink(root, linkedRoot);

    expect(await listPaths(linkedRoot)).toEqual(['docs/a.md']);
    await expect(createReader().readDocument(linkedRoot, 'docs/a.md')).resolves.toMatchObject({ text: 'text' });
    await expect(createReader().listDocuments(join(holder, 'gone'))).resolves.toBeNull();
  });

  it('neither lists nor waits for a named pipe', async () => {
    const root = await createFolder({ 'docs/a.md': 'text' });
    execFileSync('mkfifo', [join(root, 'docs', 'pipe.md')]);

    expect(await listPaths(root)).toEqual(['docs/a.md']);
    await expect(createReader().readDocument(root, 'docs/pipe.md')).resolves.toBeNull();
  });

  it('rejects the list when a folder cannot be read, instead of leaving it out', async () => {
    const root = await createFolder({ 'docs/a.md': 'text', 'docs/locked/b.md': 'text' });
    await chmod(join(root, 'docs', 'locked'), 0o000);

    try {
      await expect(createReader().listDocuments(root)).rejects.toMatchObject({ code: 'EACCES' });
    } finally {
      await chmod(join(root, 'docs', 'locked'), 0o755);
    }
  });
});

describe('size, text and NUL characters', () => {
  it('reads a file of exactly 100 KB, but not one byte more, and replaces NUL characters', async () => {
    const root = await createFolder({
      'docs/limit.md': 'x'.repeat(MAX_BYTES),
      'docs/over.md': 'x'.repeat(MAX_BYTES + 1),
      'docs/blank.md': ' \n\t\r\n',
      'docs/nul.md': 'a\0b',
    });
    const reader = createReader();

    await expect(reader.readDocument(root, 'docs/limit.md')).resolves.toMatchObject({
      sizeBytes: MAX_BYTES,
      characters: MAX_BYTES,
    });
    await expect(reader.readDocument(root, 'docs/over.md')).resolves.toMatchObject({
      sizeBytes: MAX_BYTES + 1,
      characters: null,
      text: null,
    });
    await expect(reader.readDocument(root, 'docs/blank.md')).resolves.toMatchObject({ isBlank: true });
    await expect(reader.readDocument(root, 'docs/nul.md')).resolves.toMatchObject({ text: 'a\uFFFDb' });
  });
});

describe('files that git stores as symlinks', () => {
  const linkNames = [
    'docs/link.md',
    'docs/with space.md',
    'docs/[x]*.md',
    'docs/-leading.md',
    'docs/a\ttab.md',
    'docs/a\nbreak.md',
    'docs/für.md',
  ];

  /** A clone as `core.symlinks=false` leaves it: each link is a small text file with its target. */
  async function createCloneWithLinks(): Promise<string> {
    const origin = await createFolder({ 'docs/real.md': 'real' });
    runGit(origin, ['init', '-q']);

    for (const name of linkNames) {
      await symlink('real.md', join(origin, name));
    }

    runGit(origin, ['add', '-A']);
    runGit(origin, ['commit', '-qm', 'links']);
    const clone = await createFolder();
    runGit(clone, ['clone', '-q', '-c', 'core.symlinks=false', origin, 'copy']);

    return join(clone, 'copy');
  }

  it('neither lists nor reads a committed link that the clone holds as a small text file', async () => {
    const clone = await createCloneWithLinks();
    const reader = createReader();

    expect(await listPaths(clone)).toEqual(['docs/real.md']);

    for (const name of linkNames) {
      await expect(reader.readDocument(clone, name), JSON.stringify(name)).resolves.toBeNull();
    }

    await expect(reader.readDocument(clone, 'docs/real.md')).resolves.toMatchObject({ text: 'real' });
  });

  it('lists the files of a folder without a .git of its own, although it lies in another repository', async () => {
    const parent = await createFolder({ 'child/docs/a.md': 'text' });
    runGit(parent, ['init', '-q']);

    expect(await listPaths(join(parent, 'child'))).toEqual(['docs/a.md']);
  });

  it('when git cannot tell, reads nothing and fails the list with a text of our own', async () => {
    const root = await createFolder({ 'docs/a.md': 'text' });
    const cause = new Error('fatal: GIT-DETAIL');
    const reader = createReader(DEFAULT_PATTERN, async () => {
      throw cause;
    });

    await expect(reader.readDocument(root, 'docs/a.md')).resolves.toBeNull();
    const failure = await reader.listDocuments(root).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ExternalServiceError);
    expect((failure as ExternalServiceError).message).toBe(
      "Git couldn't read the local copy of this repository, so its documents can't be listed. The API log says why.",
    );
    expect((failure as ExternalServiceError).details).toBeUndefined();
    expect((failure as ExternalServiceError).cause).toBe(cause);
  });

  it('does not ask git when there is no document', async () => {
    const root = await createFolder({ 'README.md': 'text' });
    const listLinks = vi.fn(async () => new Set<string>());

    await expect(createReader(DEFAULT_PATTERN, listLinks).listDocuments(root)).resolves.toEqual([]);
    expect(listLinks).not.toHaveBeenCalled();
  });
});
