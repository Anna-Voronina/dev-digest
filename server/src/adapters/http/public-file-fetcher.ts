import { lookup as lookupDns, type LookupAddress } from 'node:dns';
import { request as requestHttps } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import type { Readable } from 'node:stream';
import type { RemoteFile, RemoteFileFetcher } from '@devdigest/shared';
import { AppError, BadRequestError, ExternalServiceError } from '../../platform/errors.js';
import { TimeoutError, withTimeout } from '../../platform/resilience.js';
import { isPublicAddress } from './public-address.js';

const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const PRIVATE_ADDRESS_MESSAGE = 'This link points to a private or local address. Only public links can be imported.';

type AddressResolver = (hostname: string) => Promise<LookupAddress[]>;

export interface FileResponse {
  status: number;
  location: string | null;
  contentType: string | null;
  contentEncoding: string | null;
  body: Readable;
}

/** Sends one GET request, without following redirects. */
type FileRequester = (url: URL, lookup: LookupFunction, signal: AbortSignal) => Promise<FileResponse>;

interface PublicFileFetcherDeps {
  resolveAddresses?: AddressResolver;
  sendRequest?: FileRequester;
}

/**
 * Downloads a file from a link the user typed in. The link is untrusted, so:
 * - only https on the default port, without a user name or password in the link
 * - the address is checked at connection time, so a DNS answer that changes
 *   after the check can't redirect the request to a private address
 * - every redirect goes through the same checks
 * - no cookies or tokens are sent, and the size and total time are limited
 */
export class PublicFileFetcher implements RemoteFileFetcher {
  private resolveAddresses: AddressResolver;
  private sendRequest: FileRequester;

  constructor(deps: PublicFileFetcherDeps = {}) {
    this.resolveAddresses = deps.resolveAddresses ?? resolveAllAddresses;
    this.sendRequest = deps.sendRequest ?? sendHttpsRequest;
  }

  async fetchFile(url: string, limits: { maxBytes: number; timeoutMs: number }): Promise<RemoteFile> {
    const controller = new AbortController();

    try {
      return await withTimeout(this.followRedirects(url, limits.maxBytes, controller.signal), limits.timeoutMs);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      if (error instanceof TimeoutError) {
        throw new ExternalServiceError('The link took too long to answer. Try again later.');
      }

      throw new ExternalServiceError('The link could not be opened. Check the address and try again.');
    } finally {
      // Closes the connection when the time is up or a check failed; does nothing after a finished download.
      controller.abort();
    }
  }

  private async followRedirects(startUrl: string, maxBytes: number, signal: AbortSignal): Promise<RemoteFile> {
    const lookup = createPublicLookup(this.resolveAddresses);
    let url = parsePublicUrl(startUrl);

    for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
      const response = await this.sendRequest(url, lookup, signal);

      if (REDIRECT_STATUSES.has(response.status) && response.location) {
        response.body.destroy();
        url = parsePublicUrl(response.location, url);
        continue;
      }

      if (response.status !== 200) {
        response.body.destroy();
        throw new ExternalServiceError(`The link answered with status ${response.status}, so there is nothing to import.`);
      }

      if (response.contentEncoding && response.contentEncoding !== 'identity') {
        response.body.destroy();
        throw new ExternalServiceError('The link sent a compressed file, which is not supported.');
      }

      return {
        url: url.toString(),
        contentType: response.contentType,
        bytes: await readLimitedBody(response.body, maxBytes),
      };
    }

    throw new BadRequestError('The link redirects too many times.');
  }
}

function parsePublicUrl(link: string, base?: URL): URL {
  let url: URL;

  try {
    url = new URL(link, base);
  } catch {
    throw new BadRequestError('This is not a valid link.');
  }

  if (url.protocol !== 'https:') {
    throw new BadRequestError('Only https:// links can be imported.');
  }

  if (url.username || url.password) {
    throw new BadRequestError('Links with a user name or password are not supported.');
  }

  if (url.port) {
    throw new BadRequestError('Links with a custom port are not supported.');
  }

  // Node connects to a literal IP address without a lookup, so it is checked here.
  const literalAddress = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(literalAddress) !== 0 && !isPublicAddress(literalAddress)) {
    throw new BadRequestError(PRIVATE_ADDRESS_MESSAGE);
  }

  return url;
}

/** A DNS lookup that fails when any of the host's addresses isn't public. */
export function createPublicLookup(resolveAddresses: AddressResolver): LookupFunction {
  return (hostname, options, callback) => {
    resolveAddresses(hostname).then(
      (addresses) => {
        const [firstAddress] = addresses;
        const areAllPublic = addresses.every((entry) => {
          return isPublicAddress(entry.address);
        });

        if (!firstAddress || !areAllPublic) {
          callback(new BadRequestError(PRIVATE_ADDRESS_MESSAGE), '', 0);

          return;
        }

        if (options.all) {
          callback(null, addresses);

          return;
        }

        callback(null, firstAddress.address, firstAddress.family);
      },
      (error: NodeJS.ErrnoException) => {
        callback(error, '', 0);
      },
    );
  };
}

/** Reads the body and stops as soon as it is over the limit, whatever size the server announced. */
export async function readLimitedBody(body: Readable, maxBytes: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of body) {
    const buffer = Buffer.from(chunk as Uint8Array);
    totalBytes += buffer.byteLength;

    if (totalBytes > maxBytes) {
      throw new BadRequestError(`The file is larger than ${maxBytes / 1_048_576} MB.`);
    }

    chunks.push(buffer);
  }

  return new Uint8Array(Buffer.concat(chunks));
}

function resolveAllAddresses(hostname: string): Promise<LookupAddress[]> {
  return new Promise((resolve, reject) => {
    lookupDns(hostname, { all: true }, (error, addresses) => {
      if (error) {
        reject(error);

        return;
      }

      resolve(addresses);
    });
  });
}

function sendHttpsRequest(url: URL, lookup: LookupFunction, signal: AbortSignal): Promise<FileResponse> {
  return new Promise((resolve, reject) => {
    const request = requestHttps(
      url,
      {
        // A new connection each time: a reused one would skip the address check.
        agent: false,
        lookup,
        signal,
        headers: {
          accept: 'text/markdown, text/plain, */*;q=0.5',
          'accept-encoding': 'identity',
          'user-agent': 'skill-import',
        },
      },
      (response) => {
        resolve({
          status: response.statusCode ?? 0,
          location: response.headers.location ?? null,
          contentType: response.headers['content-type'] ?? null,
          contentEncoding: response.headers['content-encoding'] ?? null,
          body: response,
        });
      },
    );

    request.on('error', reject);
    request.end();
  });
}
