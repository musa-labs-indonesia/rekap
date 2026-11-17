import { expect, it } from "vitest";
import { comparisonPeriods, spendingPatterns, summarizeExpenses } from "./monthly-insights";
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

it("groups repeated names on different Jakarta dates and splits weekdays from weekends", () => {
  const expense = (id: string, item: string, amount: number, occurred_at: string): Expense => ({
    id, item, amount, occurred_at: Date.parse(occurred_at), category: "Food", category_id: "food",
    reporter_id: null, reporter_name: null, reporter_username: null, channel_id: null,
    external_message_id: null, source: "manual",
  });
  const result = spendingPatterns([
    expense("1", " Kopi  Susu ", 100, "2024-03-01T18:00:00Z"),
    expense("2", "kopi susu", 200, "2024-03-02T12:00:00Z"),
    expense("3", "KOPI SUSU", 300, "2024-03-04T04:00:00Z"),
    expense("4", "Teh", 50, "2024-03-04T04:00:00Z"),
    expense("5", "Teh", 50, "2024-03-04T05:00:00Z"),
  ]);
  expect(result.weekend).toBe(300);
  expect(result.weekday).toBe(400);
  expect(result.highestDay).toEqual(["2024-03-04", 400]);
  expect(result.repeated).toHaveLength(1);
  expect(result.repeated[0]).toMatchObject({ name: "Kopi Susu", count: 3, amount: 600 });
  expect(spendingPatterns([])).toMatchObject({ weekday: 0, weekend: 0, repeated: [] });
});

it("finds purchases across months only when they occur in the selected month", () => {
  const expense = (id: string, item: string, date: string): Expense => ({
    id, item, amount: 100, occurred_at: Date.parse(`${date}T12:00:00+07:00`),
    category: "Other", category_id: "other", reporter_id: null, reporter_name: null,
    reporter_username: null, channel_id: null, external_message_id: null, source: "manual",
  });
  const current = expense("1", "Internet", "2024-03-05");
  const history = [current, expense("2", "internet", "2024-02-05"), expense("3", "Old", "2024-02-01"), expense("4", "Old", "2024-01-01")];
  const result = spendingPatterns([current], history);
  expect(result.repeated.map((item) => [item.name, item.count, item.amount])).toEqual([["Internet", 2, 200]]);
  expect(result.weekday + result.weekend).toBe(100);
});
