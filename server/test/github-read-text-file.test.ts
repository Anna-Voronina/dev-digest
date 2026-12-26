/** OctokitGitHubClient.readTextFile — what counts as a readable text file. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { OctokitGitHubClient } from '../src/adapters/github/octokit.js';
import { MockGitHubClient } from '../src/adapters/mocks.js';

const REPO = { owner: 'acme', name: 'payments' };

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Octokit takes the global `fetch` when the client is built, so stub it first. */
function createClient(status: number, body: unknown) {
  const fetchStub = vi.fn<(url: string) => Promise<Response>>(async () => {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchStub);

  return { client: new OctokitGitHubClient('test-token'), fetchStub };
}

function encodeFile(text: string) {
  return { type: 'file', encoding: 'base64', content: Buffer.from(text, 'utf8').toString('base64') };
}

describe('readTextFile', () => {
  it('returns the text of a file at the given commit', async () => {
    const { client, fetchStub } = createClient(200, encodeFile('# Plan — één'));

    await expect(client.readTextFile(REPO, 'docs/plan.md', 'abc123')).resolves.toBe('# Plan — één');

    const url = decodeURIComponent(fetchStub.mock.calls[0]![0]);
    expect(url).toContain('/repos/acme/payments/contents/docs/plan.md');
    expect(url).toContain('ref=abc123');
  });

  it('returns an empty string for an empty file', async () => {
    const { client } = createClient(200, encodeFile(''));

    await expect(client.readTextFile(REPO, 'a.md', 'abc')).resolves.toBe('');
  });

  it.each<[string, number, unknown]>([
    ['a missing file', 404, { message: 'Not Found' }],
    ['a directory', 200, [encodeFile('x')]],
    ['a symlink', 200, { type: 'symlink', target: 'b.md' }],
    ['a submodule', 200, { type: 'submodule' }],
    ['a file GitHub returns without content', 200, { type: 'file', encoding: 'none', content: '' }],
  ])('returns null for %s', async (_name, status, body) => {
    const { client } = createClient(status, body);

    await expect(client.readTextFile(REPO, 'a.md', 'abc')).resolves.toBeNull();
  });

  it('lets another error through', async () => {
    const { client } = createClient(403, { message: 'Forbidden' });

    await expect(client.readTextFile(REPO, 'a.md', 'abc')).rejects.toMatchObject({ status: 403 });
  });
});

describe('MockGitHubClient', () => {
  it('makes an issue readable again once issueError is deleted', async () => {
    const options: ConstructorParameters<typeof MockGitHubClient>[0] = { issueError: new Error('gone') };
    const github = new MockGitHubClient(options);
    await expect(github.getIssue(REPO, 1)).rejects.toThrow('gone');

    delete options.issueError;

    await expect(github.getIssue(REPO, 1)).resolves.toMatchObject({ number: 1 });
  });
});
