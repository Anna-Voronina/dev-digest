import type { Container } from '../../platform/container.js';
import { SmartDiffService } from './smart-diff/service.js';

export function createSmartDiffService(container: Container): SmartDiffService {
  return new SmartDiffService({ reader: container.reviewRepo });
}
