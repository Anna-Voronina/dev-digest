import type { Container } from '../../platform/container.js';
import type { BlastService } from './service.js';

/** The container's one instance, which the PR brief reads too. */
export function createBlastService(container: Container): BlastService {
  return container.blast;
}
