import { expect, it } from "vitest";
import { comparisonPeriods, summarizeExpenses } from "./monthly-insights";
import type { Expense } from "./api";

it("compares equal elapsed days and caps the comparison at the shorter month", () => {
  expect(comparisonPeriods("2024-03", "2024-03-31")).toEqual({
    current: { start: "2024-03-01", end: "2024-03-29" },
    previous: { start: "2024-02-01", end: "2024-02-29" },
  });
  expect(comparisonPeriods("2024-02", "2024-03-31").previous.end).toBe("2024-01-31");
});

it("excludes transactions outside the comparable period and groups by category ID", () => {
  const expense = (id: string, amount: number, date: string, name: string): Expense => ({
    id, item: id, amount, occurred_at: Date.parse(`${date}T12:00:00+07:00`),
    category: name, category_id: "category", reporter_id: null, reporter_name: null,
    reporter_username: null, channel_id: null, external_message_id: null, source: "manual",
  });
  const result = summarizeExpenses([expense("a", 100, "2024-03-01", "Food"), expense("b", 200, "2024-03-15", "Food"), expense("c", 1000, "2024-03-31", "Food")], "2024-03-15");
  expect(result.total).toBe(300);
  expect(result.largest?.id).toBe("b");
  expect(result.categories.get("category")?.amount).toBe(300);
});
