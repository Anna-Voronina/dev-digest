import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, onTestFinished, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, mkdir, writeFile, readFile, access, chmod, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { SimpleGitClient, UnsafeClonePathError } from '../src/adapters/git/simple-git.js';

/**
 * S1 (security hardening) — the adapter's own line of defence:
 * clone paths stay inside cloneDir, and the GitHub token never lands in a
 * clone's `.git/config`.
 */

const GIT = 'git';
const run = (cwd: string, ...args: string[]) =>
  execFileSync(GIT, args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
    .toString()
    .trim();

let work: string;
let cloneDir: string;
let upstream: string;

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'dd-git-safety-'));
  cloneDir = join(work, 'clones');
  upstream = join(work, 'upstream');
  await mkdir(upstream);
  run(upstream, 'init', '-q', '-b', 'main');
  run(upstream, 'config', 'user.email', 't@example.com');
  run(upstream, 'config', 'user.name', 't');
  await writeFile(join(upstream, 'README.md'), 'hello\n');
  run(upstream, 'add', '.');
  run(upstream, 'commit', '-q', '-m', 'init');
});

afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

describe('SimpleGitClient.clonePathFor', () => {
  const client = () => new SimpleGitClient('/tmp/dd-clones');

  it('maps owner/name under cloneDir', () => {
    expect(client().clonePathFor({ owner: 'acme', name: 'widgets' })).toBe('/tmp/dd-clones/acme/widgets');
  });

  it.each([
    { owner: '..', name: 'node_modules' },
    { owner: 'acme', name: '..' },
    { owner: '.', name: 'x' },
    { owner: 'a/b', name: 'c' },
    { owner: 'acme', name: '../../etc' },
    { owner: '', name: 'x' },
    { owner: 'acme', name: 'x\0y' },
  ])('throws for %o before touching the filesystem', (ref) => {
    expect(() => client().clonePathFor(ref)).toThrow(UnsafeClonePathError);
  });
});

describe('SimpleGitClient.clone', () => {
  it('clones with a token configured, without writing the token into .git/config', async () => {
    const token = 'ghp_TESTTOKENSHOULDNEVERPERSIST';
    const client = new SimpleGitClient(cloneDir, { getToken: async () => token });
    const { path } = await client.clone({ owner: 'acme', name: 'widgets' }, upstream, { depth: 1 });

    expect(path).toBe(join(cloneDir, 'acme', 'widgets'));
    expect(await readFile(join(path, 'README.md'), 'utf8')).toBe('hello\n');
    const config = await readFile(join(path, '.git', 'config'), 'utf8');
    expect(config).not.toContain(token);
    expect(config).not.toContain('extraHeader');
    expect(config).not.toContain('Authorization');
  });

  it('scrubs a PAT left in origin by a pre-S1 clone on the next fetch', async () => {
    const dest = join(cloneDir, 'legacy', 'repo');
    await mkdir(join(cloneDir, 'legacy'), { recursive: true });
    run(work, 'clone', '-q', upstream, dest);
    run(dest, 'remote', 'set-url', 'origin', 'https://x-access-token:ghp_OLD@github.com/legacy/repo.git');

    // The fetch must fail on this computer, without the developer's git setup:
    // a proxy that nothing listens on, no credential helper, no prompt, and an
    // empty home folder in place of the global config.
    for (const name of ['HOME', 'XDG_CONFIG_HOME']) {
      vi.stubEnv(name, work);
    }
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    run(dest, 'config', 'http.proxy', 'http://127.0.0.1:1');
    // An empty value drops the helpers that the system config names.
    run(dest, 'config', 'credential.helper', '');
    run(dest, 'config', 'core.askPass', '');

    const client = new SimpleGitClient(cloneDir);
    // The scrub must already have happened when the fetch fails.
    const failure = await client.clone({ owner: 'legacy', name: 'repo' }, 'unused').then(
      () => null,
      (error: Error) => error,
    );

    // Only the proxy's address: the rest of the text differs between curl versions.
    expect(failure?.message).toContain('127.0.0.1');
    expect(run(dest, 'remote', 'get-url', 'origin')).toBe('https://github.com/legacy/repo.git');
  });

  it('never removes anything outside cloneDir for a traversal ref', async () => {
    const sentinel = join(work, 'sentinel');
    await mkdir(sentinel);
    const client = new SimpleGitClient(cloneDir);
    await expect(client.clone({ owner: '..', name: 'sentinel' }, upstream)).rejects.toThrow(UnsafeClonePathError);
    await expect(access(sentinel)).resolves.toBeUndefined();
  });
});

