import type { Container } from '../../platform/container.js';
import { InjectionChecker } from './injection-checker.js';
import { SkillsRepository } from './repository.js';
import { SkillsService } from './service.js';

export function createSkillsService(container: Container): SkillsService {
  return new SkillsService({
    store: new SkillsRepository(container.db),
    textChecker: new InjectionChecker({
      featureModels: container.featureModels,
      getLlm: (provider) => {
        return container.llm(provider);
      },
    }),
    remoteFiles: container.remoteFiles,
  });
}
