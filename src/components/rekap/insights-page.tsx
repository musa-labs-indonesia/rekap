import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ReceiptText, TrendingUp, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ApiError } from "./api";
import { useApp } from "./app-provider";
import { MonthFilter } from "./month-filter";
import { categoryBaseline, comparisonPeriods, spendingPatterns, summarizeExpenses } from "./monthly-insights";
import { PageHeader } from "./page-header";
import { QueryError } from "./query-error";
import { StatCard } from "./stat-card";
import { useSpendData } from "./use-spend-data";
import { initialDate, monthRange, percentage, periodLabel, rupiah } from "./utils";

async function budgetRequest(profile: string, month: string, amount?: number | null) {
  const response = await fetch(amount === undefined
    ? `/api/budget?${new URLSearchParams({ profile, month })}`
    : "/api/budget", amount === undefined ? undefined : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile, month, amount }),
    });
  if (response.status === 401) throw new ApiError(401, "Sesi berakhir. Silakan masuk lagi.");
  if (!response.ok) throw new Error("Anggaran tidak dapat disimpan atau dimuat.");
  return response.json() as Promise<{ amount: number | null }>;
}

function BudgetForm({ profile, month, amount, onUnauthorized }: {
  profile: string;
  month: string;
  amount: number | null;
  onUnauthorized: () => void;
}) {
  const [value, setValue] = useState(amount === null ? "" : String(amount));
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: (next: number | null) => budgetRequest(profile, month, next),
    onSuccess: () => client.invalidateQueries({ queryKey: ["budget", profile, month] }),
    onError: (error) => { if (error instanceof ApiError && error.status === 401) onUnauthorized(); },
  });
  const number = Number(value);
  const valid = /^\d+$/.test(value) && Number.isSafeInteger(number) && number > 0;

  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
      event.preventDefault();
      if (valid) mutation.mutate(number);
    }}>
      <Field className="w-full max-w-xs">
        <FieldLabel htmlFor="budget-amount">Anggaran bulanan (Rp)</FieldLabel>
        <Input id="budget-amount" inputMode="numeric" type="text" value={value} placeholder="Contoh: 3000000" onChange={(event) => setValue(event.target.value)} />
      </Field>
      <Button type="submit" disabled={!valid || mutation.isPending}>Simpan</Button>
      {amount !== null ? <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => mutation.mutate(null)}>Hapus anggaran</Button> : null}
      {mutation.isError ? <p role="alert" className="w-full text-sm text-destructive">{mutation.error.message}</p> : null}
      {mutation.isSuccess ? <p role="status" className="w-full text-sm text-muted-foreground">Anggaran diperbarui.</p> : null}
    </form>
  );
}