describe('SimpleGitClient.diffNameOnly', () => {
  /** Keeps the developer's global git config out, for the commands of the test and of the adapter. */
  function useEmptyHome(): void {
    for (const name of ['HOME', 'XDG_CONFIG_HOME']) {
      vi.stubEnv(name, work);
    }
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
  }

  it('lists both paths of a rename, and unusual names as they are', async () => {
    useEmptyHome();
    const repo = join(cloneDir, 'acme', 'diffed');
    await mkdir(join(repo, 'src'), { recursive: true });
    run(repo, 'init', '-q', '-b', 'main');
    run(repo, 'config', 'user.email', 't@example.com');
    run(repo, 'config', 'user.name', 't');
    await writeFile(join(repo, 'src', 'old.ts'), 'export const moved = 1;\n');
    run(repo, 'add', '.');
    run(repo, 'commit', '-q', '-m', 'first');
    const base = run(repo, 'rev-parse', 'HEAD');

    run(repo, 'mv', 'src/old.ts', 'src/new.ts');
    const names = ['src/ü.ts', 'src/with space.ts', 'src/two\nlines.ts'];
    for (const name of names) {
      await writeFile(join(repo, name), 'export const added = 1;\n');
    }
    run(repo, 'add', '.');
    run(repo, 'commit', '-q', '-m', 'second');
    const client = new SimpleGitClient(cloneDir);

    const paths = await client.diffNameOnly({ owner: 'acme', name: 'diffed' }, base, 'HEAD');

    expect(paths.sort()).toEqual([...names, 'src/new.ts', 'src/old.ts'].sort());
    await expect(client.diffNameOnly({ owner: 'acme', name: 'diffed' }, base, base)).resolves.toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The re-sync, with real repositories. Each test has its own folder under the
// system's temporary folder: `sync` runs `reset --hard` and `clean`.
// ---------------------------------------------------------------------------

const REF = { owner: 'acme', name: 'widgets' };
/** Root reads and writes a file whatever its mode says. */
const IS_ROOT = process.getuid?.() === 0;
const REAL_GIT = execFileSync('/bin/sh', ['-c', 'command -v git']).toString().trim();

let sandbox: string;

async function createSandbox(): Promise<void> {
  // A git variable of the caller would point every command at another repository.
  if (process.env.GIT_DIR || process.env.GIT_WORK_TREE) {
    throw new Error('GIT_DIR or GIT_WORK_TREE is set, so these tests must not run');
  }

  sandbox = await mkdtemp(join(tmpdir(), 'dd-git-resync-'));
  await mkdir(join(sandbox, 'home'));

  for (const name of ['HOME', 'XDG_CONFIG_HOME']) {
    vi.stubEnv(name, join(sandbox, 'home'));
  }
}

async function removeSandbox(): Promise<void> {
  vi.unstubAllEnvs();
  await rm(sandbox, { recursive: true, force: true });
}

/** Call this before anything that changes a clone. */
function assertInSandbox(folder: string): void {
  if (!sandbox.startsWith(join(tmpdir(), 'dd-git-resync-'))) {
    throw new Error(`The sandbox isn't in the temporary folder: ${sandbox}`);
  }
  if (!folder.startsWith(sandbox + sep)) {
    throw new Error(`Refusing to work outside the sandbox: ${folder}`);
  }
}

function createClient(cloneRoot = join(sandbox, 'clones')): SimpleGitClient {
  assertInSandbox(cloneRoot);

  return new SimpleGitClient(cloneRoot);
}

async function writeFiles(folder: string, files: Record<string, string>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(folder, name)), { recursive: true });
    await writeFile(join(folder, name), content);
  }
}

async function commitFiles(repository: string, files: Record<string, string>): Promise<string> {
  await writeFiles(repository, files);
  run(repository, 'add', '-A', '-f');
  run(repository, 'commit', '-q', '--allow-empty', '-m', 'change');

  return run(repository, 'rev-parse', 'HEAD');
}

async function createRepository(
  folder: string,
  files: Record<string, string> | null,
  branch = 'main',
): Promise<string> {
  assertInSandbox(folder);
  await mkdir(folder, { recursive: true });
  run(folder, 'init', '-q', '-b', branch);
  run(folder, 'config', 'user.email', 't@example.com');
  run(folder, 'config', 'user.name', 't');

  if (files) {
    await commitFiles(folder, files);
  }

  return folder;
}

/** A source repository and a shallow clone of it, made the way the app makes one. */
async function createClone(
  files: Record<string, string> = { 'README.md': 'first\n' },
  options: { branch?: string; cloneRoot?: string; ref?: typeof REF } = {},
) {
  const ref = options.ref ?? REF;
  const source = await createRepository(join(sandbox, 'sources', ref.name), files, options.branch);
  const client = createClient(options.cloneRoot);
  const url = `file://${source}`;
  const { path } = await client.clone(ref, url, { depth: 1 });
  assertInSandbox(path);

  return { source, client, path, url, ref };
}

/** The working tree of a clone, without its `.git`. */
async function listTree(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });

  return entries
    .filter((entry) => {
      return !entry.isDirectory();
    })
    .map((entry) => {
      return join(entry.parentPath, entry.name).slice(folder.length + 1);
    })
    .filter((file) => {
      return file !== '.git' && !file.startsWith(`.git${sep}`);
    })
    .sort();
}

