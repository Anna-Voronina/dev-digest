/** Entry point. stdout carries only MCP messages, so everything else goes to stderr. */
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { ApiClient } from './api-client.js';
import { DEFAULT_API_URL } from './constants.js';
import { createServer } from './server.js';

/** Ends the process on a bad address. The value isn't printed, because it could hold a password. */
function readApiUrl(value: string | undefined): string {
  const address = value || DEFAULT_API_URL;
  const url = URL.canParse(address) ? new URL(address) : null;
  const isUsable =
    url !== null &&
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash;

  if (!isUsable) {
    console.error(
      `DEVDIGEST_API_URL is invalid. Use an http or https address without a user, password, query or fragment, such as ${DEFAULT_API_URL}.`,
    );
    process.exit(1);
  }

  return url.href.replace(/\/+$/, '');
}

const api = new ApiClient(readApiUrl(process.env.DEVDIGEST_API_URL));

serveStdio(
  () => {
    return createServer({ api });
  },
  {
    onerror: (error) => {
      console.error(`MCP connection: ${error.message}`);
    },
  },
);
