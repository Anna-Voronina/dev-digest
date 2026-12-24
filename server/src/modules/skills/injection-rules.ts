import type { ChatMessage, InjectionCheck, InjectionFinding } from '@devdigest/shared';
import { wrapUntrusted } from '@devdigest/reviewer-core';
import {
  INJECTION_MAX_FINDINGS,
  INJECTION_QUOTE_MAX,
  INJECTION_REASON_MAX,
  INJECTION_SYSTEM_PROMPT,
} from './constants.js';
import type { InjectionVerdict, SkillText } from './types.js';

/** Pure rules of the injection check: hidden characters, the prompt, and reading the model's verdict. */

/*
 * Characters a person can't see but a model still reads. Joiners (U+200C, U+200D), direction marks and
 * U+FE0F are left out: emoji and right-to-left languages need them.
 */
const HIDDEN_CHARACTERS =
  /[\u200B\u2060-\u2064\uFEFF\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

const CHECKED_FIELDS: readonly (keyof SkillText)[] = ['name', 'description', 'body'];

/** One finding per field with hidden characters, saying where they are, since nobody can see them. */
export function findHiddenCharacters(text: SkillText): InjectionFinding[] {
  return CHECKED_FIELDS.flatMap((field) => {
    const matches = [...text[field].matchAll(HIDDEN_CHARACTERS)];
    const [firstMatch] = matches;

    if (!firstMatch) {
      return [];
    }

    const line = text[field].slice(0, firstMatch.index).split('\n').length;
    const codePoint = firstMatch[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');

    return [
      {
        reason: `The ${field} has ${matches.length} invisible character(s) that can hide instructions. The first is U+${codePoint} on line ${line}. Retype that part to remove them.`,
        quote: null,
      },
    ];
  });
}

export function buildInjectionMessages(text: SkillText): ChatMessage[] {
  const content = `Name: ${text.name}\n\nDescription: ${text.description}\n\nBody:\n${text.body}`;

  return [
    { role: 'system', content: INJECTION_SYSTEM_PROMPT },
    { role: 'user', content: `## Skill to check\n${wrapUntrusted('skill', content)}` },
  ];
}

/**
 * Turn the model's answer into the stored result. A "clean" verdict that still lists findings counts as
 * flagged, so a contradictory answer can't unlock a skill. Quotes are kept only when they are really in
 * the text, so the user is never shown a passage the model made up.
 */
export function toInjectionCheck(verdict: InjectionVerdict, text: SkillText): InjectionCheck {
  if (verdict.verdict === 'clean' && verdict.findings.length === 0) {
    return { status: 'clean', findings: [] };
  }

  const fullText = collapseSpaces(`${text.name}\n${text.description}\n${text.body}`);
  const findings = verdict.findings.slice(0, INJECTION_MAX_FINDINGS).map((finding) => {
    const quote = collapseSpaces(finding.quote);
    const isRealQuote = quote.length > 0 && fullText.includes(quote);

    return {
      reason: cutText(finding.reason.trim(), INJECTION_REASON_MAX),
      quote: isRealQuote ? cutText(quote, INJECTION_QUOTE_MAX) : null,
    };
  });

  if (findings.length === 0) {
    findings.push({ reason: 'The model found an injection but gave no details.', quote: null });
  }

  return { status: 'flagged', findings };
}

/** Cut by whole characters: Postgres refuses to store half an emoji as JSON. */
function cutText(text: string, maxLength: number): string {
  return Array.from(text).slice(0, maxLength).join('');
}

function collapseSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