/**
 * Puts a `git` script first on `PATH`. `body` is shell code that runs before the
 * real git; `$dir` is the script's folder, for marker files and logs.
 */
async function wrapGit(body: string): Promise<string> {
  const folder = join(sandbox, 'bin');
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, 'git'),
    `#!/bin/sh\ndir='${folder}'\n${body}\nexec '${REAL_GIT}' "$@"\n`,
  );
  await chmod(join(folder, 'git'), 0o755);
  vi.stubEnv('PATH', `${folder}:${process.env.PATH}`);

  return folder;
}

describe('SimpleGitClient: git never works on a parent folder', () => {
  beforeEach(createSandbox);
  afterEach(removeSandbox);

  /** An outer repository with work in progress, and a clone root inside it. */
  async function createOuter() {
    const outer = await createRepository(join(sandbox, 'outer'), { 'own.txt': 'committed\n' });
    run(outer, 'remote', 'add', 'origin', 'https://x-access-token:ghp_OUTER@github.com/outer/repo.git');
    // Nothing listens there, so a fetch that got this far can't leave the computer.
    run(outer, 'config', 'http.proxy', 'http://127.0.0.1:1');
    run(outer, 'config', 'credential.helper', '');
    run(outer, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    await writeFile(join(outer, 'own.txt'), 'uncommitted\n');
    await writeFile(join(outer, 'notes.txt'), 'untracked\n');

    return { outer, cloneRoot: join(outer, 'clones') };
  }

  async function describeOuter(outer: string) {
    return {
      head: run(outer, 'symbolic-ref', 'HEAD') + run(outer, 'rev-parse', 'HEAD'),
      changed: await readFile(join(outer, 'own.txt'), 'utf8'),
      untracked: await readFile(join(outer, 'notes.txt'), 'utf8'),
      refs: run(outer, 'for-each-ref'),
      config: await readFile(join(outer, '.git', 'config'), 'utf8'),
    };
  }

  const METHODS: [string, (client: SimpleGitClient) => Promise<unknown>][] = [
    ['fetchPullHead', (client) => {
      return client.fetchPullHead(REF, 1);
    }],
    ['sync', (client) => {
      return client.sync(REF, 'main');
    }],
    ['getDefaultBranch', (client) => {
      return client.getDefaultBranch(REF);
    }],
    ['currentHead', (client) => {
      return client.currentHead(REF);
    }],
    ['diff', (client) => {
      return client.diff(REF, 'HEAD', 'HEAD');
    }],
    ['diffNameOnly', (client) => {
      return client.diffNameOnly(REF, 'HEAD~0', 'HEAD');
    }],
    ['blame', (client) => {
      return client.blame(REF, 'own.txt');
    }],
    ['log', (client) => {
      return client.log(REF);
    }],
  ];

  it.each(METHODS)('`%s` rejects for a missing folder and one without `.git`', async (_name, call) => {
    const { outer, cloneRoot } = await createOuter();
    const client = createClient(cloneRoot);
    const dest = client.clonePathFor(REF);
    assertInSandbox(dest);
    const before = await describeOuter(outer);

    await expect(client.hasClone(REF)).resolves.toBe(false);
    await expect(call(client)).rejects.toThrow();
    expect(await describeOuter(outer)).toEqual(before);

    await writeFiles(dest, { 'own.txt': 'a file of a clone\n' });

    await expect(client.hasClone(REF)).resolves.toBe(false);
    await expect(call(client)).rejects.toThrow();
    expect(await describeOuter(outer)).toEqual(before);
    await expect(readFile(join(dest, 'own.txt'), 'utf8')).resolves.toBe('a file of a clone\n');
  });

  it('works in a real clone inside an outer repository, and leaves the outer files alone', async () => {
    const { outer, cloneRoot } = await createOuter();
    // The outer repository is on `main`, so a `trunk` can only come from the source.
    const { client, source, path } = await createClone(undefined, { cloneRoot, branch: 'trunk' });
    const first = run(source, 'rev-parse', 'HEAD');
    const next = await commitFiles(source, { 'added.txt': 'new\n' });
    run(source, 'update-ref', 'refs/pull/7/head', next);
    const before = await describeOuter(outer);

    await expect(client.hasClone(REF)).resolves.toBe(true);
    await expect(client.getDefaultBranch(REF)).resolves.toBe('trunk');
    await client.fetchPullHead(REF, 7);
    expect(run(path, 'rev-parse', 'refs/heads/pr-7')).toBe(next);
    await expect(client.sync(REF, 'trunk')).resolves.toEqual({ head: next });

    await expect(client.currentHead(REF)).resolves.toBe(next);
    await expect(client.log(REF)).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ sha: next })]));
    expect(await listTree(path)).toEqual(['README.md', 'added.txt']);
    const diff = await client.diff(REF, first, next);
    expect(diff.files.map((file) => file.path)).toEqual(['added.txt']);
    await expect(client.diffNameOnly(REF, first, next)).resolves.toEqual(['added.txt']);
    await expect(client.blame(REF, 'README.md')).resolves.toEqual([expect.objectContaining({ line: 1, sha: first })]);
    expect(await describeOuter(outer)).toEqual(before);
  });

  const METHODS_AND_CLONE: typeof METHODS = [
    ...METHODS,
    ['clone', (client) => {
      return client.clone(REF, `file://${join(sandbox, 'sources', REF.name)}`);
    }],
  ];

  it.each(METHODS_AND_CLONE)('`%s` rejects for a clone whose complete `.git` is damaged', async (_name, call) => {
    const { outer, cloneRoot } = await createOuter();
    const { client, path } = await createClone(undefined, { cloneRoot });
    await writeFile(join(path, '.git', 'HEAD'), 'broken\n');
    await writeFile(join(path, 'leftover.txt'), 'kept\n');
    const before = await describeOuter(outer);

    await expect(client.hasClone(REF)).resolves.toBe(false);
    await expect(call(client)).rejects.toThrow(/No git clone/);

    expect(await describeOuter(outer)).toEqual(before);
    expect(await listTree(path)).toEqual(['README.md', 'leftover.txt']);
    await expect(readFile(join(path, '.git', 'HEAD'), 'utf8')).resolves.toBe('broken\n');
  });

  it('clones again when the folder has files but no `.git`', async () => {
    const { client, path, url } = await createClone();
    await rm(join(path, '.git'), { recursive: true });
    await writeFile(join(path, 'leftover.txt'), 'old\n');

    await client.clone(REF, url, { depth: 1 });

    await expect(client.hasClone(REF)).resolves.toBe(true);
    expect(await listTree(path)).toEqual(['README.md']);
  });
});

