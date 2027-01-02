/** Whether a `generated_at` is later than a moment given in epoch milliseconds. */
export function isGeneratedAfter(generatedAt: string | null, moment: number): boolean {
  return generatedAt !== null && Date.parse(generatedAt) > moment;
}
