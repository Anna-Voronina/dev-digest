/** A rough token count for a text of this length: about four characters per token. */
export function estimateTokensFromLength(length: number): number {
  return Math.ceil(length / 4);
}

/** A rough token count for run logs. */
export function estimateTokens(text: string): number {
  return estimateTokensFromLength(text.length);
}
