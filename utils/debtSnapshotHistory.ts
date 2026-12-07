/** An absent source is unknown, not a zero balance. Never fall back to the old total. */
export function selectedDebtSnapshotBalance(
  breakdownJson: string | null,
  selectedIds: readonly string[],
): number | null {
  if (!selectedIds.length) return 0
  try {
    const rows: unknown = JSON.parse(breakdownJson ?? '')
    if (!Array.isArray(rows)) return null
    const balances = new Map<string, number>()
    for (const row of rows) {
      if (!row || typeof row.id !== 'string' || typeof row.balance !== 'number' ||
          !Number.isFinite(row.balance) || row.balance < 0 || balances.has(row.id)) return null
      balances.set(row.id, row.balance)
    }
    if (selectedIds.some((id) => !balances.has(id))) return null
    const total = [...new Set(selectedIds)].reduce((sum, id) => sum + balances.get(id)!, 0)
    return Math.round((total + Number.EPSILON) * 100) / 100
  }
  catch {
    return null
  }
}
