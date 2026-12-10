/** The clarity limits of 04-ui.md §2. The kit enforces them and `clarity-limits.test.ts` fails the build if one is crossed. */
export const LIMITS = {
  largeNumbers: 1,
  smallNumbers: 3,
  cardsAboveFold: 4,
  cardsPerScreen: 5,
  tableColumnsDesktop: 5,
  filterChips: 2,
  filledButtonsPerScreen: 1,
  tapMinPx: 44,
  inputFontPx: 16,
} as const;
