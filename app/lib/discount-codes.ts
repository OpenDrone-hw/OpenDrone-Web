/** The cart's "Discount code" field. Plain TypeScript, no imports. */

/** A discount code as typed: trimmed, upper case, no spaces; null when it
 *  cannot be a Shopify code (empty, too long, or other characters). */
export function discountCodeInput(input: string): string | null {
  const code = input.trim().toUpperCase().replace(/\s+/g, '');
  return /^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code) ? code : null;
}

/** The code the cart shows as applied: the first code Shopify accepted, else
 *  the first one typed. */
export function cartDiscountCode(
  codes: ReadonlyArray<{code: string; applicable: boolean}> | undefined,
): {code: string; applicable: boolean} | null {
  const first = codes?.find((c) => c.applicable) ?? codes?.[0];
  return first ? {code: first.code, applicable: first.applicable} : null;
}
