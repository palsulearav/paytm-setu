import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PAGE_SIZE = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CONSENT_SCOPE = "qr_cashflow_aggregated_summary";
const MERCHANT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Mode = "risk_card" | "nudge" | "qa" | "tts";
type Language = "en" | "hi" | "mr";
type EntryType = "inflow" | "outflow";

interface RequestBody {
  mode?: unknown;
  merchant_id?: unknown;
  loan_id?: unknown;
  question?: unknown;
  lang?: unknown;
  text?: unknown;
}

interface CashflowEntry {
  amount: number | string;
  entry_type: EntryType;
  counterparty_hash: string;
  category: string | null;
  occurred_at: string;
}

interface UpcomingBill {
  amount: number;
  predicted_date: string;
  days_until_due: number;
}

interface MerchantStats {
  baseline_daily_avg: number;
  current_daily_avg: number;
  cashflow_dip_pct: number | null;
  consistency_score: number;
  unique_payer_count: number;
  unique_payer_ratio: number;
  net_surplus: number;
  safe_loan_cap: number;
  upcoming_bill: UpcomingBill | null;
  current_balance: number;
  projected_gap: number;
  suggested_loan: number;
}

interface QAGroundedMetrics {
  qr_30d_daily_avg: number;
  qr_7d_daily_avg: number;
  consistency_percent: number;
  unique_payers: number;
  unique_payer_ratio_percent: number;
  safe_loan_cap: number;
  fixed_total: number;
  principal: number;
  agreed_fee: number;
  net_surplus: number;
}

interface LoanTerms {
  requested_amount: number;
  fee_amount: number;
  total_repayable: number;
}

interface RiskCard {
  headline: string;
  summary: string;
  strengths: string[];
  watchout: string;
}

