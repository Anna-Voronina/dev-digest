/** The checks of the model's answer: it can be wrong, or written to mislead. */
import { RiskKind, type ReviewFocusItem, type Risk, type RiskSeverity } from '@devdigest/shared';
import { cleanText } from '../../_shared/helpers.js';
import {
  MAX_EXPLANATION_CHARS,
  MAX_REASON_CHARS,
  MAX_REVIEW_FOCUS,
  MAX_RISK_TITLE_CHARS,
  MAX_RISKS,
  MAX_SUMMARY_CHARS,
} from '../constants.js';
import type { BriefAnswer, CallerFile, CheckedAnswer } from '../types.js';

export interface AnswerSources {
  /** Every saved file of the PR, with the lines its shown diff has in the new version. */
  prFiles: { path: string; newLines: number[] }[];
  /** Every caller file of the map, with all its lines. */
  callerLines: CallerFile[];
}

const SEVERITY_RANKS: Record<RiskSeverity, number> = { high: 0, medium: 1, low: 2 };

/** The closest line, and of two equally close ones the lower. Null without lines. */
function findClosestLine(lines: number[], wanted: number): number | null {
  return lines.reduce<number | null>((closest, line) => {
    if (closest === null) {
      return line;
    }

    const difference = Math.abs(line - wanted) - Math.abs(closest - wanted);

    return difference < 0 || (difference === 0 && line < closest) ? line : closest;
  }, null);
}

function hasBlankText(answer: BriefAnswer): boolean {
  const texts = [
    answer.summary,
    ...answer.risks.flatMap((risk) => {
      return [risk.title, risk.explanation];
    }),
    ...answer.review_focus.map((item) => {
      return item.reason;
    }),
  ];

  return texts.some((text) => {
    return cleanText(text, MAX_SUMMARY_CHARS) === '';
  });
}

function toRiskKind(kind: string): RiskKind {
  const known = RiskKind.safeParse(kind.trim());

  return known.success ? known.data : 'other';
}

/**
 * Keep only what points at a file of the PR or the map, move lines to ones that can be
 * shown, then sort, limit and cut. Null when a text is blank: the answer has the wrong form.
 */
export function checkAnswer(
  answer: BriefAnswer,
  { prFiles, callerLines }: AnswerSources,
): CheckedAnswer | null {
  if (hasBlankText(answer)) {
    return null;
  }

  const prLines = new Map(
    prFiles.map(({ path, newLines }) => {
      return [path, newLines];
    }),
  );
  const mapLines = new Map(
    callerLines.map(({ path, lines }) => {
      return [path, lines];
    }),
  );

  const knownRisks: Risk[] = answer.risks.flatMap((risk) => {
    const paths = risk.file_refs.map((path) => {
      return path.trim();
    });
    const files = [...new Set(paths)].filter((path) => {
      return prLines.has(path) || mapLines.has(path);
    });

    return files.length === 0 ? [] : [{ ...risk, kind: toRiskKind(risk.kind), file_refs: files }];
  });

  const knownItems = answer.review_focus.flatMap((item) => {
    const file = item.file.trim();
    // For a file that is in both, the lines of the PR's diff count.
    const lines = prLines.get(file) ?? mapLines.get(file);
    const line = lines ? findClosestLine(lines, item.line) : null;

    return line === null
      ? []
      : [{ file, line, reason: item.reason, isCorrected: line !== item.line }];
  });

  const risks = [...knownRisks]
    .sort((first, second) => {
      return SEVERITY_RANKS[first.severity] - SEVERITY_RANKS[second.severity];
    })
    .slice(0, MAX_RISKS)
    .map((risk) => {
      return {
        ...risk,
        title: cleanText(risk.title, MAX_RISK_TITLE_CHARS),
        explanation: cleanText(risk.explanation, MAX_EXPLANATION_CHARS),
      };
    });
  const keptItems = knownItems.slice(0, MAX_REVIEW_FOCUS);
  const reviewFocus: ReviewFocusItem[] = keptItems.map(({ file, line, reason }) => {
    return { file, line, reason: cleanText(reason, MAX_REASON_CHARS) };
  });
  const namedFiles = [
    ...risks.flatMap((risk) => {
      return risk.file_refs;
    }),
    ...reviewFocus.map((item) => {
      return item.file;
    }),
  ];

  return {
    summary: cleanText(answer.summary, MAX_SUMMARY_CHARS),
    risks,
    review_focus: reviewFocus,
    risksNamed: answer.risks.length,
    reviewFocusNamed: answer.review_focus.length,
    mapFiles: [...new Set(namedFiles)].filter((path) => {
      return !prLines.has(path);
    }),
    removedRisks: answer.risks.length - knownRisks.length,
    removedFocusItems: answer.review_focus.length - knownItems.length,
    correctedLines: keptItems.filter((item) => {
      return item.isCorrected;
    }).length,
  };
}
