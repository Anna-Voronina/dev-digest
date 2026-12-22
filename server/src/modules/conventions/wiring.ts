import type { Container } from '../../platform/container.js';
import { ConventionsRepository } from './repository.js';
import { ConventionsService } from './service.js';

export function createConventionsService(container: Container): ConventionsService {
  return new ConventionsService({
    store: new ConventionsRepository(container.db),
    samplePaths: container.repoIntel,
    readCloneFile: container.readCloneFile,
    featureModels: container.featureModels,
    getLlm: (provider) => {
      return container.llm(provider);
    },
  });
}
