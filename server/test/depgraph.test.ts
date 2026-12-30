/**
 * DepCruiseGraph on a small clone in a temporary folder: which imports become
 * edges, and how a failed cruise is reported.
 */
import { describe, it, expect, onTestFinished } from 'vitest';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DepCruiseGraph } from '../src/adapters/depgraph/index.js';
import { ExternalServiceError } from '../src/platform/errors.js';

async function createClone(files: Record<string, string>): Promise<string> {
  // The real path, because the temporary folder is behind a symlink on macOS.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'depgraph-')));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });

  for (const [path, source] of Object.entries(files)) {
    await writeFile(join(root, path), source);
  }

  return root;
}

describe('DepCruiseGraph.buildEdges', () => {
  it('counts a type-only import as an edge', async () => {
    const root = await createClone({
      'service.ts': "import type { Store } from './store';\nexport const read = (store: Store) => store.get();\n",
      'store.ts': 'export interface Store { get(): string }\n',
    });

    const edges = await new DepCruiseGraph().buildEdges(root, ['service.ts', 'store.ts']);

    expect(edges).toEqual([{ from: 'service.ts', to: 'store.ts' }]);
  });

  it('throws our own error, without local paths, when the cruise fails', async () => {
    const root = await createClone({ 'a.ts': 'export const a = 1;\n', 'tsconfig.json': '{{{' });

    const failure = await new DepCruiseGraph().buildEdges(root, ['a.ts', 'gone.ts']).catch((error: unknown) => {
      return error;
    });

    expect(failure).toBeInstanceOf(ExternalServiceError);
    expect((failure as Error).message).toBe("The import graph couldn't be built");
    expect(JSON.stringify(failure)).not.toContain(root);
    // The original goes to the log.
    expect((failure as Error).cause).toBeInstanceOf(Error);
  });
});
