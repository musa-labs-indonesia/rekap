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

export function categoryBaseline(month: string, current: Expense[], history: Expense[], today = initialDate()) {
  if (month <= "0001-03") return null;
  const months = [3, 2, 1].map((offset) => {
    const date = new Date(`${month}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() - offset);
    return date.toISOString().slice(0, 7);
  });
  const partial = month === today.slice(0, 7);
  const day = partial
    ? Math.min(Number(today.slice(-2)), ...months.map((value) => Number(monthRange(value, today).end.slice(-2))))
    : null;
  const inPeriod = (expense: Expense) => day === null || Number(dateString(expense.occurred_at).slice(-2)) <= day;
  const currentTotals = new Map<string, { name: string; amount: number }>();
  const priorTotals = new Map<string, Map<string, number>>();
  for (const expense of current.filter(inPeriod)) {
    const entry = currentTotals.get(expense.category_id) ?? { name: expense.category, amount: 0 };
    entry.amount += expense.amount;
    currentTotals.set(expense.category_id, entry);
  }
  for (const expense of history.filter(inPeriod)) {
    const expenseMonth = dateString(expense.occurred_at).slice(0, 7);
    if (!months.includes(expenseMonth)) continue;
    const totals = priorTotals.get(expense.category_id) ?? new Map<string, number>();
    totals.set(expenseMonth, (totals.get(expenseMonth) ?? 0) + expense.amount);
    priorTotals.set(expense.category_id, totals);
  }
  const categories = [...currentTotals.entries()].map(([id, entry]) => {
    const prior = priorTotals.get(id);
    const average = prior?.size === 3 ? Math.round(months.reduce((sum, value) => sum + (prior.get(value) ?? 0), 0) / 3) : null;
    return { ...entry, average, difference: average === null ? null : entry.amount - average };
  }).sort((a, b) => Math.abs(b.difference ?? 0) - Math.abs(a.difference ?? 0) || b.amount - a.amount);
  return { months, day, categories };
}
