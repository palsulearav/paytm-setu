import type {
  CashflowEntry,
  MerchantMetrics,
  UpcomingBill,
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

export function calculateMerchantMetrics(
  entries: CashflowEntry[],
  now = new Date(),
): MerchantMetrics {
  const baselineCutoff = now.getTime() - 30 * DAY_MS;
  const currentCutoff = now.getTime() - 7 * DAY_MS;
  const recent = entries.filter((entry) => {
    const time = Date.parse(entry.occurred_at);
    return time >= baselineCutoff && time <= now.getTime();
  });
  const inflows = recent.filter(
    (entry) => entry.entry_type === "inflow" && entry.category === "qr_sale",
  );
  const outflows = recent.filter((entry) => entry.entry_type === "outflow");
  const baselineTotal = sumAmounts(inflows);
  const currentTotal = sumAmounts(
    inflows.filter((entry) => Date.parse(entry.occurred_at) >= currentCutoff),
  );
  const baselineDailyAvg = baselineTotal / 30;
  const currentDailyAvg = currentTotal / 7;
  const activeDays = new Set(
    inflows.map((entry) => new Date(entry.occurred_at).toISOString().slice(0, 10)),
  );
  const uniquePayers = new Set(inflows.map((entry) => entry.counterparty_hash));
  const netSurplus = roundMoney(baselineTotal - sumAmounts(outflows));
  const safeLoanCap = Math.max(0, Math.round(netSurplus * 0.4));
  const upcomingBill = detectUpcomingBill(
    entries.filter((entry) => entry.entry_type === "outflow"),
    now,
  );
  const currentBalance = netSurplus;
  const projectedGap = upcomingBill
    ? roundMoney(upcomingBill.amount - currentBalance)
    : 0;
  const suggestedLoan = Math.max(
    0,
    Math.min(
      projectedGap > 0 ? projectedGap : safeLoanCap * 0.5,
      safeLoanCap,
    ),
  );

  return {
    baselineDailyAvg: roundMoney(baselineDailyAvg),
    currentDailyAvg: roundMoney(currentDailyAvg),
    cashflowDipPct:
      baselineDailyAvg > 0
        ? roundMoney(((baselineDailyAvg - currentDailyAvg) / baselineDailyAvg) * 100)
        : null,
    consistencyScore: activeDays.size / 30,
    uniquePayerCount: uniquePayers.size,
    uniquePayerRatio:
      inflows.length > 0 ? uniquePayers.size / inflows.length : 0,
    netSurplus,
    safeLoanCap,
    upcomingBill,
    currentBalance,
    projectedGap,
    suggestedLoan: roundMoney(suggestedLoan),
  };
}

export function formatRupees(value: number | string): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);
}

export function formatPercent(value: number, digits = 0): string {
  return `${(value * 100).toFixed(digits)}%`;
}

export function hasMomentOfNeed(metrics: MerchantMetrics): boolean {
  return (
    (metrics.cashflowDipPct !== null && metrics.cashflowDipPct >= 15) ||
    metrics.upcomingBill !== null
  );
}

function sumAmounts(entries: CashflowEntry[]): number {
  return entries.reduce((sum, entry) => sum + Number(entry.amount), 0);
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function detectUpcomingBill(
  outflows: CashflowEntry[],
  now: Date,
): UpcomingBill | null {
  const byCounterparty = new Map<string, CashflowEntry[]>();
  for (const entry of outflows) {
    const occurrences = byCounterparty.get(entry.counterparty_hash) ?? [];
    occurrences.push(entry);
    byCounterparty.set(entry.counterparty_hash, occurrences);
  }

  const candidates: UpcomingBill[] = [];
  for (const occurrences of byCounterparty.values()) {
    if (occurrences.length < 2) continue;
    occurrences.sort(
      (left, right) =>
        Date.parse(left.occurred_at) - Date.parse(right.occurred_at),
    );
    const gaps: number[] = [];
    for (let index = 1; index < occurrences.length; index += 1) {
      gaps.push(
        (Date.parse(occurrences[index].occurred_at) -
          Date.parse(occurrences[index - 1].occurred_at)) /
          DAY_MS,
      );
    }

    const averageGap = gaps.reduce((total, gap) => total + gap, 0) / gaps.length;
    if (
      averageGap <= 0 ||
      gaps.some(
        (gap) => Math.abs(gap - averageGap) > Math.max(2, averageGap * 0.2),
      )
    ) {
      continue;
    }

    const last = occurrences[occurrences.length - 1];
    const predictedDate = new Date(
      Date.parse(last.occurred_at) + averageGap * DAY_MS,
    );
    const daysUntilDue = Math.ceil(
      (predictedDate.getTime() - now.getTime()) / DAY_MS,
    );
    if (daysUntilDue < 1 || daysUntilDue > 3) continue;
    candidates.push({
      amount: roundMoney(
        sumAmounts(occurrences) / occurrences.length,
      ),
      predicted_date: predictedDate.toISOString().slice(0, 10),
      days_until_due: daysUntilDue,
    });
  }

  return candidates.sort((a, b) => a.days_until_due - b.days_until_due)[0] ?? null;
}
