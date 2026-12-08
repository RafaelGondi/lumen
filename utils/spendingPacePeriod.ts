/** Only completed months and the current month are available in this report. */
export function resolveSpendingPaceMonth(value: unknown, currentMonth: string): string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value)) return currentMonth
  return value > currentMonth ? currentMonth : value
}
