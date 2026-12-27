import type { Container } from '../../platform/container.js';
import { SmartDiffService } from './smart-diff/service.js';
import { RunResultService } from './run-result/service.js';

export function createSmartDiffService(container: Container): SmartDiffService {
  return new SmartDiffService({ reader: container.reviewRepo });
}

export function createRunResultService(container: Container): RunResultService {
  return new RunResultService({ reader: container.reviewRepo });
}
