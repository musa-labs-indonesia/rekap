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

export function spendingPatterns(expenses: Expense[], history = expenses) {
  let weekend = 0;
  let weekday = 0;
  const days = new Map<string, number>();
  const items = new Map<string, { name: string; count: number; amount: number; dates: Set<string>; current: boolean }>();

  for (const expense of expenses) {
    const date = dateString(expense.occurred_at);
    const day = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (day === 0 || day === 6) weekend += expense.amount;
    else weekday += expense.amount;
    days.set(date, (days.get(date) ?? 0) + expense.amount);
  }

  const currentIds = new Set(expenses.map((expense) => expense.id));
  for (const expense of history) {
    const date = dateString(expense.occurred_at);
    const name = expense.item.trim().replace(/\s+/g, " ");
    const key = name.toLocaleLowerCase("id-ID");
    if (!key) continue;
    const item = items.get(key) ?? { name, count: 0, amount: 0, dates: new Set<string>(), current: false };
    item.count += 1;
    item.amount += expense.amount;
    item.dates.add(date);
    item.current ||= currentIds.has(expense.id);
    items.set(key, item);
  }

  const highestDay = [...days.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const repeated = [...items.values()]
    .filter((item) => item.current && item.dates.size >= 2)
    .sort((a, b) => b.count - a.count || b.amount - a.amount || a.name.localeCompare(b.name))
    .slice(0, 5);
  return { weekend, weekday, highestDay, repeated };
}