describe('SimpleGitClient: a broken clone', () => {
  beforeEach(createSandbox);
  afterEach(removeSandbox);

  /** A folder that git would take for a bare repository, whose config names programs. */
  async function writeBareLookalike(folder: string): Promise<string> {
    const marker = join(sandbox, 'program-ran');
    const program = join(sandbox, 'marker.sh');
    await writeFile(program, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`);
    await chmod(program, 0o755);
    await writeFiles(folder, {
      HEAD: 'ref: refs/heads/main\n',
      'objects/.keep': '',
      'refs/.keep': '',
      'hooks/reference-transaction': `#!/bin/sh\ntouch '${marker}'\n`,
      config: [
        '[core]',
        '\trepositoryformatversion = 0',
        '\tbare = true',
        `\tsshCommand = ${program}`,
        `\tfsmonitor = ${program}`,
        '[remote "origin"]',
        '\turl = ssh://git@127.0.0.1:1/none.git',
        '',
      ].join('\n'),
    });
    await chmod(join(folder, 'hooks/reference-transaction'), 0o755);

    return marker;
  }

  it.each<[string, Record<string, string>]>([
    ['no `.git`', {}],
    ['a damaged `.git` with all three entries', { '.git/HEAD': 'broken\n', '.git/objects/.keep': '', '.git/refs/.keep': '' }],
  ])('gives `false` for a folder that looks like a bare repository with %s, and runs none of its programs', async (_name, gitFiles) => {
    const client = createClient();
    const dest = client.clonePathFor(REF);
    assertInSandbox(dest);
    const marker = await writeBareLookalike(dest);
    await writeFiles(dest, gitFiles);

    await expect(client.hasClone(REF)).resolves.toBe(false);
    await expect(client.sync(REF, 'main')).rejects.toThrow();
    await expect(client.getDefaultBranch(REF)).rejects.toThrow();
    await expect(client.fetchPullHead(REF, 1)).rejects.toThrow();
    await expect(client.currentHead(REF)).rejects.toThrow();
    await expect(access(marker)).rejects.toThrow();

    // The marker does work: plain git in that folder starts the program.
    await rm(join(dest, '.git'), { recursive: true, force: true });
    expect(() => {
      return run(dest, 'ls-remote', 'origin');
    }).toThrow();
    await expect(access(marker)).resolves.toBeUndefined();
  });

  it.each<[string, Record<string, string>]>([
    ['an empty `.git`', {}],
    ['a `.git` with only `HEAD`', { HEAD: 'ref: refs/heads/main\n' }],
  ])('`clone` deletes a folder with %s and clones again', async (_name, gitFiles) => {
    const source = await createRepository(join(sandbox, 'sources', 'widgets'), { 'README.md': 'first\n' });
    const client = createClient();
    const dest = client.clonePathFor(REF);
    assertInSandbox(dest);
    await mkdir(join(dest, '.git'), { recursive: true });
    await writeFiles(join(dest, '.git'), gitFiles);
    await writeFile(join(dest, 'leftover.txt'), 'old\n');

    await expect(client.hasClone(REF)).resolves.toBe(false);
    await client.clone(REF, `file://${source}`, { depth: 1 });

    await expect(client.hasClone(REF)).resolves.toBe(true);
    expect(await listTree(dest)).toEqual(['README.md']);
  });

  it('`clone` throws and deletes nothing when git rejects a complete `.git`', async () => {
    const { client, path, url } = await createClone();
    await writeFile(join(path, '.git', 'HEAD'), 'broken\n');
    await writeFile(join(path, 'leftover.txt'), 'kept\n');

    await expect(client.clone(REF, url)).rejects.toThrow();

    expect(await listTree(path)).toEqual(['README.md', 'leftover.txt']);
    await expect(readFile(join(path, '.git', 'HEAD'), 'utf8')).resolves.toBe('broken\n');
  });

  it('throws, and deletes nothing, when git is not on `PATH`', async () => {
    const { client, path, url } = await createClone();
    vi.stubEnv('PATH', join(sandbox, 'home'));

    await expect(client.hasClone(REF)).rejects.toThrow();
    await expect(client.clone(REF, url)).rejects.toThrow();

    expect(await listTree(path)).toEqual(['README.md']);
  });

  it.skipIf(IS_ROOT)('throws, and deletes nothing, when `.git` cannot be read', async () => {
    const { client, path, url } = await createClone();
    await chmod(join(path, '.git'), 0o000);

    // Restored before the sandbox is removed, also when an assertion fails.
    try {
      await expect(client.hasClone(REF)).rejects.toThrow(/EACCES/);
      await expect(client.clone(REF, url)).rejects.toThrow(/EACCES/);
    } finally {
      await chmod(join(path, '.git'), 0o755);
    }

    expect(await listTree(path)).toEqual(['README.md']);
    await expect(client.hasClone(REF)).resolves.toBe(true);
  });
});

