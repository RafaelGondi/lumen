/** Both series must share one scale so their lengths remain comparable. */
export function evolutionBarMaximum(months: readonly { income: number; expenses: number }[]): number {
  return months.reduce((max, month) => Math.max(
    max,
    Number.isFinite(month.income) ? month.income : 0,
    Number.isFinite(month.expenses) ? month.expenses : 0,
  ), 1)
}

export function evolutionBarWidth(value: number, maximum: number): string {
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(maximum) || maximum <= 0) return '0%'
  return `${Math.min(100, value / maximum * 100)}%`
}
