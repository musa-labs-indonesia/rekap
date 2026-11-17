import type { Expense } from "./api";
import { dateString, initialDate, monthRange } from "./utils";

export function comparisonPeriods(month: string, today = initialDate()) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - 1);
  const previousMonth = date.toISOString().slice(0, 7);
  const previous = monthRange(previousMonth, today);
  const current = monthRange(month, today);
  if (month !== today.slice(0, 7)) return { current, previous };
  const day = Math.min(Number(current.end.slice(-2)), Number(previous.end.slice(-2)));
  const suffix = String(day).padStart(2, "0");
  return {
    current: { ...current, end: `${month}-${suffix}` },
    previous: { ...previous, end: `${previousMonth}-${suffix}` },
  };
}

export function summarizeExpenses(expenses: Expense[], end: string) {
  const categories = new Map<string, { name: string; amount: number }>();
  let total = 0;
  let largest: Expense | null = null;
  for (const expense of expenses) {
    if (dateString(expense.occurred_at) > end) continue;
    total += expense.amount;
    if (!largest || expense.amount > largest.amount) largest = expense;
    const category = categories.get(expense.category_id) ?? { name: expense.category, amount: 0 };
    category.amount += expense.amount;
    categories.set(expense.category_id, category);
  }
  return { total, largest, categories };
}