describe('SimpleGitClient: the default branch', () => {
  beforeEach(createSandbox);
  afterEach(removeSandbox);

  it('follows a rename in a shallow clone, and the later plain fetch works', async () => {
    const { client, source, path, url } = await createClone();
    run(source, 'branch', '-m', 'main', 'trunk');
    const next = await commitFiles(source, { 'README.md': 'second\n' });

    await expect(client.getDefaultBranch(REF)).resolves.toBe('trunk');
    await expect(client.sync(REF, 'trunk')).resolves.toEqual({ head: next });

    await expect(client.currentHead(REF)).resolves.toBe(next);
    await expect(readFile(join(path, 'README.md'), 'utf8')).resolves.toBe('second\n');
    await expect(client.clone(REF, url)).resolves.toEqual({ path });
  });

  it.each(['develop', 'release/2.x'])('works for `%s`, which was never `main`', async (branch) => {
    const { client, source } = await createClone(undefined, { branch });
    const next = await commitFiles(source, { 'README.md': 'second\n' });

    await expect(client.getDefaultBranch(REF)).resolves.toBe(branch);
    await expect(client.sync(REF, branch)).resolves.toEqual({ head: next });
  });

  it.each<[string, (source: string) => Promise<void>]>([
    [
      'has no commits',
      async (source) => {
        await rm(source, { recursive: true });
        await createRepository(source, null);
      },
    ],
    [
      'has a `HEAD` that points to no branch',
      async (source) => {
        run(source, 'checkout', '-q', '--detach');
      },
    ],
    [
      'has a branch called `HEAD` but no default branch',
      async (source) => {
        run(source, 'update-ref', 'refs/heads/HEAD', 'HEAD');
        run(source, 'checkout', '-q', '--detach');
      },
    ],
  ])('rejects when the source %s', async (_name, breakSource) => {
    const { client, source } = await createClone();
    await expect(client.getDefaultBranch(REF)).resolves.toBe('main');

    await breakSource(source);

    await expect(client.getDefaultBranch(REF)).rejects.toThrow(/default branch/);
  });
});

