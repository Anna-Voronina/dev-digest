import type { Container } from '../../platform/container.js';
import type { IntentLogger } from './ports.js';
import type { IntentService } from './service.js';

/** The container's one instance, so requests and review runs share running calls. */
export function getIntentService(container: Container): IntentService {
  return container.prIntent;
}

/** A request's log as the service's logger. */
export function createIntentLogger(log: {
  info: (details: object, message: string) => void;
}): IntentLogger {
  const write = (message: string, data?: unknown) => {
    log.info(data === undefined ? {} : { data }, message);
  };

  return { info: write, tool: write, result: write };
}
