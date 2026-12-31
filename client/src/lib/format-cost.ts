/* Cost and token formatting for agent runs, shared by RunCostBadge and the
   trace drawer. Missing data renders "—", never a fake "$0.00". */

import numeral from "numeral";

/** Placeholder for a missing value — never render "$0.00" for "no data". */
export const NO_VALUE = "—";

/** Smallest amount `formatUsd` can show; anything below renders as "<$0.0001". */
export const MIN_SHOWN_USD = 0.0001;

/** USD with two decimals, the same for every amount. */
export function formatUsd(usd: number | null | undefined): string {
  return numeral(usd ?? 0).format("$0,0.00");
}

/** Compact token count: 950 → "950", 8_234 → "8.2K", 1_250_000 → "1.3M". */
export function formatTokenCount(count: number): string {
  if (count < 1000) return String(count);

  // Compare the ROUNDED thousands, so 999_950 → "1.0M" (not "1000.0K").
  const thousands = Math.round(count / 100) / 10;
  if (thousands < 1000) return `${thousands.toFixed(1)}K`;

  const millions = Math.round(count / 100_000) / 10;

  return `${millions.toFixed(1)}M`;
}

/** "8.2K→1.3K", or null when either side is unknown. */
export function formatTokenFlow(
  tokensIn: number | null | undefined,
  tokensOut: number | null | undefined,
): string | null {
  if (tokensIn == null || tokensOut == null) return null;

  return `${formatTokenCount(tokensIn)}→${formatTokenCount(tokensOut)}`;
}