describe('SimpleGitClient.sync: what the clone holds afterwards', () => {
  beforeEach(createSandbox);
  afterEach(removeSandbox);

  it.each<[string, (source: string) => Promise<void>, string]>([
    ['the branch does not exist', async () => {}, 'gone'],
    [
      'the source is gone',
      async (source) => {
        await rm(source, { recursive: true });
      },
      'main',
    ],
  ])('rejects and changes nothing when %s', async (_name, breakSource, branch) => {
    const { client, source, path } = await createClone();
    const head = await client.currentHead(REF);
    await writeFile(join(path, 'leftover.txt'), 'kept\n');
    await breakSource(source);

    await expect(client.sync(REF, branch)).rejects.toThrow();

    await expect(client.currentHead(REF)).resolves.toBe(head);
    expect(await listTree(path)).toEqual(['README.md', 'leftover.txt']);
    await expect(readFile(join(path, 'README.md'), 'utf8')).resolves.toBe('first\n');
  });

  it('leaves only the files of its commit: no leftover, ignored file or nested repository', async () => {
    const { client, source, path } = await createClone({ '.gitignore': '*.log\nbuild/\n', 'src/a.ts': 'a\n' });
    const next = await commitFiles(source, { 'src/b.ts': 'b\n' });
    await writeFiles(path, { 'leftover.ts': 'x\n', 'debug.log': 'x\n', 'build/out.js': 'x\n' });
    await createRepository(join(path, 'nested'), { 'inner.ts': 'x\n' });

    await expect(client.sync(REF, 'main')).resolves.toEqual({ head: next });

    expect(await listTree(path)).toEqual(['.gitignore', 'src/a.ts', 'src/b.ts']);
    await expect(access(join(path, 'nested'))).rejects.toThrow();
  });

  it.skipIf(IS_ROOT)(
    'puts the old commit back after a reset that stops halfway, without the files the new one adds',
    async () => {
      const { client, source, path } = await createClone({
        '.gitignore': '*.local\n',
        'locked/value.ts': 'old\n',
        'changed.ts': 'old\n',
      });
      const head = await client.currentHead(REF);
      const next = await commitFiles(source, {
        'added.ts': 'new\n',
        'added.local': 'new\n',
        'changed.ts': 'new\n',
        'locked/value.ts': 'new\n',
      });
      await chmod(join(path, 'locked'), 0o555);

      try {
        // The first error: it is the one that names the new commit.
        await expect(client.sync(REF, 'main')).rejects.toThrow(next);
      } finally {
        await chmod(join(path, 'locked'), 0o755);
      }

      await expect(client.currentHead(REF)).resolves.toBe(head);
      expect(await listTree(path)).toEqual(['.gitignore', 'changed.ts', 'locked/value.ts']);
      await expect(readFile(join(path, 'changed.ts'), 'utf8')).resolves.toBe('old\n');
      await expect(readFile(join(path, 'locked/value.ts'), 'utf8')).resolves.toBe('old\n');
    },
  );
});

