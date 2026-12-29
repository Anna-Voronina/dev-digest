/**
 * The errors of the prior PRs request. Their text is our own, and their `cause` is a summary
 * of the original for the log. The original itself never leaves the adapter: it carries the
 * request and the response with their headers, and its texts and stack can quote the token.
 */
import { ExternalServiceError } from '../../platform/errors.js';

/** The longest message of an original error that is logged, and the most entries of its lists. */
const LOG_MESSAGE_MAX_CHARS = 500;
const LOG_ENTRIES_MAX = 5;
/** The longest code of a network error that is logged, and how deep it is looked for. */
const LOG_CODE_MAX_CHARS = 40;
const LOG_CAUSE_DEPTH_MAX = 5;

/** What is read from an original error. */
interface OriginalError {
  name?: unknown;
  message?: unknown;
  status?: unknown;
  /** Absent when there was no answer. */
  response?: unknown;
  /** GraphQL errors. */
  errors?: { type?: unknown; message?: unknown }[];
  /** A failed schema check. */
  issues?: { path?: unknown[]; code?: unknown; message?: unknown }[];
}

/** A text without the token, or nothing for a value that isn't a text. */
function hideSecret(value: unknown, secret: string): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  return secret ? value.replaceAll(secret, '[REDACTED]') : value;
}

/** The token is hidden before the cut, which could otherwise leave a part of it. */
function cutMessage(message: unknown, secret: string): string | undefined {
  return hideSecret(message, secret)?.slice(0, LOG_MESSAGE_MAX_CHARS);
}

/**
 * The first short `code` among an error and its nested causes, such as `ECONNREFUSED`.
 * Nothing else is read from them: their messages can quote the token.
 */
function findErrorCode(error: unknown): string | undefined {
  let current = error;

  for (let depth = 0; current && depth < LOG_CAUSE_DEPTH_MAX; depth += 1) {
    const { code, cause } = current as { code?: unknown; cause?: unknown };

    if (typeof code === 'string' && code.length <= LOG_CODE_MAX_CHARS) {
      return code;
    }

    current = cause;
  }

  return undefined;
}

/** Only chosen fields of the original, as a plain object. */
function summarizeError(original: unknown, secret: string): object {
  const { name, message, status, response, errors, issues } = (original ?? {}) as OriginalError;
  // A schema error has its issues under `errors` too.
  const graphqlErrors = (issues ? undefined : errors)?.slice(0, LOG_ENTRIES_MAX).map((entry) => {
    return { type: hideSecret(entry.type, secret), message: cutMessage(entry.message, secret) };
  });
  const schemaIssues = issues?.slice(0, LOG_ENTRIES_MAX).map((issue) => {
    const path = issue.path?.map((key) => {
      return typeof key === 'string' ? hideSecret(key, secret) : key;
    });

    return { path, code: hideSecret(issue.code, secret), message: cutMessage(issue.message, secret) };
  });

  return {
    name: hideSecret(name, secret),
    // A schema error's message repeats all of its issues.
    message: issues ? undefined : cutMessage(message, secret),
    // Without an answer the status is Octokit's own, and would read like an error of GitHub.
    status: response ? status : undefined,
    code: response ? undefined : hideSecret(findErrorCode(original), secret),
    graphqlErrors,
    schemaIssues,
  };
}

/**
 * The saved token without the prefix that Octokit removes before it adds its own, and
 * without spaces around it: the part of the token that a header value quotes.
 */
function stripTokenPrefix(token: string): string {
  return token
    .trimStart()
    .replace(/^(token|bearer) +/i, '')
    .trim();
}

/** An error with our own text for the client, and a summary of the original as `cause`. */
export function createHistoryError(
  message: string,
  original: unknown,
  token: string = '',
): ExternalServiceError {
  const failure = new ExternalServiceError(message);
  // The message of a refused header value quotes it, so a broken token would reach the log.
  // The header is trimmed before it is checked, so the token is looked for trimmed too.
  failure.cause = summarizeError(original, stripTokenPrefix(token));

  return failure;
}

/** Our own text and at most the status: Octokit's messages quote GitHub. */
export function toHistoryError(error: unknown, token: string): ExternalServiceError {
  const { status, response } = error as { status?: unknown; response?: unknown };

  // Without a response GitHub never answered, although Octokit then sets status 500.
  if (!response) {
    return createHistoryError("GitHub didn't answer the request", error, token);
  }

  // An answer with GraphQL errors, such as a used up request limit, has no `status`.
  if (typeof status !== 'number') {
    return createHistoryError('GitHub returned an error', error, token);
  }

  return createHistoryError(`GitHub couldn't answer the request (status ${status})`, error, token);
}
