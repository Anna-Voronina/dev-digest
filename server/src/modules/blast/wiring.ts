import type { Container } from '../../platform/container.js';
import { BlastRepository } from './repository.js';
import { BlastService } from './service.js';

export function createBlastService(container: Container): BlastService {
  return new BlastService({
    prStore: new BlastRepository(container.db),
    indexReader: container.repoIntel,
    getGitHub: () => {
      return container.github();
    },
  });
}