describe('SimpleGitClient: a git process that a signal ends', () => {
  beforeEach(createSandbox);
  afterEach(removeSandbox);

  /** Kills every git call whose arguments contain the text in `$dir/pattern`. */
  const KILL_ON_PATTERN = 'if [ -f "$dir/pattern" ]; then case "$*" in *"$(cat "$dir/pattern")"*) kill -KILL $$ ;; esac; fi';

  it.each<[string, string, (client: SimpleGitClient, url: string) => Promise<unknown>]>([
    ['hasClone', 'rev-parse --git-dir', (client) => {
      return client.hasClone(REF);
    }],
    ['currentHead', 'rev-parse HEAD', (client) => {
      return client.currentHead(REF);
    }],
    ['getDefaultBranch', 'ls-remote', (client) => {
      return client.getDefaultBranch(REF);
    }],
    ['fetchPullHead', 'fetch', (client) => {
      return client.fetchPullHead(REF, 1);
    }],
    ['sync, in the download', 'fetch', (client) => {
      return client.sync(REF, 'main');
    }],
    ['sync, in the cleanup', 'clean', (client) => {
      return client.sync(REF, 'main');
    }],
    ['diff', 'diff', (client) => {
      return client.diff(REF, 'HEAD', 'HEAD');
    }],
    ['diffNameOnly', 'diff', (client) => {
      return client.diffNameOnly(REF, 'HEAD~0', 'HEAD');
    }],
    ['blame', 'blame', (client) => {
      return client.blame(REF, 'README.md');
    }],
    ['log', 'log', (client) => {
      return client.log(REF);
    }],
    ['clone of a cloned repository', 'fetch', (client, url) => {
      return client.clone(REF, url);
    }],
    ['first clone', 'clone', (client, url) => {
      return client.clone({ owner: 'acme', name: 'other' }, url);
    }],
  ])('%s fails', async (_name, pattern, call) => {
    const { client, url } = await createClone();
    const folder = await wrapGit(KILL_ON_PATTERN);
    await writeFile(join(folder, 'pattern'), pattern);

    await expect(call(client, url)).rejects.toThrow(/signal/);
  });

  it('puts the old commit back after a `reset` that was killed', async () => {
    const { client, source, path } = await createClone();
    const head = await client.currentHead(REF);
    await commitFiles(source, { 'README.md': 'second\n', 'added.ts': 'new\n' });
    // Only the first `reset` is killed, after it did its work, so no lock file is left.
    await wrapGit(`if [ "$1" = reset ] && mkdir "$dir/killed" 2>/dev/null; then '${REAL_GIT}' "$@"; kill -KILL $$; fi`);

    await expect(client.sync(REF, 'main')).rejects.toThrow(/signal/);

    await expect(client.currentHead(REF)).resolves.toBe(head);
    expect(await listTree(path)).toEqual(['README.md']);
    await expect(readFile(join(path, 'README.md'), 'utf8')).resolves.toBe('first\n');
  });
});

