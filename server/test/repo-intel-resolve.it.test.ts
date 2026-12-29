/**
 * The SQL of `RepoIntelRepository` that the blast radius depends on: which file a
 * reference resolves to, also through index files, what a failed resolution
 * keeps, and why a saved index is partial.
 */
import { describe, it, expect, beforeAll, afterAll, onTestFinished } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { RepoIntelRepository } from '../src/modules/repo-intel/repository.js';
import { INDEXER_VERSION } from '../src/modules/repo-intel/constants.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

/** A declared symbol: `[path, name, exported]`. */
type Declaration = [string, string, boolean?];

d('repo-intel index queries (Testcontainers pg)', () => {
  let pg: PgFixture;
  let repository: RepoIntelRepository;
  let workspaceId: string;
  let repoSequence = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [workspace] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = workspace!.id;
    repository = new RepoIntelRepository(pg.handle.db);
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function createRepo(): Promise<string> {
    repoSequence += 1;
    const name = `resolve-${repoSequence}`;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
      .returning();

    return repo!.id;
  }

  /** `imports` are `[importer, imported]`; `calls` are `[file, name]`, one per line. */
  async function createIndex(index: {
    declarations: Declaration[];
    imports: [string, string][];
    calls: [string, string][];
  }): Promise<string> {
    const repoId = await createRepo();

    await repository.insertSymbols(
      index.declarations.map(([path, name, exported = true]) => {
        return { repoId, path, name, kind: 'function', line: 1, endLine: 1, exported, signature: null, contentHash: 'h' };
      }),
    );
    await repository.replaceEdges(
      repoId,
      index.imports.map(([fromFile, toFile]) => ({ fromFile, toFile })),
    );
    await repository.insertReferences(
      index.calls.map(([fromPath, toSymbol], position) => {
        return { repoId, fromPath, toSymbol, line: position + 1, contentHash: 'h' };
      }),
    );

    return repoId;
  }

  async function readDeclFiles(repoId: string): Promise<(string | null)[]> {
    const rows = await pg.handle.db
      .select({ declFile: t.references.declFile })
      .from(t.references)
      .where(eq(t.references.repoId, repoId))
      .orderBy(t.references.line);

    return rows.map((row) => row.declFile);
  }

  it('follows one and several index files, and a cycle between them ends', async () => {
    const repoId = await createIndex({
      declarations: [
        ['lib/one/first.ts', 'first'],
        ['lib/deep/second.ts', 'second'],
      ],
      imports: [
        ['src/use.ts', 'lib/one/index.ts'],
        ['lib/one/index.ts', 'lib/one/first.ts'],
        ['lib/one/index.ts', 'lib/two/index.js'],
        ['lib/two/index.js', 'lib/deep/second.ts'],
        ['lib/two/index.js', 'lib/one/index.ts'],
      ],
      calls: [
        ['src/use.ts', 'first'],
        ['src/use.ts', 'second'],
      ],
    });

    await repository.resolveReferences(repoId, { reset: false });

    expect(await readDeclFiles(repoId)).toEqual(['lib/one/first.ts', 'lib/deep/second.ts']);
  });

  it('prefers a direct import, leaves two candidates unresolved and follows only what it may', async () => {
    const repoId = await createIndex({
      declarations: [
        ['src/direct.ts', 'both'],
        ['lib/both.ts', 'both'],
        ['lib/left.ts', 'twice'],
        ['lib/right.ts', 'twice'],
        ['lib/hidden.ts', 'hidden', false],
        ['lib/far.ts', 'far'],
      ],
      imports: [
        ['src/use.ts', 'src/direct.ts'],
        ['src/use.ts', 'lib/index.ts'],
        ['lib/index.ts', 'lib/both.ts'],
        ['lib/index.ts', 'lib/left.ts'],
        ['lib/index.ts', 'lib/right.ts'],
        ['lib/index.ts', 'lib/hidden.ts'],
        // `barrel.ts` isn't an index file, so what it imports isn't reached.
        ['src/use.ts', 'lib/barrel.ts'],
        ['lib/barrel.ts', 'lib/far.ts'],
      ],
      calls: [
        ['src/use.ts', 'both'],
        ['src/use.ts', 'twice'],
        ['src/use.ts', 'hidden'],
        ['src/use.ts', 'far'],
      ],
    });

    await repository.resolveReferences(repoId, { reset: false });

    expect(await readDeclFiles(repoId)).toEqual(['src/direct.ts', null, null, null]);
  });

  it('gives every call of one name the same file, and `reset` clears values that no longer hold', async () => {
    const repoId = await createIndex({
      declarations: [['src/a.ts', 'go']],
      imports: [['src/use.ts', 'src/a.ts']],
      calls: Array.from({ length: 50 }, (): [string, string] => ['src/use.ts', 'go']),
    });

    await repository.resolveReferences(repoId, { reset: false });
    expect(await readDeclFiles(repoId)).toEqual(Array.from({ length: 50 }, () => 'src/a.ts'));

    await repository.replaceEdges(repoId, []);
    await repository.resolveReferences(repoId, { reset: true });
    expect(await readDeclFiles(repoId)).toEqual(Array.from({ length: 50 }, () => null));
  });

  it('runs under a 30 second limit and keeps the earlier values when it fails', async () => {
    const repoId = await createIndex({
      declarations: [
        ['src/a.ts', 'go'],
        ['src/b.ts', 'go'],
      ],
      imports: [['src/use.ts', 'src/a.ts']],
      calls: [['src/use.ts', 'go']],
    });
    await repository.resolveReferences(repoId, { reset: false });
    await repository.replaceEdges(repoId, [{ fromFile: 'src/use.ts', toFile: 'src/b.ts' }]);
    // Fails only the write of a new value, after `reset` has cleared the old one,
    // and reports the limit that the statement runs under.
    await pg.handle.db.execute(sql`
      CREATE FUNCTION refuse_decl_file() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'refused under statement_timeout %', current_setting('statement_timeout');
      END $$ LANGUAGE plpgsql
    `);
    await pg.handle.db.execute(sql`
      CREATE TRIGGER refuse_decl_file BEFORE UPDATE ON "references"
      FOR EACH ROW WHEN (NEW.decl_file IS NOT NULL) EXECUTE FUNCTION refuse_decl_file()
    `);
    onTestFinished(async () => {
      await pg.handle.db.execute(sql`DROP TRIGGER refuse_decl_file ON "references"`);
      await pg.handle.db.execute(sql`DROP FUNCTION refuse_decl_file()`);
    });

    const failure = await repository.resolveReferences(repoId, { reset: true }).then(
      () => null,
      (error: Error) => error,
    );

    expect(`${failure?.message} ${(failure?.cause as Error | undefined)?.message}`).toContain(
      'refused under statement_timeout 30s',
    );
    expect(await readDeclFiles(repoId)).toEqual(['src/a.ts']);
  });

  it('gives the symbols of files in one order: path, line, name, kind', async () => {
    const repoId = await createRepo();
    const saved: [string, number, string, string][] = [
      ['src/b.ts', 1, 'alpha', 'function'],
      ['src/a.ts', 9, 'alpha', 'function'],
      ['src/a.ts', 2, 'zeta', 'function'],
      ['src/a.ts', 2, 'beta', 'method'],
      ['src/a.ts', 2, 'beta', 'function'],
    ];
    await repository.insertSymbols(
      saved.map(([path, line, name, kind]) => {
        return { repoId, path, name, kind, line, endLine: line, exported: true, signature: null, contentHash: 'h' };
      }),
    );

    const rows = await repository.getSymbolRows(repoId, ['src/b.ts', 'src/a.ts']);

    expect(rows.map((row) => [row.path, row.line, row.name, row.kind])).toEqual([
      ['src/a.ts', 2, 'beta', 'function'],
      ['src/a.ts', 2, 'beta', 'method'],
      ['src/a.ts', 2, 'zeta', 'function'],
      ['src/a.ts', 9, 'alpha', 'function'],
      ['src/b.ts', 1, 'alpha', 'function'],
    ]);
  });

  it.each<['full' | 'partial', Record<string, unknown>, string | undefined]>([
    ['partial', {}, 'index_partial'],
    ['partial', { degradedReason: 'repo_too_large' }, 'repo_too_large'],
    ['full', {}, undefined],
  ])('says why a `%s` index with %j is incomplete', async (status, stats, reason) => {
    const repoId = await createRepo();
    await repository.upsertIndexState({
      repoId,
      lastIndexedSha: 'abc',
      indexerVersion: INDEXER_VERSION,
      status,
      filesIndexed: 1,
      filesSkipped: 0,
      stats,
    });

    const state = await repository.tryGetIndexState(repoId);

    expect(state!.degradedReason).toBe(reason);
    expect(state!.degraded).toBeUndefined();
  });
});
