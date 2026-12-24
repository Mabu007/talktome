/**
 * Prevent a settled/aborted operation from mutating state owned by a newer turn.
 */
export function isCurrentTurn<T extends object>(
  activeTurn: T | null,
  candidateTurn: T
): boolean {
  return activeTurn === candidateTurn;
}