export function InsightsPage() {
  const { selectedProfileId, handleUnauthorized } = useApp();
  const [month, setMonth] = useState(() => initialDate().slice(0, 7));
  const range = monthRange(month);
  const periods = comparisonPeriods(month);
  const historyDate = new Date(`${range.start}T00:00:00Z`);
  historyDate.setUTCMonth(historyDate.getUTCMonth() - 2);
  const historyStart = month <= "0001-02" ? "0001-01-01" : historyDate.toISOString().slice(0, 10);
  const baselineDate = new Date(`${range.start}T00:00:00Z`);
  baselineDate.setUTCMonth(baselineDate.getUTCMonth() - 3);
  const baselineStart = month <= "0001-03" ? "0001-01-01" : baselineDate.toISOString().slice(0, 10);
  const current = useSpendData({ profileId: selectedProfileId, start: range.start, end: range.end, category: "", onUnauthorized: handleUnauthorized });
  const previous = useSpendData({ profileId: month === "0001-01" ? "" : selectedProfileId, start: periods.previous.start, end: periods.previous.end, category: "", onUnauthorized: handleUnauthorized });
  const history = useSpendData({ profileId: selectedProfileId, start: historyStart, end: range.end, category: "", onUnauthorized: handleUnauthorized });
  const baselineHistory = useSpendData({ profileId: month <= "0001-03" ? "" : selectedProfileId, start: baselineStart, end: periods.previous.end, category: "", onUnauthorized: handleUnauthorized });
  const budget = useQuery({
    queryKey: ["budget", selectedProfileId, month],
    queryFn: () => budgetRequest(selectedProfileId, month),
    enabled: Boolean(selectedProfileId),
    retry: false,
  });
  useEffect(() => {
    if (budget.error instanceof ApiError && budget.error.status === 401) handleUnauthorized();
  }, [budget.error, handleUnauthorized]);

  const total = summarizeExpenses(current.expenses, range.end);
  const patterns = spendingPatterns(current.expenses, history.expenses);
  const baseline = categoryBaseline(month, current.expenses, baselineHistory.expenses);
  const comparable = summarizeExpenses(current.expenses, periods.current.end);
  const prior = summarizeExpenses(previous.expenses, periods.previous.end);
  const changes = [...new Set([...comparable.categories.keys(), ...prior.categories.keys()])].map((id) => {
    const currentCategory = comparable.categories.get(id);
    const priorCategory = prior.categories.get(id);
    return { name: currentCategory?.name ?? priorCategory?.name ?? "", difference: (currentCategory?.amount ?? 0) - (priorCategory?.amount ?? 0) };
  }).filter((item) => item.difference !== 0).sort((a, b) => b.difference - a.difference);
  const increase = changes.find((item) => item.difference > 0);
  const decrease = [...changes].reverse().find((item) => item.difference < 0);
  const difference = comparable.total - prior.total;
  const amount = budget.data?.amount;
  const loading = current.loading || previous.loading || history.loading;
  const error = current.error || previous.error || history.error;

  return (
    <div className="pb-10">
      <PageHeader title="Analisis bulanan" actions={<Button variant="outline" className="hidden sm:inline-flex" asChild><Link to="/transactions">Transaksi <ArrowRight /></Link></Button>} />
      <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <p className="text-sm text-muted-foreground">Analisis berdasarkan transaksi yang tercatat.</p>
          <MonthFilter selectedMonth={month} selectMonth={setMonth} />
        </div>
        {!selectedProfileId ? <p>Pilih profil untuk melihat analisis.</p> : null}
        <Card className="[--card-spacing:var(--space-5)]">
          <CardHeader><CardTitle>Anggaran bulanan</CardTitle><CardDescription>Anggaran hanya berlaku untuk profil dan bulan yang dipilih.</CardDescription></CardHeader>
          <CardContent>
            {budget.isLoading && selectedProfileId ? <p>Memuat anggaran…</p> : budget.isError ? <QueryError message={budget.error.message} onRetry={budget.refetch} /> : selectedProfileId && budget.data ? <BudgetForm key={`${selectedProfileId}-${month}-${budget.data.amount}`} profile={selectedProfileId} month={month} amount={budget.data.amount} onUnauthorized={handleUnauthorized} /> : null}
          </CardContent>
        </Card>
        {error ? <QueryError message={error} onRetry={() => { current.reload(); previous.reload(); history.reload(); }} /> : null}
        {loading ? <p>Memuat analisis…</p> : !error && selectedProfileId ? <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard label="Pengeluaran tercatat" value={rupiah(total.total)} detail={`${current.expenses.length} transaksi · ${periodLabel(range.start, range.end)}`} icon={Wallet} />
            {budget.data ? amount != null ? <StatCard label={total.total > amount ? "Melebihi anggaran" : "Sisa anggaran"} value={rupiah(Math.abs(amount - total.total))} detail={`${percentage(total.total, amount)}% dari ${rupiah(amount)} terpakai`} icon={TrendingUp} progress={{ value: Math.min(100, percentage(total.total, amount)), className: "bg-chart-1" }} /> : <StatCard label="Anggaran" value="Belum diatur" detail="Tambahkan anggaran untuk melihat sisa." icon={TrendingUp} /> : null}
            <StatCard label="Transaksi terbesar" value={total.largest ? rupiah(total.largest.amount) : "Belum ada"} detail={total.largest ? `${total.largest.item} · ${percentage(total.largest.amount, total.total)}% dari total` : "Belum ada transaksi tercatat"} icon={ReceiptText} />
          </div>
          <Card className="[--card-spacing:var(--space-5)]">
            <CardHeader><CardTitle>Perbandingan bulan sebelumnya</CardTitle><CardDescription>{periodLabel(periods.current.start, periods.current.end)} dibandingkan {periodLabel(periods.previous.start, periods.previous.end)}. Perbandingan bulan berjalan memakai jumlah hari yang sama.</CardDescription></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {month === "0001-01" ? <p>Periode sebelumnya tidak tersedia.</p> : !previous.expenses.length ? <p>Belum ada transaksi tercatat pada periode sebelumnya. Perbandingan belum tersedia.</p> : <>
                <p>{difference === 0 ? "Pengeluaran tercatat sama dengan periode sebelumnya." : `Pengeluaran tercatat ${difference > 0 ? "naik" : "turun"} ${rupiah(Math.abs(difference))} (${percentage(Math.abs(difference), prior.total)}%) dibandingkan periode sebelumnya.`}</p>
                {increase ? <p>Kenaikan kategori terbesar: {increase.name}, {rupiah(increase.difference)}.</p> : null}
                {decrease ? <p>Penurunan kategori terbesar: {decrease.name}, {rupiah(-decrease.difference)}.</p> : null}
              </>}
            </CardContent>
          </Card>
          <Card className="[--card-spacing:var(--space-5)]">
            <CardHeader><CardTitle>Rata-rata kategori</CardTitle><CardDescription>Pengeluaran kategori dibandingkan rata-rata tiga bulan sebelumnya. Hanya kategori dengan transaksi pada setiap bulan yang dibandingkan.</CardDescription></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {baselineHistory.loading ? <p>Memuat rata-rata…</p> : baselineHistory.error ? <QueryError message={baselineHistory.error} onRetry={baselineHistory.reload} /> : !baseline ? <p>Riwayat tiga bulan sebelumnya tidak tersedia.</p> : !baseline.categories.length ? <p>Belum ada transaksi tercatat pada periode yang dibandingkan.</p> : <>
                <p className="text-muted-foreground">{baseline.day ? `Perbandingan tanggal 1–${baseline.day} pada setiap bulan.` : "Perbandingan menggunakan bulan penuh."} Data transaksi yang belum dicatat tidak dapat diperhitungkan.</p>
                <ul className="divide-y">{baseline.categories.map((item) => <li key={item.name} className="py-3 first:pt-0 last:pb-0"><span className="font-medium">{item.name}: </span>{item.average === null ? "Rata-rata tidak tersedia; transaksi belum tercatat pada setiap bulan sebelumnya." : item.amount === item.average ? `${rupiah(item.amount)}, sama dengan rata-rata.` : `${rupiah(item.amount)}, ${rupiah(Math.abs(item.amount - item.average))} ${item.amount > item.average ? "di atas" : "di bawah"} rata-rata ${rupiah(item.average)}.`}</li>)}</ul>
              </>}
            </CardContent>
          </Card>
          <div className="grid gap-6 xl:grid-cols-2">
            <Card className="[--card-spacing:var(--space-5)]">
              <CardHeader><CardTitle>Pola pengeluaran</CardTitle><CardDescription>Berdasarkan transaksi pada bulan yang dipilih, dalam waktu Jakarta.</CardDescription></CardHeader>
              <CardContent className="space-y-3 text-sm">
                {patterns.highestDay ? <>
                  <p>Hari kerja: {rupiah(patterns.weekday)} · {percentage(patterns.weekday, total.total)}% dari total.</p>
                  <p>Akhir pekan: {rupiah(patterns.weekend)} · {percentage(patterns.weekend, total.total)}% dari total.</p>
                  <p>Pengeluaran harian terbesar: {rupiah(patterns.highestDay[1])} pada {periodLabel(patterns.highestDay[0], patterns.highestDay[0])}.</p>
                </> : <p>Belum ada transaksi tercatat pada bulan ini.</p>}
              </CardContent>
            </Card>
            <Card className="[--card-spacing:var(--space-5)]">
              <CardHeader><CardTitle>Pembelian berulang</CardTitle><CardDescription>Barang pada bulan ini yang tercatat pada sedikitnya dua tanggal selama tiga bulan terakhir. Ini bukan kepastian langganan.</CardDescription></CardHeader>
              <CardContent>
                {patterns.repeated.length ? <ul className="divide-y text-sm">{patterns.repeated.map((item) => <li key={item.name} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"><span className="min-w-0 break-words font-medium">{item.name}</span><span className="text-muted-foreground">{item.count} transaksi · {rupiah(item.amount)}</span></li>)}</ul> : <p className="text-sm">Belum ada barang bulan ini yang tercatat pada dua tanggal berbeda dalam periode tersebut.</p>}
                {patterns.repeated.length ? <p className="mt-4 text-xs text-muted-foreground">Jumlah mencakup {periodLabel(historyStart, range.end)}. Menampilkan hingga 5 barang, berdasarkan jumlah transaksi. Nama berbeda tidak digabungkan.</p> : null}
              </CardContent>
            </Card>
          </div>
        </> : null}
      </div>
    </div>
  );
}
