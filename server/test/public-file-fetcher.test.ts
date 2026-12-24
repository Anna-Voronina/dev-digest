import { Readable } from 'node:stream';
import type { LookupAddress } from 'node:dns';
import { describe, it, expect } from 'vitest';
import {
  createPublicLookup,
  PublicFileFetcher,
  readLimitedBody,
  type FileResponse,
} from '../src/adapters/http/public-file-fetcher.js';
import { isPublicAddress } from '../src/adapters/http/public-address.js';

/** Downloading a file from a user's link: what is refused, and that every redirect is checked too. */

const LIMITS = { maxBytes: 1_048_576, timeoutMs: 1_000 };

function createResponse(overrides: Partial<FileResponse> = {}): FileResponse {
  return {
    status: 200,
    location: null,
    contentType: 'text/plain',
    contentEncoding: null,
    body: Readable.from([Buffer.from('# Skill')]),
    ...overrides,
  };
}

/** A fetcher whose requests are answered from `responses`, by URL; it records what was requested. */
function createFetcher(responses: Record<string, FileResponse>) {
  const requestedUrls: string[] = [];
  const fetcher = new PublicFileFetcher({
    sendRequest: async (url) => {
      requestedUrls.push(url.toString());

      return responses[url.toString()]!;
    },
  });

  return { fetcher, requestedUrls };
}

function lookUp(addresses: LookupAddress[], all: boolean): Promise<unknown> {
  const lookup = createPublicLookup(async () => {
    return addresses;
  });

  return new Promise((resolve, reject) => {
    lookup('example.com', { all }, (error, address) => {
      if (error) {
        reject(error);

        return;
      }

      resolve(address);
    });
  });
}

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:8.8.8.8',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    '2001:db8::1',
    'localhost',
    '',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['8.8.8.8', '185.199.108.133', '172.32.0.1', '2606:50c0:8000::153'])('accepts %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

describe('createPublicLookup', () => {
  const publicAddress = { address: '8.8.8.8', family: 4 };
  const privateAddress = { address: '127.0.0.1', family: 4 };

  it('hands over the checked addresses in both forms Node asks for', async () => {
    expect(await lookUp([publicAddress], false)).toBe('8.8.8.8');
    expect(await lookUp([publicAddress], true)).toEqual([publicAddress]);
  });

  it('refuses the host when any of its addresses is private, or when it has none', async () => {
    await expect(lookUp([publicAddress, privateAddress], true)).rejects.toThrow(/private or local address/);
    await expect(lookUp([], false)).rejects.toThrow(/private or local address/);
  });
});

describe('PublicFileFetcher', () => {
  it.each([
    ['http://example.com/a.md', /Only https/],
    ['file:///etc/passwd', /Only https/],
    ['not a link', /not a valid link/],
    ['https://user:secret@example.com/a.md', /user name or password/],
    ['https://example.com:8443/a.md', /custom port/],
    ['https://127.0.0.1/a.md', /private or local/],
    ['https://2130706433/a.md', /private or local/],
    ['https://0x7f.1/a.md', /private or local/],
    ['https://[::1]/a.md', /private or local/],
    ['https://169.254.169.254/latest/meta-data', /private or local/],
  ])('refuses %s without sending a request', async (url, message) => {
    const { fetcher, requestedUrls } = createFetcher({});

    await expect(fetcher.fetchFile(url, LIMITS)).rejects.toThrow(message);
    expect(requestedUrls).toEqual([]);
  });

  it('really refuses a host name that resolves to this machine', async () => {
    const fetcher = new PublicFileFetcher({
      resolveAddresses: async () => {
        return [{ address: '127.0.0.1', family: 4 }];
      },
    });

    await expect(fetcher.fetchFile('https://example.com/a.md', LIMITS)).rejects.toThrow(/private or local/);
  });

  it('follows a redirect and returns the final link', async () => {
    const { fetcher } = createFetcher({
      'https://example.com/a': createResponse({ status: 302, location: '/b.md' }),
      'https://example.com/b.md': createResponse(),
    });
    const file = await fetcher.fetchFile('https://example.com/a', LIMITS);

    expect(file.url).toBe('https://example.com/b.md');
    expect(new TextDecoder().decode(file.bytes)).toBe('# Skill');
  });

  it.each(['https://127.0.0.1/admin', 'http://example.com/b.md'])('checks a redirect to %s', async (location) => {
    const { fetcher, requestedUrls } = createFetcher({
      'https://example.com/a': createResponse({ status: 301, location }),
    });

    await expect(fetcher.fetchFile('https://example.com/a', LIMITS)).rejects.toThrow(/private or local|Only https/);
    expect(requestedUrls).toEqual(['https://example.com/a']);
  });

  it('stops after three redirects', async () => {
    const requestedUrls: string[] = [];
    const fetcher = new PublicFileFetcher({
      sendRequest: async (url) => {
        requestedUrls.push(url.toString());

        return createResponse({ status: 302, location: '/again' });
      },
    });

    await expect(fetcher.fetchFile('https://example.com/a', LIMITS)).rejects.toThrow(/too many times/);
    expect(requestedUrls).toHaveLength(4);
  });

  it('reports an error status, a compressed body, and a link that never answers', async () => {
    const { fetcher } = createFetcher({
      'https://example.com/missing': createResponse({ status: 404 }),
      'https://example.com/zipped': createResponse({ contentEncoding: 'gzip' }),
    });
    const silentFetcher = new PublicFileFetcher({
      sendRequest: () => {
        return new Promise(() => {});
      },
    });

    await expect(fetcher.fetchFile('https://example.com/missing', LIMITS)).rejects.toThrow(/status 404/);
    await expect(fetcher.fetchFile('https://example.com/zipped', LIMITS)).rejects.toThrow(/compressed/);
    await expect(
      silentFetcher.fetchFile('https://example.com/slow', { ...LIMITS, timeoutMs: 20 }),
    ).rejects.toThrow(/too long/);
  });

  it('stops reading a body that is over the limit', async () => {
    let sentChunks = 0;
    const endlessBody = Readable.from(
      (function* createChunks() {
        while (true) {
          sentChunks += 1;
          yield Buffer.alloc(1_024);
        }
      })(),
    );

    await expect(readLimitedBody(endlessBody, 10_240)).rejects.toThrow(/larger than/);
    expect(sentChunks).toBeLessThan(100);
  });
});
