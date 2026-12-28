import { describe, it, expect, beforeAll, afterAll, onTestFinished, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, mkdir, writeFile, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