describe('SimpleGitClient.sync: two calls on one clone', () => {
  beforeEach(createSandbox);
  afterEach(removeSandbox);

  /**
   * Logs the calls that matter, and holds the first `reset` of the clone called
   * `widgets` until `$dir/release` exists. With `$dir/fail`, that `reset` then fails.
   */
  const HOLD_FIRST_RESET = `
name=$(basename "$PWD")
case "$1" in reset|clean) echo "$name $*" >> "$dir/log" ;; esac
if [ "$1" = fetch ]; then '${REAL_GIT}' "$@"; code=$?; echo "$name fetched" >> "$dir/log"; exit $code; fi
if [ "$1" = reset ] && [ "$name" = widgets ] && mkdir "$dir/held" 2>/dev/null; then
  while [ ! -f "$dir/release" ]; do sleep 0.05; done
  if [ -f "$dir/fail" ]; then echo 'fatal: the first reset failed' >&2; exit 128; fi
fi`;

  async function startBoth(options: { isFirstFailing: boolean }) {
    const { client, source, path } = await createClone();
    const other = await createClone(undefined, { ref: { owner: 'acme', name: 'gadgets' } });
    const head = await client.currentHead(REF);
    const firstTarget = await commitFiles(source, { 'README.md': 'second\n' });
    const folder = await wrapGit(HOLD_FIRST_RESET);
    const readLog = async () => {
      const log = await readFile(join(folder, 'log'), 'utf8').catch(() => {
        return '';
      });

      return log.split('\n').filter((line) => {
        return line.startsWith('widgets ');
      });
    };

    if (options.isFirstFailing) {
      await writeFile(join(folder, 'fail'), '');
    }

    const first = client.sync(REF, 'main').then(
      () => {
        return 'done';
      },
      (error: Error) => {
        return error.message;
      },
    );
    // The reset of the first one is held from here.
    await vi.waitFor(async () => {
      expect((await readLog()).filter((line) => {
        return line.includes(' reset ');
      })).toHaveLength(1);
    }, { timeout: 10_000 });
    const secondTarget = await commitFiles(source, { 'README.md': 'third\n' });
    const second = client.sync(REF, 'main');
    // The download of the second one doesn't wait for the first one.
    await vi.waitFor(async () => {
      expect((await readLog()).filter((line) => {
        return line.endsWith(' fetched');
      })).toHaveLength(2);
    }, { timeout: 10_000 });
    // A whole `sync` of another clone takes as many steps as the second one has left.
    await client.sync(other.ref, 'main');
    const logWhileHeld = await readLog();

    await writeFile(join(folder, 'release'), '');
    const outcomes = { first: await first, second: await second };
    const changes = (await readLog()).filter((line) => {
      return !line.endsWith(' fetched');
    });

    return { outcomes, changes, logWhileHeld, path, head, firstTarget, secondTarget };
  }

  it('starts the reset of the second only after the reset and cleanup of the first', async () => {
    const result = await startBoth({ isFirstFailing: false });

    expect(result.logWhileHeld.filter((line) => {
      return line.includes(' reset ');
    })).toHaveLength(1);
    expect(result.changes).toEqual([
      `widgets reset --hard ${result.firstTarget}`,
      'widgets clean -ffdx',
      `widgets reset --hard ${result.secondTarget}`,
      'widgets clean -ffdx',
    ]);
    expect(result.outcomes).toEqual({ first: 'done', second: { head: result.secondTarget } });
  });

  it('still runs the second when the first one fails', async () => {
    const result = await startBoth({ isFirstFailing: true });

    expect(result.changes).toEqual([
      `widgets reset --hard ${result.firstTarget}`,
      // The first one puts the old commit back within its own turn.
      `widgets reset --hard ${result.head}`,
      'widgets clean -ffdx',
      `widgets reset --hard ${result.secondTarget}`,
      'widgets clean -ffdx',
    ]);
    expect(result.outcomes.first).toContain('the first reset failed');
    expect(result.outcomes.second).toEqual({ head: result.secondTarget });
    await expect(readFile(join(result.path, 'README.md'), 'utf8')).resolves.toBe('third\n');
  });
});
