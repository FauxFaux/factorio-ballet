/** One-off repairs use broken items supplied at the start of Nullius. */
export function isNulliusStarterRepair(id: string): boolean {
  return id.startsWith('nullius-broken-');
}
