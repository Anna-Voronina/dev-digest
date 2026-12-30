import type { Container } from '../../platform/container.js';
import { ProjectContextRepository } from './repository.js';
import { ProjectContextService } from './service.js';

export function createProjectContextService(container: Container): ProjectContextService {
  return new ProjectContextService({
    store: new ProjectContextRepository(container.db),
    documentReader: container.documentReader,
    headReader: container.git,
    searchPattern: container.config.documentPattern,
  });
}