function isRiskCard(value: unknown): value is RiskCard {
  return isRecord(value) &&
    typeof value.headline === "string" &&
    typeof value.summary === "string" &&
    Array.isArray(value.strengths) &&
    value.strengths.every((item) => typeof item === "string") &&
    typeof value.watchout === "string";
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getLanguage(value: unknown): Language {
  return value === "hi" || value === "mr" ? value : "en";
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatRupees(value: number): string {
  return `₹${Math.round(value).toLocaleString("en-IN")}`;
}

function detectUpcomingBill(
  outflows: CashflowEntry[],
  now: Date,
): UpcomingBill | null {
  const grouped = new Map<string, CashflowEntry[]>();
  for (const entry of outflows) {
    const group = grouped.get(entry.counterparty_hash) ?? [];
    group.push(entry);
    grouped.set(entry.counterparty_hash, group);
  }

  const candidates: UpcomingBill[] = [];
  for (const occurrences of grouped.values()) {
    if (occurrences.length < 2) continue;
    occurrences.sort(
      (a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at),
    );

    const gaps: number[] = [];
    for (let index = 1; index < occurrences.length; index++) {
      gaps.push(
        (Date.parse(occurrences[index].occurred_at) -
          Date.parse(occurrences[index - 1].occurred_at)) /
          DAY_MS,
      );
    }

    const averageGap = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
    if (
      averageGap <= 0 ||
      gaps.some((gap) => Math.abs(gap - averageGap) > Math.max(2, averageGap * 0.2))
    ) {
      continue;
    }

    const lastOccurrence = occurrences[occurrences.length - 1];
    const predictedDate = new Date(
      Date.parse(lastOccurrence.occurred_at) + averageGap * DAY_MS,
    );
    const daysUntilDue = Math.ceil(
      (predictedDate.getTime() - now.getTime()) / DAY_MS,
    );
    if (daysUntilDue < 1 || daysUntilDue > 3) continue;

    const averageAmount =
      occurrences.reduce((sum, entry) => sum + Number(entry.amount), 0) /
      occurrences.length;
    candidates.push({
      amount: roundMoney(averageAmount),
      predicted_date: predictedDate.toISOString().slice(0, 10),
      days_until_due: daysUntilDue,
    });
  }

  return candidates.sort((a, b) => a.days_until_due - b.days_until_due)[0] ?? null;
}

async function fetchAllOutflows(
  supabase: ReturnType<typeof createClient>,
  merchantId: string,
): Promise<CashflowEntry[]> {
  const rows: CashflowEntry[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("cashflow_entries")
      .select("amount, entry_type, counterparty_hash, category, occurred_at")
      .eq("user_id", merchantId)
      .eq("entry_type", "outflow")
      .order("occurred_at", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(`Could not load supplier outflows: ${error.message}`);
    const page = (data ?? []) as CashflowEntry[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

async function fetchRecentEntries(
  supabase: ReturnType<typeof createClient>,
  merchantId: string,
  since: string,
): Promise<CashflowEntry[]> {
  const rows: CashflowEntry[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("cashflow_entries")
      .select("amount, entry_type, counterparty_hash, category, occurred_at")
      .eq("user_id", merchantId)
      .gte("occurred_at", since)
      .order("occurred_at", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(`Could not load recent cashflows: ${error.message}`);
    const page = (data ?? []) as CashflowEntry[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

async function calculateStats(
  supabase: ReturnType<typeof createClient>,
  merchantId: string,
): Promise<MerchantStats> {
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS).toISOString();

  const [recentResult, outflows] = await Promise.all([
    fetchRecentEntries(supabase, merchantId, thirtyDaysAgo),
    fetchAllOutflows(supabase, merchantId),
  ]);

  const recentEntries = recentResult;
  const inflows = recentEntries.filter(
    (entry) => entry.entry_type === "inflow" && entry.category === "qr_sale",
  );
  const recentOutflows = recentEntries.filter(
    (entry) => entry.entry_type === "outflow",
  );
  const sevenDayCutoff = Date.parse(sevenDaysAgo);
  const baselineTotal = inflows.reduce(
    (sum, entry) => sum + Number(entry.amount),
    0,
  );
  const currentTotal = inflows
    .filter((entry) => Date.parse(entry.occurred_at) >= sevenDayCutoff)
    .reduce((sum, entry) => sum + Number(entry.amount), 0);
  const baselineDailyAvg = baselineTotal / 30;
  const currentDailyAvg = currentTotal / 7;
  const inflowDays = new Set(
    inflows.map((entry) => new Date(entry.occurred_at).toISOString().slice(0, 10)),
  );
  const uniquePayers = new Set(inflows.map((entry) => entry.counterparty_hash));
  const totalOutflows = recentOutflows.reduce(
    (sum, entry) => sum + Number(entry.amount),
    0,
  );
  const netSurplus = roundMoney(baselineTotal - totalOutflows);
  const safeLoanCap = Math.max(0, Math.round(netSurplus * 0.4));
  const upcomingBill = detectUpcomingBill(outflows, now);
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
    baseline_daily_avg: roundMoney(baselineDailyAvg),
    current_daily_avg: roundMoney(currentDailyAvg),
    cashflow_dip_pct:
      baselineDailyAvg > 0
        ? roundMoney(((baselineDailyAvg - currentDailyAvg) / baselineDailyAvg) * 100)
        : null,
    consistency_score: inflowDays.size / 30,
    unique_payer_count: uniquePayers.size,
    unique_payer_ratio:
      inflows.length > 0 ? uniquePayers.size / inflows.length : 0,
    net_surplus: netSurplus,
    safe_loan_cap: safeLoanCap,
    upcoming_bill: upcomingBill,
    current_balance: currentBalance,
    projected_gap: projectedGap,
    suggested_loan: roundMoney(suggestedLoan),
  };
}

function fallbackRiskCard(stats: MerchantStats): RiskCard {
  const strengths: string[] = [];
  if (stats.consistency_score > 0) {
    strengths.push(
      `QR inflows were recorded on ${Math.round(stats.consistency_score * 30)} of the last 30 days.`,
    );
  }
  if (stats.unique_payer_count > 0) {
    strengths.push(
      `${stats.unique_payer_count} distinct hashed payers appear in recent inflows.`,
    );
  }

  return {
    headline: "Cash-flow summary based on recorded activity",
    summary:
      `The 30-day average QR inflow is ${formatRupees(stats.baseline_daily_avg)} per day; ` +
      `the 7-day average is ${formatRupees(stats.current_daily_avg)} per day.`,
    strengths,
    watchout:
      stats.cashflow_dip_pct === null
        ? "There is not enough recent inflow data to calculate a cash-flow dip."
        : `The calculated cash-flow dip is ${stats.cashflow_dip_pct}%. This summary is not a lending decision.`,
  };
}

function fallbackNudge(stats: MerchantStats, language: Language): string {
  const dipText =
    stats.cashflow_dip_pct === null
      ? "There is not enough QR inflow history to calculate a cash-flow dip."
      : `QR inflows average ${formatRupees(stats.baseline_daily_avg)} per day over 30 days and ${formatRupees(stats.current_daily_avg)} over 7 days, a ${stats.cashflow_dip_pct}% dip.`;
  const billText = stats.upcoming_bill
    ? `A supplier bill of about ${formatRupees(stats.upcoming_bill.amount)} is expected in ${stats.upcoming_bill.days_until_due} days.`
    : "";
  const reason = [dipText, billText].filter(Boolean).join(" ");
  const loanText =
    stats.suggested_loan > 0
      ? `A P2P loan of up to ${formatRupees(stats.suggested_loan)} is suggested, with a fixed total and flexible repayment of 10% of daily QR sales without bounce fees.`
      : "No loan amount is suggested by the current cash-flow figures.";

  if (language === "hi") {
    const first = stats.upcoming_bill
      ? `${formatRupees(stats.upcoming_bill.amount)} का सप्लायर बिल लगभग ${stats.upcoming_bill.days_until_due} दिनों में आने की उम्मीद है।`
      : stats.cashflow_dip_pct === null
      ? "QR आय के आधार पर नकदी प्रवाह में गिरावट की गणना के लिए पर्याप्त जानकारी नहीं है।"
      : `QR आय का दैनिक औसत पिछले 30 दिनों में ${formatRupees(stats.baseline_daily_avg)} और पिछले 7 दिनों में ${formatRupees(stats.current_daily_avg)} रहा, यानी ${stats.cashflow_dip_pct}% की गिरावट।`;
    const second = stats.suggested_loan > 0
      ? `${formatRupees(stats.suggested_loan)} तक का P2P ऋण सुझाया गया है; कुल भुगतान तय रहेगा और दैनिक QR बिक्री का 10% लचीले रूप से चुकाया जाएगा, बिना बाउंस शुल्क के।`
      : "मौजूदा नकदी प्रवाह के आधार पर कोई ऋण राशि सुझाई नहीं गई है।";
    return `${first} ${second}`;
  }

  if (language === "mr") {
    const first = stats.upcoming_bill
      ? `${formatRupees(stats.upcoming_bill.amount)} चे पुरवठादार बिल साधारण ${stats.upcoming_bill.days_until_due} दिवसांत अपेक्षित आहे.`
      : stats.cashflow_dip_pct === null
      ? "QR उत्पन्नातील घट मोजण्यासाठी पुरेशी माहिती उपलब्ध नाही."
      : `QR उत्पन्नाची दैनिक सरासरी मागील 30 दिवसांत ${formatRupees(stats.baseline_daily_avg)} आणि मागील 7 दिवसांत ${formatRupees(stats.current_daily_avg)} होती; घट ${stats.cashflow_dip_pct}% आहे.`;
    const second = stats.suggested_loan > 0
      ? `${formatRupees(stats.suggested_loan)} पर्यंतचे P2P कर्ज सुचवले आहे; एकूण परतफेड निश्चित असून दैनिक QR विक्रीच्या 10% प्रमाणे लवचिक परतफेड आणि बाउन्स शुल्क नाही.`
      : "सध्याच्या रोख प्रवाहाच्या आकड्यांवरून कर्जाची रक्कम सुचवलेली नाही.";
    return `${first} ${second}`;
  }

  return `${reason} ${loanText}`;
}

function fallbackAnswer(metrics: QAGroundedMetrics, question: string, language: Language): string {
  const lowerQuestion = question.toLowerCase();
  if (language === "hi") {
    if (/shield|slow.day|repayment|कर्ज|भुगतान/.test(lowerQuestion)) {
      const deduction = Math.min(metrics.qr_7d_daily_avg * 0.1, metrics.fixed_total);
      return `7-दिन के QR औसत ${formatRupees(metrics.qr_7d_daily_avg)} पर 10% Slow-Day Shield कटौती ${formatRupees(deduction)} है, जो ${formatRupees(metrics.fixed_total)} तय कुल से अधिक नहीं होगी। यह निश्चित कर्ज़ है, लाभ-साझाकरण नहीं, और धीमे दिन बाउंस शुल्क नहीं लगता।`;
    }
    if (/safe loan cap|conservative|cap|लोन|ऋण/.test(lowerQuestion)) {
      return `30-दिन का निव्वळ अधिशेष ${formatRupees(metrics.net_surplus)} है और 40% Safe Loan Cap ${formatRupees(metrics.safe_loan_cap)} है; तय कुल भुगतान ${formatRupees(metrics.fixed_total)} है। यह पूर्वानुमानित आय की गारंटी नहीं है।`;
    }
    return `30-दिन का दैनिक QR औसत ${formatRupees(metrics.qr_30d_daily_avg)}, consistency ${metrics.consistency_percent}% और unique payers ${metrics.unique_payers} हैं। Safe Loan Cap ${formatRupees(metrics.safe_loan_cap)} तथा तय कुल ${formatRupees(metrics.fixed_total)} है।`;
  }
  if (language === "mr") {
    if (/shield|slow.day|repayment|कर्ज|परतफेड/.test(lowerQuestion)) {
      const deduction = Math.min(metrics.qr_7d_daily_avg * 0.1, metrics.fixed_total);
      return `7-दिवसांच्या QR सरासरी ${formatRupees(metrics.qr_7d_daily_avg)} वर 10% Slow-Day Shield कपात ${formatRupees(deduction)} आहे, ती ${formatRupees(metrics.fixed_total)} निश्चित एकूण रकमेपेक्षा जास्त नाही. हा निश्चित कर्जाचा परतफेड आहे, नफ्यातील वाटा नाही, आणि मंद दिवशी बाउन्स शुल्क नाही.`;
    }
    if (/safe loan cap|conservative|cap|loan|कर्ज/.test(lowerQuestion)) {
      return `30-दिवसांचा निव्वळ अधिशेष ${formatRupees(metrics.net_surplus)} आहे आणि 40% Safe Loan Cap ${formatRupees(metrics.safe_loan_cap)} आहे; निश्चित एकूण परतफेड ${formatRupees(metrics.fixed_total)} आहे. ही परताव्याची हमी नाही.`;
    }
    return `30-दिवसांची दैनिक QR सरासरी ${formatRupees(metrics.qr_30d_daily_avg)}, consistency ${metrics.consistency_percent}% आणि unique payers ${metrics.unique_payers} आहेत. Safe Loan Cap ${formatRupees(metrics.safe_loan_cap)} आणि निश्चित एकूण ${formatRupees(metrics.fixed_total)} आहे.`;
  }
  const dropMatch = lowerQuestion.match(/(\d+(?:\.\d+)?)\s*%/);
  const daysMatch = lowerQuestion.match(/(\d+)\s*days?/);
  if (dropMatch && daysMatch && /\b(drop|fall|decreas|slow)\b/.test(lowerQuestion)) {
    const drop = Number(dropMatch[1]);
    const simulated = Math.max(0, metrics.qr_7d_daily_avg * (1 - drop / 100));
    const reducedSales = metrics.qr_7d_daily_avg * drop / 100 * Number(daysMatch[1]);
    return `A ${drop}% drop from the 7-day QR average of ${formatRupees(metrics.qr_7d_daily_avg)} gives ${formatRupees(simulated)} daily, or ${formatRupees(reducedSales)} less QR inflow over ${daysMatch[1]} days. The fixed total remains ${formatRupees(metrics.fixed_total)}; this is a scenario calculation, not a forecast.`;
  }
  if (/safe loan cap|conservative|cap/.test(lowerQuestion)) {
    return `The 30-day net surplus is ${formatRupees(metrics.net_surplus)}, producing a 40% Safe Loan Cap of ${formatRupees(metrics.safe_loan_cap)}; the request's fixed total is ${formatRupees(metrics.fixed_total)}. This cap is a screening limit from aggregated history, not a guarantee of affordability or repayment.`;
  }
  if (/shield|slow.day|repayment/.test(lowerQuestion)) {
    const deduction = Math.min(metrics.qr_7d_daily_avg * 0.1, metrics.fixed_total);
    return `At the 7-day QR average of ${formatRupees(metrics.qr_7d_daily_avg)}, a 10% Slow-Day Shield deduction is ${formatRupees(deduction)}, capped by the ${formatRupees(metrics.fixed_total)} fixed total. It is fixed debt repayment rather than profit-sharing, with zero bounce fees on slow days.`;
  }
  if (/fraud|circular|transaction check/.test(lowerQuestion)) {
    return `Aggregates show ${metrics.unique_payers} distinct hashed payers (${metrics.unique_payer_ratio_percent}% of QR inflow records) and ${metrics.consistency_percent}% inflow-day consistency. These figures do not confirm fraud or circular-transaction checks; they only describe aggregated payer patterns.`;
  }

  return `The 30-day QR daily average is ${formatRupees(metrics.qr_30d_daily_avg)}, consistency is ${metrics.consistency_percent}%, and there are ${metrics.unique_payers} unique payers. The Safe Loan Cap is ${formatRupees(metrics.safe_loan_cap)} and the fixed total is ${formatRupees(metrics.fixed_total)}.`;
}

function isConciseAnswer(answer: string): boolean {
  const sentences = answer.match(/[.!?](?:\s|$)/g)?.length ?? 0;
  return sentences >= 2 && sentences <= 3;
}

function getPrompt(mode: Mode, language: Language): string {
  switch (mode) {
    case "risk_card":
      return "Credit summary engine for RBI-compliant NBFC-P2P discovery. Use ONLY provided JSON stats. No guaranteed returns, no pooled funds, no filler. Return valid JSON only: {\"headline\":string,\"summary\":string,\"strengths\":string[],\"watchout\":string}.";
    case "nudge":
      return `Concise fintech assistant for small Indian merchants. Use ONLY provided JSON numbers. Write 2 short plain-language sentences explaining the cash-flow dip or upcoming supplier bill and the suggested P2P loan with flexible 10% daily QR repayment (fixed total, no bounce fees). Language: ${language} (en/hi/mr).`;
    case "qa":
      return `Answer a lender question using ONLY the provided aggregated JSON metrics. Write exactly 2 or 3 concise sentences, cite exact figures from the JSON, show arithmetic for scenarios, and never invent a forecast or claim fraud checks that the metrics cannot prove. State that returns are not guaranteed if asked about returns. Language: ${language} (en/hi/mr).`;
    case "tts":
      return `Convert the input summary into a warm, clear spoken script (max 45 words, no symbols/markdown/URLs, write ₹ amounts naturally for speech) in ${language}-IN (en-IN / hi-IN / mr-IN).`;
  }
}

function makeFallback(
  mode: Mode,
  stats: MerchantStats | null,
  body: RequestBody,
  language: Language,
  qaMetrics: QAGroundedMetrics | null,
): RiskCard | string {
  if (mode === "tts") return String(body.text).trim();
  if (mode === "qa" && qaMetrics) {
    return fallbackAnswer(qaMetrics, String(body.question), language);
  }
  if (!stats) throw new Error("Stats are required for this fallback.");
  if (mode === "risk_card") return fallbackRiskCard(stats);
  if (mode === "nudge") return fallbackNudge(stats, language);
  throw new Error("Q&A metrics are required for this fallback.");
}

async function generateWithGemini(
  apiKey: string,
  model: string,
  mode: Mode,
  userMessage: string,
  language: Language,
): Promise<string> {
  const prompt = `${getPrompt(mode, language)}\n\n${userMessage}`;
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 256 },
      }),
    },
  );
  if (!response.ok) {
    throw new Error(`Gemini returned HTTP ${response.status}.`);
  }
  const data = await response.json();
  const content = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof content !== "string" || content.trim().length === 0) {
    throw new Error("Gemini returned an empty response.");
  }
  return content.trim();
}

async function resolveMerchantId(
  supabase: ReturnType<typeof createClient>,
  body: RequestBody,
): Promise<string | Response> {
  const merchantId =
    typeof body.merchant_id === "string" ? body.merchant_id : undefined;
  const loanId = typeof body.loan_id === "string" ? body.loan_id : undefined;

  if (merchantId && !MERCHANT_ID_PATTERN.test(merchantId)) {
    return jsonResponse({ error: "merchant_id must be a UUID." }, 400);
  }
  if (loanId && !MERCHANT_ID_PATTERN.test(loanId)) {
    return jsonResponse({ error: "loan_id must be a UUID." }, 400);
  }
  if (!merchantId && !loanId) {
    return jsonResponse(
      { error: "Provide merchant_id or a loan_id to identify the merchant." },
      400,
    );
  }

  if (!loanId) return merchantId!;

  const { data: loan, error } = await supabase
    .from("loan_requests")
    .select("borrower_id")
    .eq("id", loanId)
    .maybeSingle();
  if (error) throw new Error(`Could not load loan: ${error.message}`);
  if (!loan) return jsonResponse({ error: "Loan not found." }, 404);
  if (merchantId && merchantId !== loan.borrower_id) {
    return jsonResponse(
      { error: "merchant_id does not match the loan borrower." },
      400,
    );
  }
  return loan.borrower_id;
}

async function fetchLoanTerms(
  supabase: ReturnType<typeof createClient>,
  loanId: string,
): Promise<LoanTerms> {
  const { data, error } = await supabase
    .from("loan_requests")
    .select("requested_amount, fee_amount, total_repayable")
    .eq("id", loanId)
    .maybeSingle();
  if (error) throw new Error(`Could not load fixed loan terms: ${error.message}`);
  if (!data) throw new Error("Loan not found.");
  return {
    requested_amount: Number(data.requested_amount) || 0,
    fee_amount: Number(data.fee_amount) || 0,
    total_repayable: Number(data.total_repayable) || 0,
  };
}

function makeQAGroundedMetrics(
  stats: MerchantStats,
  loan: LoanTerms,
): QAGroundedMetrics {
  return {
    qr_30d_daily_avg: stats.baseline_daily_avg,
    qr_7d_daily_avg: stats.current_daily_avg,
    consistency_percent: roundMoney(stats.consistency_score * 100),
    unique_payers: stats.unique_payer_count,
    unique_payer_ratio_percent: roundMoney(stats.unique_payer_ratio * 100),
    safe_loan_cap: stats.safe_loan_cap,
    fixed_total: loan.total_repayable,
    principal: loan.requested_amount,
    agreed_fee: loan.fee_amount,
    net_surplus: stats.net_surplus,
  };
}

function requiredQAMetricValues(metrics: QAGroundedMetrics, question: string): string[] {
  const lowerQuestion = question.toLowerCase();
  if (/fraud|circular|transaction check/.test(lowerQuestion)) {
    return [String(metrics.unique_payers), `${metrics.consistency_percent}%`];
  }
  if (/safe loan cap|conservative|cap/.test(lowerQuestion)) {
    return [
      formatRupees(metrics.net_surplus),
      formatRupees(metrics.safe_loan_cap),
      formatRupees(metrics.fixed_total),
    ];
  }
  if (/shield|slow.day|repayment/.test(lowerQuestion)) {
    return [
      formatRupees(metrics.qr_7d_daily_avg),
      formatRupees(metrics.fixed_total),
    ];
  }
  if (/\d+(?:\.\d+)?\s*%/.test(lowerQuestion) && /drop|fall|decreas|slow/.test(lowerQuestion)) {
    return [
      formatRupees(metrics.qr_7d_daily_avg),
      formatRupees(metrics.fixed_total),
    ];
  }
  return [
    formatRupees(metrics.qr_30d_daily_avg),
    formatRupees(metrics.safe_loan_cap),
    formatRupees(metrics.fixed_total),
    String(metrics.unique_payers),
  ];
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  let body: RequestBody;
  try {
    const parsed: unknown = await request.json();
    if (!isRecord(parsed)) return jsonResponse({ error: "JSON body must be an object." }, 400);
    body = parsed as RequestBody;
  } catch {
    return jsonResponse({ error: "Request body must be valid JSON." }, 400);
  }

  const mode = body.mode;
  if (mode !== "risk_card" && mode !== "nudge" && mode !== "qa" && mode !== "tts") {
    return jsonResponse(
      { error: 'mode must be "risk_card", "nudge", "qa", or "tts".' },
      400,
    );
  }
  if (mode === "qa" && (typeof body.question !== "string" || !body.question.trim())) {
    return jsonResponse({ error: "question is required for qa mode." }, 400);
  }
  if (mode === "qa" && typeof body.loan_id !== "string") {
    return jsonResponse({ error: "loan_id is required for qa mode." }, 400);
  }
  if (mode === "tts" && (typeof body.text !== "string" || !body.text.trim())) {
    return jsonResponse({ error: "text is required for tts mode." }, 400);
  }

  const language = getLanguage(body.lang);
  let stats: MerchantStats | null = null;
  let qaMetrics: QAGroundedMetrics | null = null;
  let qaPayload: { metrics: QAGroundedMetrics; question: string } | null = null;
  let llmUsed = false;

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured.");
      return jsonResponse({ error: "Supabase service configuration is missing." }, 500);
    }
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    let merchantId: string | null = null;
    if (mode !== "tts") {
      const resolved = await resolveMerchantId(supabase, body);
      if (resolved instanceof Response) return resolved;
      merchantId = resolved;

      const { data: merchant, error: merchantError } = await supabase
        .from("users")
        .select("role")
        .eq("id", merchantId)
        .maybeSingle();
      if (merchantError) {
        throw new Error(`Could not verify merchant: ${merchantError.message}`);
      }
      if (!merchant || merchant.role !== "merchant") {
        return jsonResponse({ error: "Merchant not found." }, 404);
      }

      const { data: consent, error: consentError } = await supabase
        .from("dpdp_consents")
        .select("id")
        .eq("user_id", merchantId)
        .eq("scope", CONSENT_SCOPE)
        .is("revoked_at", null)
        .limit(1)
        .maybeSingle();
      if (consentError) {
        throw new Error(`Could not verify DPDP consent: ${consentError.message}`);
      }
      if (!consent) {
        const { data: previousConsent, error: historyError } = await supabase
          .from("dpdp_consents")
          .select("revoked_at")
          .eq("user_id", merchantId)
          .eq("scope", CONSENT_SCOPE)
          .not("revoked_at", "is", null)
          .limit(1)
          .maybeSingle();
        if (historyError) {
          throw new Error(`Could not verify consent history: ${historyError.message}`);
        }
        return jsonResponse(
          previousConsent
            ? { consent_revoked: true }
            : { consent_revoked: false, consent_required: true },
          403,
        );
      }

      stats = await calculateStats(supabase, merchantId);
      if (mode === "qa") {
        const terms = await fetchLoanTerms(supabase, String(body.loan_id));
        qaMetrics = makeQAGroundedMetrics(stats, terms);
        qaPayload = {
          metrics: qaMetrics,
          question: String(body.question).trim(),
        };
      }
    }

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    const model = Deno.env.get("GEMINI_MODEL") || "gemini-2.0-flash";
    let result: RiskCard | string;
    if (!apiKey) {
      result = makeFallback(mode, stats, body, language, qaMetrics);
    } else {
      let userMessage: string;
      if (mode === "risk_card") {
        userMessage = JSON.stringify(stats);
      } else if (mode === "nudge" && stats) {
        userMessage = JSON.stringify({
          cashflowDipPct: stats.cashflow_dip_pct,
          baselineDailyAvg: stats.baseline_daily_avg,
          currentDailyAvg: stats.current_daily_avg,
          upcomingBill: stats.upcoming_bill,
          currentBalance: stats.current_balance,
          suggestedLoan: stats.suggested_loan,
        });
      } else if (mode === "qa" && qaPayload) {
        userMessage = JSON.stringify(qaPayload);
      } else {
        userMessage = String(body.text).trim();
      }

      try {
        const generated = await generateWithGemini(
          apiKey,
          model,
          mode,
          userMessage,
          language,
        );
        if (mode === "risk_card") {
          const parsed: unknown = JSON.parse(generated);
          if (!isRiskCard(parsed)) {
            throw new Error("Gemini risk card did not match the required JSON shape.");
          }
          result = parsed;
        } else {
          if (mode === "qa") {
            const exactValues = qaMetrics
              ? requiredQAMetricValues(qaMetrics, String(body.question))
              : [];
            if (
              !isConciseAnswer(generated) ||
              !exactValues.every((value) => generated.includes(value))
            ) {
              throw new Error("Gemini Q&A response was not concise and grounded in exact metrics.");
            }
          }
          result = generated;
        }
        llmUsed = mode === "qa";
      } catch (error) {
        console.error("Gemini generation failed; using deterministic fallback.", error);
        result = makeFallback(mode, stats, body, language, qaMetrics);
      }
    }

    return jsonResponse({
      mode,
      merchant_id: merchantId,
      stats,
      result,
      ...(mode === "qa" ? { grounded_payload: qaPayload, llm_used: llmUsed } : {}),
    });
  } catch (error) {
    console.error("Paytm Setu AI function failed.", error);
    return jsonResponse({ error: "Could not process the request." }, 500);
  }
});
