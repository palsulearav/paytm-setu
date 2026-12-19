import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  BellRing,
  Check,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Handshake,
  Headphones,
  Info,
  Landmark,
  LockKeyhole,
  MessageCircle,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Store,
  TrendingDown,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import LoginScreen from "./components/LoginScreen";
import { calculateMerchantMetrics, formatPercent, formatRupees, hasMomentOfNeed } from "./lib/metrics";
import {
  CONSENT_SCOPE,
  DEMO_LENDER_ID,
  DEMO_MERCHANT,
  DEMO_MERCHANT_ID,
  SUPPLIER_HASH,
  makeMockConsents,
  makeMockEntries,
  makeMockLoans,
  makeSeededPayerHashes,
  makeStableUuid,
  MOCK_USERS,
} from "./lib/demo";
import {
  clearSession,
  persistSession,
  readPledgedLoanIds,
  readSession,
  savePledgedLoanIds,
  type AuthSession,
} from "./lib/auth";
import { hasSupabaseConfig, supabase } from "./lib/supabase";
import {
  getActivePlaybackId,
  isSpeaking,
  speak,
  stop,
  subscribeToVoice,
  supportsSpeechSynthesis,
} from "./lib/voice";
import type {
  CashflowEntry,
  ConsentRecord,
  DemoUser,
  Language,
  LoanRequest,
  LoanStatus,
  MerchantMetrics,
  RiskCardData,
} from "./lib/types";
import {
  PAN_REGEX,
  hashPan,
  maskPan,
  penaltyForCount,
  readDefaultCountMap,
  readPanKycMap,
  saveDefaultCountMap,
  savePanKyc,
  savePanKycMap,
  type PanKyc,
} from "./lib/security";
import { isOtpVerified } from "./lib/otp";
import OtpModal from "./components/OtpModal";

type DataSource = "live" | "demo";
type BusyAction = "refresh" | "simulate" | "request" | "consent" | string | null;
type PortalPage = "overview" | "loans" | "consent" | "discover" | "pledged";

interface NudgeState {
  text: string;
  suggestedLoan: number;
}

interface ToastState {
  message: string;
  kind: "success" | "error" | "info";
}

interface RepaymentProgress {
  amountPaid: number;
  status: "pending" | "paid" | "partial" | "overdue";
}

interface QAGrounding {
  json: string;
  sentToLlm: boolean;
  metrics: QAMetricsSnapshot | null;
}

interface QAMetricsSnapshot {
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

const LANGUAGE_STORAGE_KEY = "paytm-setu-language";

const LANGUAGES: { id: Language; label: string }[] = [
  { id: "en", label: "English" },
  { id: "hi", label: "हिन्दी" },
  { id: "mr", label: "मराठी" },
];

const STATUS_FLOW: Partial<Record<LoanStatus, LoanStatus>> = {
  matched: "disbursed",
  disbursed: "repaying",
};

const QUESTION_STARTERS = [
  "What if sales drop 30% for 5 days?",
  "Is the Safe Loan Cap conservative enough?",
  "How does Slow-Day Shield protect repayment?",
  "Summarize the fraud & circular-transaction checks.",
];

const MOCK_INITIAL_ENTRIES = makeMockEntries();
const MOCK_INITIAL_METRICS = calculateMerchantMetrics(MOCK_INITIAL_ENTRIES);

function parseLanguage(value: string | null): Language | null {
  return value === "en" || value === "hi" || value === "mr" ? value : null;
}

function readLanguagePreference(): Language {
  if (typeof window === "undefined") return "en";
  try {
    return parseLanguage(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)) ?? "en";
  } catch {
    return "en";
  }
}

function localNudge(metrics: MerchantMetrics, language: Language): string {
  const salesTrend = metrics.cashflowDipPct !== null && metrics.cashflowDipPct < 0
    ? `increased ${Math.abs(metrics.cashflowDipPct).toFixed(1)}%`
    : `declined ${Math.abs(metrics.cashflowDipPct ?? 0).toFixed(1)}%`;
  if (language === "hi") {
    const reason = metrics.upcomingBill
      ? `${formatRupees(metrics.upcomingBill.amount)} का सप्लायर बिल लगभग ${metrics.upcomingBill.days_until_due} दिनों में आने की उम्मीद है।`
      : `पिछले 7 दिनों की QR आय ${salesTrend} है।`;
    return `${reason} ${formatRupees(metrics.suggestedLoan)} तक का P2P ऋण सुझाया गया है; कुल भुगतान तय रहेगा और दैनिक QR बिक्री का 10% लचीले रूप से चुकाया जाएगा, बिना बाउंस शुल्क के।`;
  }
  if (language === "mr") {
    const reason = metrics.upcomingBill
      ? `${formatRupees(metrics.upcomingBill.amount)} चे पुरवठादार बिल साधारण ${metrics.upcomingBill.days_until_due} दिवसांत अपेक्षित आहे.`
      : `मागील 7 दिवसांतील QR उत्पन्न ${salesTrend} आहे.`;
    return `${reason} ${formatRupees(metrics.suggestedLoan)} पर्यंतचे P2P कर्ज सुचवले आहे; एकूण परतफेड निश्चित असून दैनिक QR विक्रीच्या 10% प्रमाणे लवचिक परतफेड आहे, बाउन्स शुल्क नाही.`;
  }
  const reason = metrics.upcomingBill
    ? `A supplier bill of about ${formatRupees(metrics.upcomingBill.amount)} is expected in ${metrics.upcomingBill.days_until_due} days.`
    : `QR inflows ${salesTrend} against the 30-day daily average.`;
  return `${reason} A P2P loan of up to ${formatRupees(metrics.suggestedLoan)} is suggested, with a fixed total and flexible repayment of 10% of daily QR sales, with zero bounce fees.`;
}

function localizedNudgeScript(metrics: MerchantMetrics, language: Language): string {
  const movement = metrics.cashflowDipPct === null
    ? null
    : Math.abs(metrics.cashflowDipPct).toFixed(1);
  const trend = metrics.cashflowDipPct === null
    ? ""
    : language === "hi"
      ? ` पिछले 30 दिनों के आधार पर यह ${movement}% ${metrics.cashflowDipPct >= 0 ? "कम" : "ज़्यादा"} है।`
      : language === "mr"
        ? ` मागील 30 दिवसांच्या तुलनेत हे ${movement}% ${metrics.cashflowDipPct >= 0 ? "कमी" : "जास्त"} आहे.`
        : ` That is ${movement}% ${metrics.cashflowDipPct >= 0 ? "below" : "above"} the 30-day average.`;
  const bill = metrics.upcomingBill;
  if (language === "hi") {
    const billText = bill
      ? ` लगभग ${bill.days_until_due} दिनों में ${formatRupees(bill.amount)} का सप्लायर बिल भी अपेक्षित है।`
      : "";
    return `पिछले 7 दिनों का दैनिक QR औसत ${formatRupees(metrics.currentDailyAvg)} है.${trend}${billText} ${formatRupees(metrics.suggestedLoan)} तक का शॉर्टफॉल ऋण सुझाया गया है; मूलधन और सहमत शुल्क पहले से तय होंगे, और Slow-Day Shield दैनिक QR का 10% लेता है तथा धीमे दिनों पर कोई बाउंस शुल्क नहीं है।`;
  }
  if (language === "mr") {
    const billText = bill
      ? ` सुमारे ${bill.days_until_due} दिवसांत ${formatRupees(bill.amount)} चे पुरवठादार बिल अपेक्षित आहे.`
      : "";
    return `मागील 7 दिवसांची दैनिक QR सरासरी ${formatRupees(metrics.currentDailyAvg)} आहे.${trend}${billText} ${formatRupees(metrics.suggestedLoan)} पर्यंतचे तुटीचे कर्ज सुचवले आहे; मुद्दल आणि मान्य शुल्क आधीच निश्चित असते, आणि Slow-Day Shield दैनिक QR च्या 10% प्रमाणे कपात करते व मंद दिवशी बाउन्स शुल्क घेत नाही.`;
  }
  const billText = bill
    ? ` A supplier bill of ${formatRupees(bill.amount)} is expected in about ${bill.days_until_due} days.`
    : "";
  return `The recent 7-day daily QR average is ${formatRupees(metrics.currentDailyAvg)}.${trend}${billText} A shortfall loan of up to ${formatRupees(metrics.suggestedLoan)} is suggested; principal and agreed fee are fixed upfront, and Slow-Day Shield deducts 10% of Daily QR with no bounce fees on slow days.`;
}

function localizedShieldScript(
  principal: number,
  fee: number,
  fixedTotal: number,
  dailySales: number,
  language: Language,
): string {
  const deduction = Math.min(dailySales * 0.1, fixedTotal);
  const remaining = fixedTotal - deduction;
  if (language === "hi") {
    return `आज की दैनिक QR बिक्री ${formatRupees(dailySales)} पर Slow-Day Shield ${formatRupees(deduction)} काटता है और ${formatRupees(remaining)} बाकी छोड़ता है। ${formatRupees(principal)} मूलधन और ${formatRupees(fee)} सहमत शुल्क का कुल ${formatRupees(fixedTotal)} तय है; कटौती 10% QR या बाकी राशि, जो कम हो, उतनी ही है।`;
  }
  if (language === "mr") {
    return `आजच्या दैनिक QR विक्री ${formatRupees(dailySales)} वर Slow-Day Shield ${formatRupees(deduction)} कपात करते आणि ${formatRupees(remaining)} बाकी ठेवते. ${formatRupees(principal)} मुद्दल आणि ${formatRupees(fee)} मान्य शुल्क मिळून एकूण ${formatRupees(fixedTotal)} निश्चित आहे; कपात 10% QR किंवा उर्वरित रक्कम, यापैकी कमी इतकीच असते.`;
  }
  return `On today's ${formatRupees(dailySales)} in Daily QR sales, Slow-Day Shield deducts ${formatRupees(deduction)} and leaves ${formatRupees(remaining)}. Principal ${formatRupees(principal)} plus agreed fee ${formatRupees(fee)} equals a fixed ${formatRupees(fixedTotal)}; the deduction is capped at the lower of 10% of QR sales or the remaining balance.`;
}

function localizedRiskScript(loan: LoanRequest, language: Language): string {
  if (language === "hi") {
    return `इस अनुरोध में ${formatRupees(loan.requested_amount)} मूलधन और ${formatRupees(loan.fee_amount)} सहमत शुल्क है, इसलिए कुल भुगतान ${formatRupees(loan.total_repayable)} तय है। जोखिम स्तर ${loan.risk_tier}, स्कोर ${Number(loan.risk_score).toFixed(0)} है; यह जानकारी ऋण स्वीकृति या निश्चित रिटर्न की गारंटी नहीं है।`;
  }
  if (language === "mr") {
    return `या विनंतीत ${formatRupees(loan.requested_amount)} मुद्दल आणि ${formatRupees(loan.fee_amount)} मान्य शुल्क आहे, त्यामुळे एकूण परतफेड ${formatRupees(loan.total_repayable)} निश्चित आहे. जोखीम स्तर ${loan.risk_tier}, गुण ${Number(loan.risk_score).toFixed(0)} आहेत; ही माहिती कर्ज मंजुरी किंवा निश्चित परताव्याची हमी नाही.`;
  }
  return `This request has ${formatRupees(loan.requested_amount)} principal and ${formatRupees(loan.fee_amount)} agreed fee, for a fixed total of ${formatRupees(loan.total_repayable)}. Its risk tier is ${loan.risk_tier} with score ${Number(loan.risk_score).toFixed(0)}; this is not a loan approval or guaranteed return.`;
}

function localizedQAScript(
  question: string,
  metrics: QAMetricsSnapshot,
  language: Language,
): string {
  const lower = question.toLowerCase();
  const drop = lower.match(/(\d+(?:\.\d+)?)\s*%/);
  const days = lower.match(/(\d+)\s*days?/);
  if (drop && days && /drop|fall|slow|decreas/.test(lower)) {
    const percent = Number(drop[1]);
    const countDays = Number(days[1]);
    const nextDaily = Math.max(0, metrics.qr_7d_daily_avg * (1 - percent / 100));
    const reducedSales = metrics.qr_7d_daily_avg * percent / 100 * countDays;
    if (language === "hi") {
      return `${formatRupees(metrics.qr_7d_daily_avg)} के 7-दिन QR औसत पर ${percent}% गिरावट से दैनिक QR ${formatRupees(nextDaily)} होगा और ${countDays} दिनों में ${formatRupees(reducedSales)} कम QR आय होगी। तय कुल भुगतान ${formatRupees(metrics.fixed_total)} है; यह गणितीय परिदृश्य है, पूर्वानुमान नहीं।`;
    }
    if (language === "mr") {
      return `${formatRupees(metrics.qr_7d_daily_avg)} च्या 7-दिवसांच्या QR सरासरीवर ${percent}% घट झाल्यास दैनिक QR ${formatRupees(nextDaily)} होईल आणि ${countDays} दिवसांत ${formatRupees(reducedSales)} कमी QR उत्पन्न होईल. एकूण परतफेड ${formatRupees(metrics.fixed_total)} निश्चित आहे; ही गणिती परिस्थिती आहे, अंदाज नाही.`;
    }
    return `A ${percent}% drop from the 7-day QR average of ${formatRupees(metrics.qr_7d_daily_avg)} gives ${formatRupees(nextDaily)} daily, or ${formatRupees(reducedSales)} less QR inflow over ${countDays} days. The fixed total remains ${formatRupees(metrics.fixed_total)}; this is a scenario calculation, not a forecast.`;
  }
  if (/safe loan cap|conservative|cap/.test(lower)) {
    if (language === "hi") {
      return `30-दिन का शुद्ध अधिशेष ${formatRupees(metrics.net_surplus)} है और उसका 40% Safe Loan Cap ${formatRupees(metrics.safe_loan_cap)} है; ऋण का तय कुल ${formatRupees(metrics.fixed_total)} है। यह ऐतिहासिक समेकित आँकड़ों पर आधारित सीमा है, भुगतान की गारंटी नहीं।`;
    }
    if (language === "mr") {
      return `30-दिवसांचा निव्वळ अधिशेष ${formatRupees(metrics.net_surplus)} आहे आणि त्यातील 40% Safe Loan Cap ${formatRupees(metrics.safe_loan_cap)} आहे; कर्जाची निश्चित एकूण रक्कम ${formatRupees(metrics.fixed_total)} आहे. ही ऐतिहासिक एकत्रित आकडेवारीवर आधारित मर्यादा आहे, परतफेडीची हमी नाही.`;
    }
    return `The 30-day net surplus is ${formatRupees(metrics.net_surplus)}, producing a 40% Safe Loan Cap of ${formatRupees(metrics.safe_loan_cap)}; the request's fixed total is ${formatRupees(metrics.fixed_total)}. This cap is a screening limit from aggregated history, not a guarantee of affordability or repayment.`;
  }
  if (/shield|slow.day|repayment/.test(lower)) {
    const deduction = Math.min(metrics.qr_7d_daily_avg * 0.1, metrics.fixed_total);
    if (language === "hi") {
      return `${formatRupees(metrics.qr_7d_daily_avg)} के 7-दिन QR औसत पर 10% Slow-Day Shield कटौती ${formatRupees(deduction)} है, जो ${formatRupees(metrics.fixed_total)} के बकाया कुल से अधिक नहीं होगी। यह लाभ-साझाकरण नहीं, तय कर्ज़ है और धीमे दिनों पर बाउंस शुल्क नहीं लगता।`;
    }
    if (language === "mr") {
      return `${formatRupees(metrics.qr_7d_daily_avg)} च्या 7-दिवसांच्या QR सरासरीवर 10% Slow-Day Shield कपात ${formatRupees(deduction)} आहे आणि ती ${formatRupees(metrics.fixed_total)} या निश्चित एकूण रकमेपेक्षा जास्त नसते. हा नफ्यातील वाटा नसून निश्चित कर्ज आहे; मंद दिवशी बाउन्स शुल्क लागत नाही.`;
    }
    return `At the 7-day QR average of ${formatRupees(metrics.qr_7d_daily_avg)}, a 10% Slow-Day Shield deduction is ${formatRupees(deduction)}, capped by the ${formatRupees(metrics.fixed_total)} fixed total. It is fixed debt repayment rather than profit-sharing, with zero bounce fees on slow days.`;
  }
  if (/fraud|circular|transaction check/.test(lower)) {
    if (language === "hi") {
      return `समेकित आँकड़ों में ${metrics.unique_payers} अलग hashed payers और ${metrics.consistency_percent}% inflow-day consistency है। ये आँकड़े fraud या circular transactions की पुष्टि नहीं करते; इनके लिए अलग जाँच आवश्यक है।`;
    }
    if (language === "mr") {
      return `एकत्रित आकडेवारीत ${metrics.unique_payers} वेगळे hashed payers आणि ${metrics.consistency_percent}% inflow-day consistency आहे. हे आकडे fraud किंवा circular transactions सिद्ध करत नाहीत; त्यासाठी स्वतंत्र तपासणी आवश्यक आहे.`;
    }
    return `Aggregates show ${metrics.unique_payers} distinct hashed payers (${metrics.unique_payer_ratio_percent}% of QR inflow records) and ${metrics.consistency_percent}% inflow-day consistency. These figures do not confirm fraud or circular-transaction checks; they only describe aggregated payer patterns.`;
  }
  if (language === "hi") {
    return `30-दिन का दैनिक QR औसत ${formatRupees(metrics.qr_30d_daily_avg)}, consistency ${metrics.consistency_percent}% और unique payers ${metrics.unique_payers} हैं। Safe Loan Cap ${formatRupees(metrics.safe_loan_cap)} है और तय कुल भुगतान ${formatRupees(metrics.fixed_total)} है।`;
  }
  if (language === "mr") {
    return `30-दिवसांची दैनिक QR सरासरी ${formatRupees(metrics.qr_30d_daily_avg)}, consistency ${metrics.consistency_percent}% आणि unique payers ${metrics.unique_payers} आहेत. Safe Loan Cap ${formatRupees(metrics.safe_loan_cap)} आहे आणि निश्चित एकूण परतफेड ${formatRupees(metrics.fixed_total)} आहे.`;
  }
  return `The 30-day QR daily average is ${formatRupees(metrics.qr_30d_daily_avg)}, consistency is ${metrics.consistency_percent}%, and there are ${metrics.unique_payers} unique payers. The Safe Loan Cap is ${formatRupees(metrics.safe_loan_cap)} and the fixed total is ${formatRupees(metrics.fixed_total)}.`;
}

function localizedLoanOnlyScript(loan: LoanRequest, language: Language): string {
  if (language === "hi") {
    return `इस अनुरोध में ${formatRupees(loan.requested_amount)} मूलधन और ${formatRupees(loan.fee_amount)} सहमत शुल्क है, कुल ${formatRupees(loan.total_repayable)}। स्थानीय समेकित QR और payer आँकड़े उपलब्ध नहीं हैं, इसलिए बिक्री या धोखाधड़ी का निष्कर्ष नहीं निकाला जा सकता।`;
  }
  if (language === "mr") {
    return `या विनंतीत ${formatRupees(loan.requested_amount)} मुद्दल आणि ${formatRupees(loan.fee_amount)} मान्य शुल्क आहे; एकूण ${formatRupees(loan.total_repayable)} आहे. स्थानिक एकत्रित QR आणि payer आकडे उपलब्ध नाहीत, त्यामुळे विक्री किंवा फसवणुकीचा निष्कर्ष काढता येत नाही.`;
  }
  return `The request lists ${formatRupees(loan.requested_amount)} principal plus ${formatRupees(loan.fee_amount)} agreed fee, for a ${formatRupees(loan.total_repayable)} fixed total. Local aggregate QR and payer metrics are unavailable, so no sales or fraud conclusion can be grounded.`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRiskCard(value: unknown): RiskCardData | null {
  if (
    !isRecord(value) ||
    typeof value.headline !== "string" ||
    typeof value.summary !== "string" ||
    !Array.isArray(value.strengths) ||
    !value.strengths.every((item) => typeof item === "string") ||
    typeof value.watchout !== "string"
  ) {
    return null;
  }
  return {
    headline: value.headline,
    summary: value.summary,
    strengths: value.strengths,
    watchout: value.watchout,
  };
}

function makeLocalQAMetrics(metrics: MerchantMetrics, loan: LoanRequest) {
  return {
    qr_30d_daily_avg: metrics.baselineDailyAvg,
    qr_7d_daily_avg: metrics.currentDailyAvg,
    consistency_percent: Math.round(metrics.consistencyScore * 10000) / 100,
    unique_payers: metrics.uniquePayerCount,
    unique_payer_ratio_percent: Math.round(metrics.uniquePayerRatio * 10000) / 100,
    safe_loan_cap: metrics.safeLoanCap,
    fixed_total: Number(loan.total_repayable),
    principal: Number(loan.requested_amount),
    agreed_fee: Number(loan.fee_amount),
    net_surplus: metrics.netSurplus,
  };
}

function parseQAMetrics(value: unknown): QAMetricsSnapshot | null {
  if (!isRecord(value)) return null;
  const readNumber = (key: keyof QAMetricsSnapshot): number | null => {
    const item = value[key];
    return typeof item === "number" && Number.isFinite(item) ? item : null;
  };
  const qr30DayAverage = readNumber("qr_30d_daily_avg");
  const qr7DayAverage = readNumber("qr_7d_daily_avg");
  const consistencyPercent = readNumber("consistency_percent");
  const uniquePayers = readNumber("unique_payers");
  const uniquePayerRatioPercent = readNumber("unique_payer_ratio_percent");
  const safeLoanCap = readNumber("safe_loan_cap");
  const fixedTotal = readNumber("fixed_total");
  const principal = readNumber("principal");
  const agreedFee = readNumber("agreed_fee");
  const netSurplus = readNumber("net_surplus");
  if (
    qr30DayAverage === null || qr7DayAverage === null || consistencyPercent === null ||
    uniquePayers === null || uniquePayerRatioPercent === null || safeLoanCap === null ||
    fixedTotal === null || principal === null || agreedFee === null || netSurplus === null
  ) {
    return null;
  }
  return {
    qr_30d_daily_avg: qr30DayAverage,
    qr_7d_daily_avg: qr7DayAverage,
    consistency_percent: consistencyPercent,
    unique_payers: uniquePayers,
    unique_payer_ratio_percent: uniquePayerRatioPercent,
    safe_loan_cap: safeLoanCap,
    fixed_total: fixedTotal,
    principal,
    agreed_fee: agreedFee,
    net_surplus: netSurplus,
  };
}

function isConciseAnswer(answer: string): boolean {
  const sentences = answer.match(/[.!?](?:\s|$)/g)?.length ?? 0;
  return sentences >= 2 && sentences <= 3;
}

function redactQuestion(question: string, names: string[]): string {
  let redacted = question;
  for (const name of names) {
    if (name.trim()) {
      redacted = redacted.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[borrower]");
    }
  }
  return redacted
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted identifier]")
    .replace(/\b[A-Z0-9._-]{2,}@[A-Z0-9.-]{2,}\b/gi, "[redacted identifier]")
    .replace(/(^|[^\w])\+?\d[\d\s().-]{7,}\d(?=$|[^\w])/g, "$1[redacted number]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, "[redacted identifier]");
}

function parseLoan(value: unknown): LoanRequest | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.borrower_id !== "string") {
    return null;
  }
  const status =
    value.status === "matched" ||
    value.status === "disbursed" ||
    value.status === "repaying" ||
    value.status === "repaid" ||
    value.status === "overdue"
      ? value.status
      : "open";
  const riskTier =
    value.risk_tier === "A" || value.risk_tier === "B" ? value.risk_tier : "C";
  return {
    id: value.id,
    borrower_id: value.borrower_id,
    requested_amount: Number(value.requested_amount) || 0,
    fee_amount: Number(value.fee_amount) || 0,
    total_repayable: Number(value.total_repayable) || 0,
    repayment_mode: value.repayment_mode === "sales_linked" ? "sales_linked" : "fixed_emi",
    tenure_days: value.tenure_days === null ? null : Number(value.tenure_days) || null,
    risk_score: Number(value.risk_score) || 0,
    risk_tier: riskTier,
    ai_risk_card: parseRiskCard(value.ai_risk_card),
    status,
    created_at: typeof value.created_at === "string" ? value.created_at : new Date().toISOString(),
  };
}

function parseConsent(value: unknown): ConsentRecord | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.user_id !== "string" ||
    typeof value.scope !== "string"
  ) {
    return null;
  }
  return {
    id: value.id,
    user_id: value.user_id,
    scope: value.scope,
    granted_at: typeof value.granted_at === "string" ? value.granted_at : new Date().toISOString(),
    revoked_at: typeof value.revoked_at === "string" ? value.revoked_at : null,
  };
}

function mockRiskCard(loan: LoanRequest): RiskCardData {
  return loan.ai_risk_card ?? {
    headline: "Merchant cash-flow profile",
    summary: "A consented snapshot is available for this individual borrower request.",
    strengths: ["Individual borrower request", "Fixed total repayment disclosed"],
    watchout: "Review affordability and complete partner KYC before any lending decision.",
  };
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatAuditTimestamp(value: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

function saveRepaymentProgress(progress: Record<string, RepaymentProgress>): void {
  try {
    localStorage.setItem("paytm-setu.repayment-progress", JSON.stringify(progress));
  } catch {
    // Keep repayment progress in React state if storage is unavailable.
  }
}

async function fetchCashflowRows(
  client: SupabaseClient,
  merchantId: string,
): Promise<CashflowEntry[]> {
  const since = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString();
  const rows: CashflowEntry[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await client
      .from("cashflow_entries")
      .select("id, user_id, amount, entry_type, counterparty_hash, category, occurred_at")
      .eq("user_id", merchantId)
      .gte("occurred_at", since)
      .order("occurred_at", { ascending: true })
      .range(offset, offset + 999);
    if (error) throw error;
    const page = (data ?? []) as CashflowEntry[];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

function App() {
  const [session, setSession] = useState<AuthSession | null>(() => readSession());
  const [portalPage, setPortalPage] = useState<PortalPage>(() =>
    readSession()?.role === "lender" ? "discover" : "overview",
  );
  const [language, setLanguage] = useState<Language>(() => readLanguagePreference());
  const languageRef = useRef(language);
  languageRef.current = language;
  const [source, setSource] = useState<DataSource>("demo");
  const [merchant, setMerchant] = useState<DemoUser>(DEMO_MERCHANT);
  const [users, setUsers] = useState<DemoUser[]>(MOCK_USERS);
  const [entries, setEntries] = useState<CashflowEntry[]>(MOCK_INITIAL_ENTRIES);
  const [loans, setLoans] = useState<LoanRequest[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem("paytm-setu.demo-loans") ?? "null");
      return Array.isArray(parsed) ? parsed as LoanRequest[] : makeMockLoans();
    } catch {
      return makeMockLoans();
    }
  });
  const [consents, setConsents] = useState<ConsentRecord[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem("paytm-setu.demo-consents") ?? "null");
      return Array.isArray(parsed) ? parsed as ConsentRecord[] : makeMockConsents();
    } catch {
      return makeMockConsents();
    }
  });
  const [metrics, setMetrics] = useState<MerchantMetrics | null>(MOCK_INITIAL_METRICS);
  const [nudge, setNudge] = useState<NudgeState | null>(() =>
    hasMomentOfNeed(MOCK_INITIAL_METRICS)
      ? {
          text: localNudge(MOCK_INITIAL_METRICS, "en"),
          suggestedLoan: MOCK_INITIAL_METRICS.suggestedLoan,
        }
      : null,
  );
  const [questions, setQuestions] = useState<Record<string, string>>({});
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [qaAskedQuestions, setQaAskedQuestions] = useState<Record<string, string>>({});
  const [qaGrounding, setQaGrounding] = useState<Record<string, QAGrounding>>({});
  const [voiceUnavailable, setVoiceUnavailable] = useState(false);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [pledgedLoanIds, setPledgedLoanIds] = useState<string[]>([]);
  const loadedSessionId = useRef<string | null>(null);
  const [defaultCounts, setDefaultCounts] = useState<Record<string, number>>(() => readDefaultCountMap());
  const [panKycs, setPanKycs] = useState<Record<string, PanKyc>>(() => readPanKycMap());
  const [repaymentProgress, setRepaymentProgress] = useState<Record<string, RepaymentProgress>>(() => {
    try {
      return JSON.parse(localStorage.getItem("paytm-setu.repayment-progress") ?? "{}") as Record<string, RepaymentProgress>;
    } catch {
      return {};
    }
  });
  const [requestOtpOpen, setRequestOtpOpen] = useState(false);

  const activeConsent = useMemo(
    () =>
      consents.find(
        (record) =>
          record.user_id === merchant.id &&
          record.scope === CONSENT_SCOPE &&
          record.revoked_at === null,
      ) ?? null,
    [consents, merchant.id],
  );
  const consentHistory = useMemo(
    () =>
      consents
        .filter((record) => record.user_id === merchant.id && record.scope === CONSENT_SCOPE)
        .sort((left, right) => Date.parse(right.granted_at) - Date.parse(left.granted_at)),
    [consents, merchant.id],
  );
  const borrowerById = useMemo(
    () => new Map(users.map((user) => [user.id, user])),
    [users],
  );
  const isBusy = busy !== null;

  useEffect(() => {
    if (!session) {
      loadedSessionId.current = null;
      return;
    }
    if (loadedSessionId.current === session.id) return;
    loadedSessionId.current = session.id;
    void refreshDashboard();
  }, [session?.id]);

  useEffect(() => {
    try {
      localStorage.setItem("paytm-setu.demo-loans", JSON.stringify(loans));
    } catch {
      // Keep loans in React state if browser storage is unavailable.
    }
  }, [loans]);

  useEffect(() => {
    try {
      localStorage.setItem("paytm-setu.demo-consents", JSON.stringify(consents));
    } catch {
      // Keep consent records in React state if browser storage is unavailable.
    }
  }, [consents]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== LANGUAGE_STORAGE_KEY) return;
      const nextLanguage = parseLanguage(event.newValue);
      if (nextLanguage && nextLanguage !== language) {
        handleLanguageChange(nextLanguage, false);
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [language, metrics, nudge, portalPage, loans, qaGrounding, qaAskedQuestions, questions, answers]);

  async function refreshDashboard(showToast = false): Promise<void> {
    if (!session) return;
    if (session.localOnly || !supabase || !hasSupabaseConfig) {
      setSource("demo");
      if (showToast) setToast({ message: "Demo data refreshed.", kind: "success" });
      return;
    }

    setBusy("refresh");
    try {
      const merchantQuery = supabase
        .from("users")
        .select("id, role, name, upi_handle, trust_tier")
        .eq("role", "merchant");
      const { data: merchantRow, error: merchantError } = session.role === "merchant"
        ? await merchantQuery.eq("id", session.id).maybeSingle()
        : await merchantQuery.eq("name", "Sharma Chai & Kirana").maybeSingle();
      if (merchantError) throw merchantError;
      if (!merchantRow) throw new Error("Demo merchant not found. Run the Supabase demo seed SQL.");

      const liveMerchant: DemoUser = {
        id: String(merchantRow.id),
        role: "merchant",
        name: String(merchantRow.name),
        upi_handle: String(merchantRow.upi_handle),
        trust_tier: Number(merchantRow.trust_tier) || 1,
      };
      try {
        const { data: securityRow } = await supabase
          .from("users")
          .select("default_count, pan_masked, pan_hash")
          .eq("id", liveMerchant.id)
          .maybeSingle();
        if (securityRow) {
          const row = securityRow as Record<string, unknown>;
          if (typeof row.default_count === "number") {
            setDefaultCounts((current) => {
              const next = { ...current, [liveMerchant.id]: row.default_count as number };
              saveDefaultCountMap(next);
              return next;
            });
          }
          if (typeof row.pan_masked === "string" && typeof row.pan_hash === "string") {
            const kyc = {
              maskedPan: row.pan_masked,
              panHash: row.pan_hash,
              verifiedAt: new Date().toISOString(),
            };
            setPanKycs((current) => {
              const next = { ...current, [liveMerchant.id]: kyc };
              savePanKycMap(next);
              return next;
            });
          }
        }
      } catch {
        // Optional security columns are not required for demo or existing Supabase schemas.
      }
      const [consentResult, loanResult] = await Promise.all([
        supabase
          .from("dpdp_consents")
          .select("id, user_id, scope, granted_at, revoked_at")
          .eq("user_id", liveMerchant.id)
          .eq("scope", CONSENT_SCOPE)
          .order("granted_at", { ascending: false }),
        supabase
          .from("loan_requests")
          .select("id, borrower_id, requested_amount, fee_amount, total_repayable, repayment_mode, tenure_days, risk_score, risk_tier, ai_risk_card, status, created_at")
          .order("created_at", { ascending: false })
          .limit(50),
      ]);
      if (consentResult.error) throw consentResult.error;
      if (loanResult.error) throw loanResult.error;

      const liveConsents = (consentResult.data ?? [])
        .map(parseConsent)
        .filter((record): record is ConsentRecord => record !== null);
      const liveLoans = (loanResult.data ?? [])
        .map(parseLoan)
        .filter((loan): loan is LoanRequest => loan !== null);
      const borrowerIds = Array.from(
        new Set(liveLoans.map((loan) => loan.borrower_id)),
      );
      let liveUsers: DemoUser[] = [liveMerchant];
      if (borrowerIds.length > 0) {
        const { data: userRows, error: usersError } = await supabase
          .from("users")
          .select("id, role, name, upi_handle, trust_tier")
          .in("id", borrowerIds);
        if (usersError) throw usersError;
        liveUsers = (userRows ?? []).map((row) => ({
          id: String(row.id),
          role: row.role === "lender" ? "lender" as const : "merchant" as const,
          name: String(row.name),
          upi_handle: String(row.upi_handle),
          trust_tier: Number(row.trust_tier) || 1,
        }));
      }

      setMerchant(liveMerchant);
      setUsers(liveUsers);
      setConsents(liveConsents);
      setLoans(liveLoans);
      setSource("live");

      if (session.role === "lender") {
        const savedPledges = readPledgedLoanIds(session.id);
        try {
          const { data: repaymentRows, error: repaymentError } = await supabase
            .from("repayments")
            .select("loan_id, amount_paid, status")
            .eq("lender_id", session.id);
          if (repaymentError) throw repaymentError;
          const repaymentLoanIds = (repaymentRows ?? [])
            .map((row) => String(row.loan_id));
          const mergedPledges = Array.from(new Set([...savedPledges, ...repaymentLoanIds]));
          setPledgedLoanIds(mergedPledges);
          savePledgedLoanIds(session.id, mergedPledges);
          setRepaymentProgress((current) => {
            const next = { ...current };
            for (const row of repaymentRows ?? []) {
              const loanId = String(row.loan_id);
              const status = row.status === "paid" ? "paid" : row.status === "overdue" ? "overdue" : row.status === "partial" ? "partial" : "pending";
              next[loanId] = {
                amountPaid: Number(row.amount_paid) || 0,
                status,
              };
            }
            saveRepaymentProgress(next);
            return next;
          });
        } catch (error) {
          console.warn("Could not load lender repayment links.", error);
          setPledgedLoanIds(savedPledges);
        }
      }

      const consentIsActive = liveConsents.some((record) => record.revoked_at === null);
      if (!consentIsActive) {
        setEntries([]);
        setMetrics(null);
        setNudge(null);
      } else {
        const liveEntries = await fetchCashflowRows(supabase, liveMerchant.id);
        const liveMetrics = calculateMerchantMetrics(liveEntries);
        setEntries(liveEntries);
        setMetrics(liveMetrics);
        if (hasMomentOfNeed(liveMetrics)) {
          const generatedNudge = await requestNudge(
            liveMerchant.id,
            liveMetrics,
            language,
          );
          setNudge({
            text: generatedNudge,
            suggestedLoan: liveMetrics.suggestedLoan,
          });
        } else {
          setNudge(null);
        }

      }
      if (showToast) setToast({ message: "Live Supabase data refreshed.", kind: "success" });
    } catch (error) {
      console.error("Could not load live dashboard data.", error);
      setSource("demo");
      if (showToast) {
        setToast({
          message: "Could not refresh Supabase. Showing the local demo data.",
          kind: "info",
        });
      }
    } finally {
      setBusy((current) => current === "refresh" ? null : current);
    }
  }

  function handleAuthenticated(nextSession: AuthSession): void {
    persistSession(nextSession);
    setDefaultCounts(readDefaultCountMap());
    setPanKycs(readPanKycMap());
    setToast(null);
    setSession(nextSession);
    setPortalPage(nextSession.role === "lender" ? "discover" : "overview");
    setQuestions({});
    setAnswers({});
    setQaAskedQuestions({});
    setQaGrounding({});
    setBusy(null);
    setPledgedLoanIds(readPledgedLoanIds(nextSession.id));

    if (nextSession.localOnly && nextSession.role === "merchant") {
      const localMerchant: DemoUser = {
        ...DEMO_MERCHANT,
        id: nextSession.id,
        name: nextSession.name,
        upi_handle: nextSession.email,
        trust_tier: nextSession.trust_tier,
      };
      setMerchant(localMerchant);
      setUsers([
        ...MOCK_USERS.filter((user) => user.id !== DEMO_MERCHANT_ID),
        localMerchant,
      ]);
      const localEntries = makeMockEntries().map((entry) => ({
        ...entry,
        user_id: nextSession.id,
      }));
      setEntries(localEntries);
      const localLoans = makeMockLoans().map((loan) =>
        loan.borrower_id === DEMO_MERCHANT_ID
          ? { ...loan, borrower_id: nextSession.id }
          : loan,
      );
      setLoans(localLoans);
      const localConsents = makeMockConsents().map((record) => ({
        ...record,
        user_id: nextSession.id,
      }));
      setConsents(localConsents);
      const localMetrics = calculateMerchantMetrics(localEntries);
      setMetrics(localMetrics);
      setNudge(
        hasMomentOfNeed(localMetrics)
          ? { text: localNudge(localMetrics, language), suggestedLoan: localMetrics.suggestedLoan }
          : null,
      );
      return;
    }

    setMerchant(DEMO_MERCHANT);
    setUsers(MOCK_USERS);
    const mockEntries = makeMockEntries();
    setEntries(mockEntries);
    const mockMetrics = calculateMerchantMetrics(mockEntries);
    setMetrics(mockMetrics);
    setLoans(makeMockLoans());
    setConsents(makeMockConsents());
    setNudge(
      hasMomentOfNeed(mockMetrics)
        ? { text: localNudge(mockMetrics, language), suggestedLoan: mockMetrics.suggestedLoan }
        : null,
    );
    if (nextSession.role === "lender" && nextSession.id === DEMO_LENDER_ID) {
      const seededPledges = [
        ...readPledgedLoanIds(nextSession.id),
        "40000000-0000-0000-0000-000000000001",
      ];
      const uniquePledges = Array.from(new Set(seededPledges));
      setPledgedLoanIds(uniquePledges);
      savePledgedLoanIds(nextSession.id, uniquePledges);
    }
  }

  function handleSignOut(): void {
    clearSession();
    stop();
    setSession(null);
    setToast(null);
    setBusy(null);
  }

  async function requestNudge(
    merchantId: string,
    currentMetrics: MerchantMetrics,
    selectedLanguage: Language,
  ): Promise<string> {
    if (supabase && hasSupabaseConfig) {
      try {
        const { data, error } = await supabase.functions.invoke("paytm-setu-ai", {
          body: {
            mode: "nudge",
            merchant_id: merchantId,
            lang: selectedLanguage,
          },
        });
        if (!error && isRecord(data) && typeof data.result === "string") {
          return data.result;
        }
        if (error) console.warn("Nudge function unavailable; using local copy.", error);
      } catch (error) {
        console.warn("Nudge function request failed; using local copy.", error);
      }
    }
    return localNudge(currentMetrics, selectedLanguage);
  }

  function playVoiceScript(text: string, selectedLanguage: Language, playbackId: string): void {
    const activeId = speak(text, selectedLanguage, playbackId);
    setVoiceUnavailable(activeId === null);
  }

  function handleLanguageChange(nextLanguage: Language, persist = true): void {
    if (nextLanguage === language) return;
    setLanguage(nextLanguage);
    if (persist) {
      try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, nextLanguage);
      } catch {
        setToast({ message: "Language changed for this session; browser storage is unavailable.", kind: "info" });
      }
    }

    stop();
    setVoiceUnavailable(!supportsSpeechSynthesis());
    if (metrics && nudge) {
      setNudge({ text: localNudge(metrics, nextLanguage), suggestedLoan: metrics.suggestedLoan });
    }
    setAnswers((current) => {
      const localized = { ...current };
      for (const loan of loans) {
        if (!current[loan.id]) continue;
        const prompt = qaAskedQuestions[loan.id] ?? questions[loan.id] ?? "";
        const groundedMetrics = qaGrounding[loan.id]?.metrics;
        localized[loan.id] = groundedMetrics
          ? localizedQAScript(prompt, groundedMetrics, nextLanguage)
          : localizedLoanOnlyScript(loan, nextLanguage);
      }
      return localized;
    });

    let script = "";
    let playbackId = "language-change";
    if (session?.role === "merchant" && portalPage === "overview" && metrics && nudge) {
      script = localizedNudgeScript(metrics, nextLanguage);
      playbackId = "merchant-nudge";
    } else if (session?.role === "lender" && portalPage === "discover") {
      const answeredLoan = loans.find((loan) => Boolean(answers[loan.id]));
      const loan = answeredLoan ?? loans[0];
      if (loan) {
        const groundedMetrics = qaGrounding[loan.id]?.metrics;
        script = answeredLoan && groundedMetrics
          ? localizedQAScript(qaAskedQuestions[loan.id] ?? questions[loan.id] ?? "", groundedMetrics, nextLanguage)
          : answeredLoan
            ? localizedLoanOnlyScript(loan, nextLanguage)
            : localizedRiskScript(loan, nextLanguage);
        playbackId = answeredLoan ? `qa-${loan.id}` : `risk-${loan.id}`;
      }
    }
    if (script) playVoiceScript(script, nextLanguage, playbackId);
  }

  async function handleSimulateUpcomingBill(): Promise<void> {
    if (!activeConsent) {
      setToast({ message: "Grant cash-flow consent before adding a demo supplier bill.", kind: "error" });
      return;
    }
    setBusy("simulate-bill");
    try {
      if (source === "live" && supabase && session && !session.localOnly) {
        const billRows = await Promise.all([12, 5, -2].map(async (dayOffset) => ({
          id: await makeStableUuid(`paytm-setu-demo-bill:${merchant.id}:${dayOffset}`),
          user_id: merchant.id,
          amount: 1100,
          entry_type: "outflow" as const,
          counterparty_hash: SUPPLIER_HASH,
          category: "supplier_bill",
          occurred_at: new Date(Date.now() - dayOffset * 86_400_000).toISOString(),
        })));
        const { error } = await supabase.from("cashflow_entries").upsert(billRows);
        if (error) throw error;
        await refreshDashboard();
      } else {
        const billEntries: CashflowEntry[] = [12, 5, -2].map((dayOffset) => ({
          id: `mock-upcoming-bill-${dayOffset}`,
          user_id: merchant.id,
          amount: 1100,
          entry_type: "outflow",
          counterparty_hash: SUPPLIER_HASH,
          category: "supplier_bill",
          occurred_at: new Date(Date.now() - dayOffset * 86_400_000).toISOString(),
        }));
        const nextEntries = [
          ...entries.filter((entry) => !entry.id.startsWith("mock-upcoming-bill-")),
          ...billEntries,
        ];
        setEntries(nextEntries);
        const nextMetrics = calculateMerchantMetrics(nextEntries);
        setMetrics(nextMetrics);
        setNudge({
          text: localNudge(nextMetrics, language),
          suggestedLoan: nextMetrics.suggestedLoan,
        });
      }
      setToast({ message: "Upcoming supplier bill simulated for 2 days from now.", kind: "success" });
    } catch (error) {
      console.error("Upcoming-bill demo failed.", error);
      setToast({ message: "Could not simulate the upcoming bill.", kind: "error" });
    } finally {
      setBusy((current) => current === "simulate-bill" ? null : current);
    }
  }

  async function handleResetDemoBaseline(): Promise<void> {
    setBusy("reset-demo");
    try {
      if (source === "live" && supabase && session && !session.localOnly) {
        await refreshDashboard();
      } else {
        const baseline = makeMockEntries().map((entry) => ({ ...entry, user_id: merchant.id }));
        setEntries(baseline);
        const baselineMetrics = calculateMerchantMetrics(baseline);
        setMetrics(baselineMetrics);
        setNudge(
          hasMomentOfNeed(baselineMetrics)
            ? { text: localNudge(baselineMetrics, language), suggestedLoan: baselineMetrics.suggestedLoan }
            : null,
        );
      }
      setToast({ message: "Demo baseline restored.", kind: "success" });
    } catch (error) {
      console.error("Reset demo baseline failed.", error);
      setToast({ message: "Could not reset the demo baseline.", kind: "error" });
    } finally {
      setBusy((current) => current === "reset-demo" ? null : current);
    }
  }

  async function handleSimulateDefault(): Promise<void> {
    const target = loans.find((loan) =>
      loan.borrower_id === merchant.id &&
      ["open", "matched", "disbursed", "repaying"].includes(loan.status),
    ) ?? loans.find((loan) => loan.borrower_id === merchant.id);
    if (!target) {
      setToast({ message: "No merchant loan is available to mark overdue.", kind: "error" });
      return;
    }
    await handleLoanStatus(target, "overdue");
  }

  async function handleSimulateSlowWeek(): Promise<void> {
    if (!activeConsent) {
      setToast({ message: "Grant cash-flow consent before adding demo activity.", kind: "error" });
      return;
    }
    setBusy("simulate");
    try {
      if (source === "live" && supabase) {
        const hashes = await makeSeededPayerHashes();
        const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const { error: updateError } = await supabase
          .from("cashflow_entries")
          .update({ amount: 50 })
          .eq("user_id", merchant.id)
          .eq("entry_type", "inflow")
          .eq("category", "qr_sale")
          .gte("occurred_at", cutoff)
          .in("counterparty_hash", hashes.slice(0, 45));
        if (updateError) throw updateError;

        const demoRows = await Promise.all(
          Array.from({ length: 7 }, async (_, dayOffset) => {
            const occurredAt = new Date(Date.now() - dayOffset * 24 * 60 * 60 * 1000);
            return {
              id: await makeStableUuid(
                `paytm-setu-slow-week:${merchant.id}:${occurredAt.toISOString().slice(0, 10)}`,
              ),
              user_id: merchant.id,
              amount: 80 + dayOffset * 10,
              entry_type: "inflow" as const,
              counterparty_hash: hashes[dayOffset],
              category: "qr_sale",
              occurred_at: occurredAt.toISOString(),
            };
          }),
        );
        const { error: insertError } = await supabase
          .from("cashflow_entries")
          .upsert(demoRows, { onConflict: "id" });
        if (insertError) throw insertError;
        await refreshDashboard();
      } else {
        const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
        const updated = entries.map((entry) =>
          entry.entry_type === "inflow" &&
            entry.category === "qr_sale" &&
            Date.parse(entry.occurred_at) >= cutoff
            ? { ...entry, amount: 50 }
            : entry,
        );
        const slowEntries = Array.from({ length: 7 }, (_, dayOffset) => ({
          id: `mock-slow-week-${new Date(Date.now() - dayOffset * 86_400_000).toISOString().slice(0, 10)}`,
          user_id: merchant.id,
          amount: 80 + dayOffset * 10,
          entry_type: "inflow" as const,
          counterparty_hash: String(dayOffset + 1).padStart(64, "0"),
          category: "qr_sale",
          occurred_at: new Date(Date.now() - dayOffset * 86_400_000).toISOString(),
        }));
        const nextEntries = [
          ...updated.filter((entry) => !entry.id.startsWith("mock-slow-week-")),
          ...slowEntries,
        ];
        const nextMetrics = calculateMerchantMetrics(nextEntries);
        setEntries(nextEntries);
        setMetrics(nextMetrics);
        setNudge({
          text: localNudge(nextMetrics, language),
          suggestedLoan: nextMetrics.suggestedLoan,
        });
      }
      setToast({
        message: "Slow-week QR activity added. Cash-flow detection was recalculated.",
        kind: "success",
      });
    } catch (error) {
      console.error("Slow-week demo failed.", error);
      setToast({ message: "Could not simulate the slow week. Check Supabase policies and try again.", kind: "error" });
    } finally {
      setBusy((current) => current === "simulate" ? null : current);
    }
  }

  async function handleRequestLoan(): Promise<void> {
    if ((defaultCounts[merchant.id] ?? 0) >= 4) {
      setToast({ message: "Blocked — No New Loans: confirmed default count is 4 or more.", kind: "error" });
      return;
    }
    if (!isOtpVerified("request", session?.email)) {
      setRequestOtpOpen(true);
      return;
    }
    if (!activeConsent || !metrics || metrics.suggestedLoan <= 0) {
      setToast({ message: "An active consent and a positive suggested amount are required.", kind: "error" });
      return;
    }
    setBusy("request");
    try {
      const principal = Math.max(1, Math.round(metrics.suggestedLoan));
      const fee = Math.max(1, Math.round(principal * 0.07));
      const riskTier = (metrics.cashflowDipPct ?? 0) < 15 ? "A" : "B";
      const newLoan = {
        borrower_id: merchant.id,
        requested_amount: principal,
        fee_amount: fee,
        total_repayable: principal + fee,
        repayment_mode: "sales_linked" as const,
        tenure_days: 30,
        risk_score: Math.min(99, Math.max(5, Math.round(metrics.cashflowDipPct ?? 20))),
        risk_tier: riskTier as "A" | "B",
        ai_risk_card: {
          headline: "Suggested shortfall request",
          summary: `Based on consented cash-flow metrics, this merchant requested ${formatRupees(principal)} with a fixed total repayment of ${formatRupees(principal + fee)}.`,
          strengths: [
            `${formatPercent(metrics.consistencyScore)} inflow-day consistency`,
            `${metrics.uniquePayerCount} distinct hashed payers`,
          ],
          watchout: "Lender review and licensed NBFC-P2P partner KYC are still required.",
        },
        status: "open" as const,
      };

      if (source === "live" && supabase) {
        const { data, error } = await supabase
          .from("loan_requests")
          .insert(newLoan)
          .select("id, borrower_id, requested_amount, fee_amount, total_repayable, repayment_mode, tenure_days, risk_score, risk_tier, ai_risk_card, status, created_at")
          .single();
        if (error) throw error;
        const saved = parseLoan(data);
        if (!saved) throw new Error("Supabase returned an invalid loan request.");
        setLoans((current) => [saved, ...current]);
      } else {
        const mockLoan: LoanRequest = {
          ...newLoan,
          id: crypto.randomUUID(),
          created_at: new Date().toISOString(),
        };
        setLoans((current) => [mockLoan, ...current]);
      }
      setToast({ message: "Shortfall request added to the lender marketplace.", kind: "success" });
      setPortalPage("loans");
    } catch (error) {
      console.error("Could not create the loan request.", error);
      setToast({ message: "Could not create the request. Check the Supabase insert policy.", kind: "error" });
    } finally {
      setBusy((current) => current === "request" ? null : current);
    }
  }

  async function handleLoanStatus(loan: LoanRequest, nextStatus: LoanStatus): Promise<void> {
    setBusy(`loan-${loan.id}`);
    try {
      if (source === "live" && supabase) {
        const { data, error } = await supabase
          .from("loan_requests")
          .update({ status: nextStatus })
          .eq("id", loan.id)
          .eq("status", loan.status)
          .select("id")
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("Loan status changed before this update was applied.");
        if (nextStatus === "overdue") {
          const borrowerCount = (readDefaultCountMap()[loan.borrower_id] ?? 0) + 1;
          try {
            await supabase
              .from("users")
              .update({ default_count: borrowerCount })
              .eq("id", loan.borrower_id);
          } catch (error) {
            console.warn("Optional Supabase default_count column could not be updated.", error);
          }
        }
      }
      setLoans((current) =>
        current.map((item) =>
          item.id === loan.id ? { ...item, status: nextStatus } : item,
        ),
      );
      if (nextStatus === "overdue" && loan.status !== "overdue") {
        const nextCount = (readDefaultCountMap()[loan.borrower_id] ?? 0) + 1;
        setDefaultCounts((current) => {
          const next = { ...current, [loan.borrower_id]: nextCount };
          saveDefaultCountMap(next);
          return next;
        });
        if (nextCount >= 4) {
          setToast({ message: "Merchant is now blocked — 4 or more confirmed defaults.", kind: "error" });
        }
      }
      setToast({
        message: `Loan status updated to ${nextStatus} at ${formatDate(new Date().toISOString())}.`,
        kind: "success",
      });
    } catch (error) {
      console.error("Could not update loan status.", error);
      setToast({ message: "Loan status update failed. Please retry.", kind: "error" });
    } finally {
      setBusy((current) => current === `loan-${loan.id}` ? null : current);
    }
  }

  async function handleRepaymentMode(
    loan: LoanRequest,
    repaymentMode: LoanRequest["repayment_mode"],
  ): Promise<void> {
    setBusy(`mode-${loan.id}`);
    try {
      if (source === "live" && supabase) {
        const { data, error } = await supabase
          .from("loan_requests")
          .update({ repayment_mode: repaymentMode })
          .eq("id", loan.id)
          .select("id")
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("Loan was not found for the repayment mode update.");
      }
      setLoans((current) =>
        current.map((item) =>
          item.id === loan.id ? { ...item, repayment_mode: repaymentMode } : item,
        ),
      );
      setToast({
        message: source === "live" && supabase
          ? "Repayment mode saved."
          : "Repayment mode updated locally for this session.",
        kind: source === "live" && supabase ? "success" : "info",
      });
    } catch (error) {
      console.error("Could not save repayment mode; keeping the change locally.", error);
      setLoans((current) =>
        current.map((item) =>
          item.id === loan.id ? { ...item, repayment_mode: repaymentMode } : item,
        ),
      );
      setToast({
        message: "Repayment mode updated locally, but could not be saved to Supabase.",
        kind: "info",
      });
    } finally {
      setBusy((current) => current === `mode-${loan.id}` ? null : current);
    }
  }

  async function handleRepaymentProgress(
    loan: LoanRequest,
    mode: "partial" | "repaid",
  ): Promise<void> {
    if (!session) return;
    const fixedTotal = Number(loan.total_repayable);
    const current = repaymentProgress[loan.id]?.amountPaid ?? 0;
    const amountPaid = mode === "repaid"
      ? fixedTotal
      : Math.min(fixedTotal, current + Math.round(fixedTotal * 0.1));
    const status = mode === "repaid" || amountPaid >= fixedTotal ? "paid" : "partial";
    setBusy(`repayment-${loan.id}`);
    try {
      if (source === "live" && supabase && !session.localOnly) {
        const { error } = await supabase
          .from("repayments")
          .update({ amount_paid: amountPaid, status })
          .eq("loan_id", loan.id)
          .eq("lender_id", session.id);
        if (error) throw error;
      }
      setRepaymentProgress((currentMap) => {
        const next = {
          ...currentMap,
          [loan.id]: { amountPaid, status: status as RepaymentProgress["status"] },
        };
        saveRepaymentProgress(next);
        return next;
      });
      if (mode === "repaid") {
        await handleLoanStatus(loan, "repaid");
      }
      setToast({
        message: session.localOnly
          ? `Payment saved locally (demo session): ${formatRupees(amountPaid)} paid.`
          : `Payment recorded: ${formatRupees(amountPaid)} paid.`,
        kind: session.localOnly ? "info" : "success",
      });
    } catch (error) {
      console.error("Could not persist repayment; keeping local fallback.", error);
      setRepaymentProgress((currentMap) => {
        const next = {
          ...currentMap,
          [loan.id]: { amountPaid, status: status as RepaymentProgress["status"] },
        };
        saveRepaymentProgress(next);
        return next;
      });
      setToast({ message: "Payment saved locally; Supabase could not update the repayment.", kind: "info" });
    } finally {
      setBusy((current) => current === `repayment-${loan.id}` ? null : current);
    }
  }

  async function handlePledgeLoan(loan: LoanRequest): Promise<boolean> {
    if (!session || session.role !== "lender" || loan.status !== "open") return false;
    if (defaultCounts[loan.borrower_id] >= 4) {
      setToast({ message: "Blocked — No New Loans for this merchant.", kind: "error" });
      return false;
    }
    setBusy(`loan-${loan.id}`);
    try {
      if (source === "live" && supabase && !session.localOnly) {
        const dueDate = new Date();
        dueDate.setDate(dueDate.getDate() + (loan.tenure_days ?? 30));
        const { data: scheduleLink, error: scheduleError } = await supabase
          .from("repayments")
          .insert({
            loan_id: loan.id,
            lender_id: session.id,
            due_date: dueDate.toISOString().slice(0, 10),
            amount_due: Number(loan.total_repayable),
            amount_paid: 0,
            status: "pending",
          })
          .select("id")
          .single();
        if (scheduleError) throw scheduleError;

        try {
          const { data, error } = await supabase
            .from("loan_requests")
            .update({ status: "matched" })
            .eq("id", loan.id)
            .eq("status", "open")
            .select("id")
            .maybeSingle();
          if (error) throw error;
          if (!data) throw new Error("Loan is no longer open for matching.");
        } catch (error) {
          const { error: rollbackError } = await supabase
            .from("repayments")
            .delete()
            .eq("id", scheduleLink.id);
          if (rollbackError) console.error("Could not remove the unmatched repayment link.", rollbackError);
          throw error;
        }
      }

      setLoans((current) =>
        current.map((item) => item.id === loan.id ? { ...item, status: "matched" } : item),
      );
      const nextPledges = Array.from(new Set([...pledgedLoanIds, loan.id]));
      setPledgedLoanIds(nextPledges);
      savePledgedLoanIds(session.id, nextPledges);
      setToast({
        message: session.localOnly
          ? `Pledge saved locally (demo session) at ${formatDate(new Date().toISOString())}.`
          : `Pledge confirmed at ${formatDate(new Date().toISOString())}.`,
        kind: session.localOnly ? "info" : "success",
      });
      return true;
    } catch (error) {
      console.error("Could not pledge to the borrower.", error);
      setToast({ message: "Could not confirm this pledge. Please retry.", kind: "error" });
      return false;
    } finally {
      setBusy((current) => current === `loan-${loan.id}` ? null : current);
    }
  }

  async function handleConsentToggle(revoking: boolean): Promise<void> {
    setBusy("consent");
    const timestamp = new Date().toISOString();
    let persisted = false;
    let savedGrant: ConsentRecord | null = null;
    try {
      if (source === "live" && supabase) {
        if (revoking) {
          const { data, error } = await supabase
            .from("dpdp_consents")
            .update({ revoked_at: timestamp })
            .eq("user_id", merchant.id)
            .eq("scope", CONSENT_SCOPE)
            .is("revoked_at", null)
            .select("id");
          if (error) throw error;
          if (!data || data.length === 0) throw new Error("No active consent was found to revoke.");
        } else {
          const { data, error } = await supabase
            .from("dpdp_consents")
            .insert({
              user_id: merchant.id,
              scope: CONSENT_SCOPE,
              granted_at: timestamp,
              revoked_at: null,
            })
            .select("id, user_id, scope, granted_at, revoked_at")
            .single();
          if (error) throw error;
          savedGrant = parseConsent(data);
          if (!savedGrant) throw new Error("Supabase returned an invalid consent record.");
        }
        persisted = true;
      }
    } catch (error) {
      console.error("Could not persist the consent update; applying a local fallback.", error);
    }

    try {
      if (revoking) {
        setConsents((current) =>
          current.map((record) =>
            record.user_id === merchant.id &&
              record.scope === CONSENT_SCOPE &&
              record.revoked_at === null
              ? { ...record, revoked_at: timestamp }
              : record,
          ),
        );
        setEntries([]);
        setMetrics(null);
        setNudge(null);
        setToast({
          message: persisted
            ? "Consent revoked. Your Risk Card is hidden and proactive nudges are paused."
            : "Consent revoked for this session. Supabase could not save the change; the Risk Card is hidden locally.",
          kind: persisted ? "success" : "info",
        });
      } else {
        const grantRecord = savedGrant ?? {
          id: crypto.randomUUID(),
          user_id: merchant.id,
          scope: CONSENT_SCOPE,
          granted_at: timestamp,
          revoked_at: null,
        };
        setConsents((current) => [grantRecord, ...current]);
        if (persisted && source === "live") {
          setToast({ message: "Consent granted. Refreshing consented cash-flow metrics.", kind: "success" });
          await refreshDashboard();
        } else {
          setSource("demo");
          const mockEntries = makeMockEntries();
          setEntries(mockEntries);
          const mockMetrics = calculateMerchantMetrics(mockEntries);
          setMetrics(mockMetrics);
          setNudge(
            hasMomentOfNeed(mockMetrics)
              ? { text: localNudge(mockMetrics, language), suggestedLoan: mockMetrics.suggestedLoan }
              : null,
          );
          setToast({
            message: persisted
              ? "Consent granted using local demo data."
              : "Consent granted for this session only; Supabase could not save the change.",
            kind: persisted ? "success" : "info",
          });
        }
      }
    } catch (error) {
      console.error("Could not apply the local consent update.", error);
      setToast({ message: "Consent could not be updated. Please retry.", kind: "error" });
    } finally {
      setBusy((current) => current === "consent" ? null : current);
    }
  }

  async function handleQuestion(
    loan: LoanRequest,
    question: string,
  ): Promise<void> {
    const borrower = borrowerById.get(loan.borrower_id);
    if (!borrower) {
      setAnswers((current) => ({
        ...current,
        [loan.id]: localizedLoanOnlyScript(loan, language),
      }));
      return;
    }
    const safeQuestion = redactQuestion(
      question,
      users.flatMap((user) => [user.name, user.upi_handle]),
    );
    setQaAskedQuestions((current) => ({ ...current, [loan.id]: safeQuestion }));
    const localMetrics = borrower.id === merchant.id && activeConsent ? metrics : null;
    const localPayload = localMetrics
      ? { metrics: makeLocalQAMetrics(localMetrics, loan), question: safeQuestion }
      : {
          metrics: {
            principal: Number(loan.requested_amount),
            agreed_fee: Number(loan.fee_amount),
            fixed_total: Number(loan.total_repayable),
          },
          question: safeQuestion,
        };
    setBusy(`qa-${loan.id}`);
    try {
      let answer: string | null = null;
      let payload: unknown = localPayload;
      let sentToLlm = false;
      let consentUnavailable = false;
      if (source === "live" && supabase) {
        try {
          const { data, error } = await supabase.functions.invoke("paytm-setu-ai", {
            body: {
              mode: "qa",
              loan_id: loan.id,
              question: safeQuestion,
              lang: language,
            },
          });
          if (isRecord(data)) {
            consentUnavailable = data.consent_required === true || data.consent_revoked === true;
            if (isRecord(data.grounded_payload)) payload = data.grounded_payload;
            sentToLlm = data.llm_used === true;
            if (!error && typeof data.result === "string") answer = data.result;
          }
          if (error) {
            console.warn("Q&A function unavailable; using grounded local response.", error);
          }
        } catch (error) {
          console.warn("Q&A request failed; using grounded local response.", error);
        }
      }
      if (answer && !isConciseAnswer(answer)) {
        console.warn("Q&A response was not 2–3 sentences; using the deterministic response.");
        answer = null;
      }
      if (!answer) {
        if (consentUnavailable) {
          payload = {
            metrics: {
              principal: Number(loan.requested_amount),
              agreed_fee: Number(loan.fee_amount),
              fixed_total: Number(loan.total_repayable),
            },
            question: safeQuestion,
          };
        }
        answer = consentUnavailable
          ? localizedLoanOnlyScript(loan, language)
          : localMetrics
            ? localAnswer(safeQuestion, localMetrics, loan, language)
            : localLoanOnlyAnswer(safeQuestion, loan, language);
        sentToLlm = false;
      }
      const payloadRecord = isRecord(payload) ? payload : null;
      const groundedMetrics = parseQAMetrics(payloadRecord?.metrics);
      const finalLanguage = languageRef.current;
      const finalAnswer = finalLanguage === language
        ? answer
        : groundedMetrics
          ? localizedQAScript(safeQuestion, groundedMetrics, finalLanguage)
          : localizedLoanOnlyScript(loan, finalLanguage);
      setAnswers((current) => ({ ...current, [loan.id]: finalAnswer }));
      setQaGrounding((current) => ({
        ...current,
        [loan.id]: {
          json: JSON.stringify(payload, null, 2),
          sentToLlm,
          metrics: groundedMetrics,
        },
      }));
    } catch (error) {
      console.error("Lender Q&A failed.", error);
      setToast({ message: "Could not answer that question.", kind: "error" });
    } finally {
      setBusy((current) => current === `qa-${loan.id}` ? null : current);
    }
  }

  function localAnswer(
    question: string,
    currentMetrics: MerchantMetrics,
    loan: LoanRequest,
    selectedLanguage: Language,
  ): string {
    return localizedQAScript(question, makeLocalQAMetrics(currentMetrics, loan), selectedLanguage);
  }

  function localLoanOnlyAnswer(
    _question: string,
    loan: LoanRequest,
    selectedLanguage: Language,
  ): string {
    return localizedLoanOnlyScript(loan, selectedLanguage);
  }

  if (!session) {
    return <LoginScreen onAuthenticated={handleAuthenticated} />;
  }

  const pageHeading = session.role === "merchant"
    ? portalPage === "loans"
      ? "Loans & Slow-Day Shield"
      : portalPage === "consent"
        ? "DPDP Consent Center"
        : "Overview & Cash Flow"
    : portalPage === "pledged"
      ? "My Pledged Loans"
      : "Discover Borrowers";

  return (
    <div className="min-h-screen bg-slate text-slate-800">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-lockup">
            <div className="brand-mark" aria-hidden="true">
              <span className="brand-mark-cyan" />
              <span className="brand-mark-blue" />
            </div>
            <span className="brand-title">PAYTM <b>SETU</b></span>
          </div>
          <span className="portal-role-badge">
            {session.role === "merchant" ? <Store size={13} /> : <Landmark size={13} />}
            {session.role === "merchant" ? "Merchant Portal" : "Lender Portal"}
          </span>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <span className={`connection-pill ${source === "live" ? "connection-live" : ""}`}>
              <span className="connection-dot" />
              {source === "live" ? "Supabase live" : "Demo mode"}
            </span>
            <div className="language-switcher" role="group" aria-label="Choose language"
              title="0 Paid Voice APIs · Browser Web Speech API">
              {LANGUAGES.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={language === item.id ? "language-switcher-active" : ""}
                  aria-pressed={language === item.id}
                  aria-label={`Use ${item.label}`}
                  onClick={() => handleLanguageChange(item.id)}
                >
                  <span className="language-full">{item.label}</span>
                  <span className="language-short">{item.id.toUpperCase()}</span>
                </button>
              ))}
            </div>
            {voiceUnavailable && <span className="voice-header-fallback">Browser speech unavailable</span>}
            <div className="topbar-user">
              <span className="topbar-user-avatar">{session.name.slice(0, 1).toUpperCase()}</span>
              <span className="topbar-user-name">
                {session.name}
                {session.role === "merchant" && panKycs[session.id] && <b className="topbar-pan-badge">PAN Verified</b>}
              </span>
            </div>
            <button className="topbar-signout" onClick={handleSignOut}>
              <LockKeyhole size={14} />
              <span>Switch Account / Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 pb-14 pt-6 sm:px-7 lg:px-10">
        <section className="page-intro">
          <div>
            <p className="eyebrow"><span className="eyebrow-line" /> CREDIT, AT THE RIGHT MOMENT</p>
            <h1>{pageHeading}</h1>
            <p className="intro-copy">
              {session.role === "merchant"
                ? "Your consented cash-flow insights and flexible credit options, all in one place."
                : "Explore consented borrower summaries and track your individual P2P commitments."}
            </p>
          </div>
          <button
            className="button button-outline refresh-button"
            onClick={() => void refreshDashboard(true)}
            disabled={isBusy}
          >
            <RefreshCw size={15} className={busy === "refresh" ? "animate-spin" : ""} />
            Refresh data
          </button>
        </section>

        <nav className="portal-nav" aria-label={`${session.role} portal pages`}>
          {session.role === "merchant" ? (
            <>
              <PortalNavButton active={portalPage === "overview"} icon={<Activity size={16} />} onClick={() => setPortalPage("overview")}>Overview &amp; Cash Flow</PortalNavButton>
              <PortalNavButton active={portalPage === "loans"} icon={<Wallet size={16} />} onClick={() => setPortalPage("loans")}>Loans &amp; Slow-Day Shield</PortalNavButton>
              <PortalNavButton active={portalPage === "consent"} icon={<ShieldCheck size={16} />} onClick={() => setPortalPage("consent")}>DPDP Consent Center</PortalNavButton>
            </>
          ) : (
            <>
              <PortalNavButton active={portalPage === "discover"} icon={<Landmark size={16} />} onClick={() => setPortalPage("discover")}>Discover Borrowers</PortalNavButton>
              <PortalNavButton active={portalPage === "pledged"} icon={<Handshake size={16} />} onClick={() => setPortalPage("pledged")}>
                My Pledged Loans <span className="portal-nav-count">{pledgedLoanIds.length}</span>
              </PortalNavButton>
            </>
          )}
        </nav>

        {session.role === "merchant" && portalPage === "overview" && (
          <MerchantView
            merchant={merchant}
            metrics={metrics}
            nudge={nudge}
            activeConsent={Boolean(activeConsent)}
            source={source}
            busy={busy}
            language={language}
            defaultCount={defaultCounts[merchant.id] ?? 0}
            panKyc={panKycs[merchant.id] ?? null}
            onRequestLoan={() => void handleRequestLoan()}
            onConsent={() => setPortalPage("consent")}
            onSimulate={() => void handleSimulateSlowWeek()}
            onSimulateBill={() => void handleSimulateUpcomingBill()}
            onResetDemo={() => void handleResetDemoBaseline()}
            onSimulateDefault={() => void handleSimulateDefault()}
            onClearPenalty={() => {
              setDefaultCounts((current) => {
                const next = { ...current, [merchant.id]: 0 };
                saveDefaultCountMap(next);
                return next;
              });
              setToast({ message: "Penalty history cleared.", kind: "success" });
            }}
          />
        )}
        {session.role === "merchant" && portalPage === "loans" && (
          <MerchantLoansView
            loans={loans}
            merchantId={merchant.id}
            busy={busy}
            language={language}
            defaultCount={defaultCounts[merchant.id] ?? 0}
            repaymentProgress={repaymentProgress}
            onRepaymentMode={(loan, mode) => void handleRepaymentMode(loan, mode)}
          />
        )}
        {session.role === "lender" && portalPage === "discover" && (
          <LenderView
            loans={loans}
            borrowerById={borrowerById}
            metrics={metrics}
            merchantId={merchant.id}
            activeConsent={Boolean(activeConsent)}
            busy={busy}
            questions={questions}
            answers={answers}
            qaGrounding={qaGrounding}
            source={source}
            language={language}
            accountEmail={session.email}
            defaultCounts={defaultCounts}
            panKycs={panKycs}
            onQuestionChange={(loanId, value) =>
              setQuestions((current) => ({ ...current, [loanId]: value }))
            }
            onAsk={(loan, question) => void handleQuestion(loan, question)}
            onPledge={handlePledgeLoan}
          />
        )}
        {session.role === "lender" && portalPage === "pledged" && (
          <PledgedLoansView
            loans={loans}
            pledgedLoanIds={pledgedLoanIds}
            busy={busy}
            repaymentProgress={repaymentProgress}
            onStatus={(loan, status) => void handleLoanStatus(loan, status)}
            onRepayment={(loan, mode) => void handleRepaymentProgress(loan, mode)}
          />
        )}
        {session.role === "merchant" && portalPage === "consent" && (
          <ConsentView
            consents={consentHistory}
            active={Boolean(activeConsent)}
            busy={busy === "consent"}
            panKyc={panKycs[merchant.id] ?? null}
            accountEmail={session.email}
            onPanVerified={(kyc) => {
              setPanKycs((current) => {
                const next = { ...current, [merchant.id]: kyc };
                savePanKycMap(next);
                savePanKyc(merchant.id, kyc);
                return next;
              });
              if (source === "live" && supabase) {
                void supabase
                  .from("users")
                  .update({ pan_masked: kyc.maskedPan, pan_hash: kyc.panHash })
                  .eq("id", merchant.id)
                  .then(({ error }) => {
                    if (error) console.warn("Optional Supabase PAN columns are unavailable.", error);
                  });
              }
              setToast({ message: "PAN verified and secured as masked/hash-only KYC.", kind: "success" });
            }}
            onToggle={(revoking) => void handleConsentToggle(revoking)}
          />
        )}
      </main>

      <footer className="app-footer">
        <div className="mx-auto flex max-w-[1440px] flex-col justify-between gap-2 px-4 sm:flex-row sm:px-7 lg:px-10">
          <span>Paytm Setu <span className="footer-dot">·</span> Consent-first credit discovery</span>
          <span>Individual selection only <span className="footer-dot">·</span> No guaranteed returns</span>
        </div>
      </footer>

      {requestOtpOpen && (
        <OtpModal
          action="request"
          accountEmail={session?.email}
          title="Verify loan request"
          description="Confirm this high-trust loan pledge/request with a 6-digit OTP."
          onCancel={() => setRequestOtpOpen(false)}
          onVerified={() => {
            setRequestOtpOpen(false);
            void handleRequestLoan();
          }}
        />
      )}

      {toast && (
        <div className={`toast toast-${toast.kind}`} role="status">
          {toast.kind === "error" ? <CircleAlert size={18} /> : <CheckCircle2 size={18} />}
          <span>{toast.message}</span>
          <button aria-label="Dismiss notification" onClick={() => setToast(null)}>
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}

function PortalNavButton({
  active,
  children,
  icon,
  onClick,
}: {
  active: boolean;
  children: ReactNode;
  icon: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      className={`portal-nav-button ${active ? "portal-nav-button-active" : ""}`}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
    >
      {icon}
      <span>{children}</span>
    </button>
  );
}

function MetricCard({
  label,
  value,
  helper,
  icon,
  tone = "blue",
  trend,
}: {
  label: string;
  value: string;
  helper: string;
  icon: ReactNode;
  tone?: "blue" | "green" | "amber" | "cyan";
  trend?: "up" | "down";
}) {
  return (
    <article className="metric-card">
      <div className="metric-card-head">
        <span className={`metric-icon metric-icon-${tone}`}>{icon}</span>
        {trend && (
          <span className={`metric-trend ${trend === "down" ? "metric-trend-down" : ""}`}>
            {trend === "down" ? <ArrowDownRight size={13} /> : <ArrowUpRight size={13} />}
          </span>
        )}
      </div>
      <p className="metric-label">{label}</p>
      <p className="metric-value">{value}</p>
      <p className="metric-helper">{helper}</p>
    </article>
  );
}

function VoiceControl({
  playbackId,
  text,
  language,
  className = "",
  label = "Listen",
  light = false,
}: {
  playbackId: string;
  text: string;
  language: Language;
  className?: string;
  label?: string;
  light?: boolean;
}) {
  const [activeId, setActiveId] = useState<string | null>(() => getActivePlaybackId());
  const [fallback, setFallback] = useState(false);
  const active = activeId === playbackId && isSpeaking();

  useEffect(() => subscribeToVoice(setActiveId), []);

  function togglePlayback(): void {
    if (active) {
      stop();
      return;
    }
    const startedId = speak(text, language, playbackId);
    setFallback(startedId === null);
  }

  return (
    <div className={`voice-control ${className}`}>
      <button
        type="button"
        className={`listen-button ${light ? "listen-light" : ""} ${active ? "voice-control-active" : ""}`}
        onClick={togglePlayback}
        title="0 Paid Voice APIs · Browser Web Speech API"
        aria-label={`${active ? "Stop" : label} speech playback`}
      >
        {active ? <span className="voice-speaking-indicator" aria-hidden="true" /> : <Headphones size={14} />}
        {active ? "Stop" : label}
      </button>
      {fallback && <small className="voice-fallback">Browser speech is unavailable; read the localized script above.</small>}
    </div>
  );
}

function MerchantView({
  merchant,
  metrics,
  nudge,
  activeConsent,
  source,
  busy,
  language,
  defaultCount,
  panKyc,
  onSimulate,
  onSimulateBill,
  onResetDemo,
  onRequestLoan,
  onConsent,
  onSimulateDefault,
  onClearPenalty,
}: {
  merchant: DemoUser;
  metrics: MerchantMetrics | null;
  nudge: NudgeState | null;
  activeConsent: boolean;
  source: DataSource;
  busy: BusyAction;
  language: Language;
  defaultCount: number;
  panKyc: PanKyc | null;
  onSimulate: () => void;
  onSimulateBill: () => void;
  onResetDemo: () => void;
  onRequestLoan: () => void;
  onConsent: () => void;
  onSimulateDefault: () => void;
  onClearPenalty: () => void;
}) {
  const values = metrics
    ? [
        {
          label: "30-Day Daily Avg",
          value: formatRupees(metrics.baselineDailyAvg),
          helper: "QR inflows · daily",
          icon: <Activity size={17} />,
          tone: "blue" as const,
        },
        {
          label: "7-Day Daily Avg",
          value: formatRupees(metrics.currentDailyAvg),
          helper: metrics.cashflowDipPct === null
            ? "Recent QR inflow activity"
            : `${metrics.cashflowDipPct >= 0 ? "↓" : "↑"} ${Math.abs(metrics.cashflowDipPct).toFixed(1)}% vs baseline`,
          icon: <TrendingDown size={17} />,
          tone: metrics.cashflowDipPct !== null && metrics.cashflowDipPct >= 15
            ? "amber" as const
            : "cyan" as const,
          trend: metrics.cashflowDipPct !== null && metrics.cashflowDipPct >= 15
            ? "down" as const
            : undefined,
        },
        {
          label: "Consistency Score",
          value: formatPercent(metrics.consistencyScore),
          helper: "Inflow days · last 30",
          icon: <CheckCircle2 size={17} />,
          tone: "green" as const,
        },
        {
          label: "Unique-Payer Ratio",
          value: formatPercent(metrics.uniquePayerRatio),
          helper: `${metrics.uniquePayerCount} distinct hashed payers`,
          icon: <Users size={17} />,
          tone: "cyan" as const,
        },
        {
          label: "Net Surplus",
          value: formatRupees(metrics.netSurplus),
          helper: "Inflows less outflows · 30d",
          icon: <Wallet size={17} />,
          tone: "blue" as const,
        },
        {
          label: "Safe Loan Cap",
          value: formatRupees(metrics.safeLoanCap),
          helper: "Conservative · 40% of surplus",
          icon: <ShieldCheck size={17} />,
          tone: "green" as const,
        },
      ]
    : [];
  const nudgeText = nudge && metrics
    ? localizedNudgeScript(metrics, language)
    : nudge?.text ?? "";
  const penalty = penaltyForCount(defaultCount);

  return (
    <div className="view-stack">
      <section className="merchant-identity panel">
        <div className="identity-avatar"><Store size={22} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2>{merchant.name}</h2>
            <span className="verified-badge">
              <BadgeCheck size={13} />
              {merchant.trust_tier > 1 ? "Verified merchant" : "Local demo profile"}
            </span>
            {panKyc && <span className="verified-badge pan-verified-badge"><ShieldCheck size={13} /> PAN Verified</span>}
            <span className="tier-badge">Trust Tier {merchant.trust_tier}</span>
            <span className={`penalty-badge penalty-${penalty.tone}`}>{penalty.label}</span>
          </div>
          <p>
            {merchant.trust_tier > 1 ? "Mumbai, Maharashtra" : "Sample QR cash-flow data"}
            <span className="identity-divider">·</span> QR cash-flow insights
          </p>
        </div>
        <div className={`consent-chip ${activeConsent ? "consent-chip-active" : "consent-chip-revoked"}`}>
          {activeConsent ? <ShieldCheck size={14} /> : <LockKeyhole size={14} />}
          {activeConsent ? "Consent active" : "Data access paused"}
        </div>
      </section>

      {defaultCount >= 4 && (
        <section className="suspension-banner" role="alert">
          <CircleAlert size={18} />
          <div>
            <b>Blocked — No New Loans</b>
            <span>Suspended after 4 or more confirmed overdue/default obligations.</span>
          </div>
        </section>
      )}

      <section className="metric-grid" aria-label="Merchant cash-flow metrics">
        {activeConsent && metrics
          ? values.map((metric) => <MetricCard key={metric.label} {...metric} />)
          : <div className="metrics-locked">
              <LockKeyhole size={20} />
              <div>
                <b>Cash-flow metrics are paused</b>
                <span>Grant DPDP consent to read new data and calculate offers.</span>
              </div>
              <button className="button button-primary button-small" onClick={onConsent}>Review consent</button>
            </div>}
      </section>

      <div className="merchant-main-grid">
        <section className={`nudge-card ${nudge ? "" : "nudge-card-idle"}`}>
          <div className="nudge-orb"><BellRing size={19} /></div>
          <div className="nudge-content">
            <div className="nudge-overline">
              <span>{nudge ? "MOMENT OF NEED" : "PROACTIVE MONITOR"}</span>
              {nudge && <span className="nudge-live"><i /> Live signal</span>}
            </div>
            <h2>{nudge ? "A cash-flow moment worth a closer look" : "You’re all caught up"}</h2>
            <p>
              {!activeConsent
                ? "Consent is currently paused. No new cash-flow data is being read."
                : nudge
                  ? nudgeText
                  : "No 15% cash-flow dip or near-term recurring supplier bill was detected in the latest window."}
            </p>
            {nudge && (
              <div className="nudge-actions">
                <button
                  className="button button-navy"
                  onClick={onRequestLoan}
                  disabled={!activeConsent || nudge.suggestedLoan <= 0 || busy !== null || defaultCount >= 4}
                >
                  {busy === "request" ? <RefreshCw className="animate-spin" size={15} /> : <ArrowRight size={15} />}
                  Request suggested shortfall
                </button>
                <VoiceControl
                  playbackId="merchant-nudge"
                  text={nudgeText}
                  language={language}
                  light
                />
              </div>
            )}
          </div>
          <span className="nudge-watermark"><Sparkles size={72} /></span>
        </section>

        <section className="demo-control panel">
          <div className="demo-control-icon"><Zap size={19} /></div>
          <div>
            <span className="section-kicker">LIVE DEMO</span>
            <h3>Show the slow-day shield</h3>
            <p>Apply a synthetic low-sales week to demo QR entries and recalculate signals.</p>
          </div>
          <button
            className="button button-outline demo-button"
            onClick={onSimulate}
            disabled={!activeConsent || busy !== null}
          >
            {busy === "simulate" ? <RefreshCw size={15} className="animate-spin" /> : <Activity size={15} />}
            Simulate Slow Week
          </button>
          <div className="demo-credit-actions">
            <button className="button button-outline button-small" type="button" onClick={onSimulateBill}>
              Simulate Upcoming Bill
            </button>
            <button className="button button-outline button-small" type="button" onClick={onResetDemo}>
              Reset Demo Baseline
            </button>
          </div>
          <div className="demo-credit-actions">
            <button className="button button-danger button-small" type="button" onClick={onSimulateDefault}>
              <CircleAlert size={13} /> Simulate Default
            </button>
            <button className="button button-outline button-small" type="button" onClick={onClearPenalty}>
              Clear Penalty History
            </button>
          </div>
          {source === "demo" && (
            <span className="demo-local-note"><Info size={12} /> Local demo data only</span>
          )}
        </section>
      </div>

      <div className="compliance-strip">
        <ShieldCheck size={17} />
        <span>Discovery only. KYC, exposure checks and T+1 escrow settlement are handled by a licensed NBFC-P2P partner.</span>
        <span className="compliance-divider" />
        <b>No pooled funds</b>
        <span className="compliance-divider" />
        <b>No guaranteed returns</b>
      </div>
    </div>
  );
}

function MerchantLoansView({
  loans,
  merchantId,
  busy,
  language,
  defaultCount,
  repaymentProgress,
  onRepaymentMode,
}: {
  loans: LoanRequest[];
  merchantId: string;
  busy: BusyAction;
  language: Language;
  defaultCount: number;
  repaymentProgress: Record<string, RepaymentProgress>;
  onRepaymentMode: (loan: LoanRequest, mode: LoanRequest["repayment_mode"]) => void;
}) {
  const merchantLoans = loans.filter(
    (loan) => loan.borrower_id === merchantId,
  );
  const activeTotal = merchantLoans.reduce(
    (total, loan) => loan.status === "repaid" ? total : total + Number(loan.total_repayable),
    0,
  );
  const activeCount = merchantLoans.filter((loan) => loan.status !== "repaid").length;
  const penalty = penaltyForCount(defaultCount);

  return (
    <div className="view-stack">
      <section className="penalty-ladder-banner">
        <div>
          <span className="section-kicker">PROGRESSIVE DEFAULT DISCIPLINE</span>
          <h2>Penalty Ladder</h2>
          <p>0 · Eligible → 1 · +10% → 2 · +20% → 3 · +30% → 4+ · Blocked</p>
        </div>
        <span className={`penalty-badge penalty-${penalty.tone}`}>{penalty.label}</span>
        <small>Applies only to confirmed defaults/overdue obligations — Slow-Day Shield zero-bounce-fee protection still applies on slow sales days.</small>
      </section>
      <section className="loan-overview-banner">
        <div>
          <span className="section-kicker">YOUR CREDIT JOURNEY</span>
          <h2>Requests and repayment, clearly laid out.</h2>
          <p>Every request has a fixed total obligation. Sales-linked repayment changes the pace, never the agreed amount.</p>
        </div>
        <div className="loan-overview-stats">
          <div><b>{activeCount}</b><span>active requests</span></div>
          <i />
          <div><b>{formatRupees(activeTotal)}</b><span>fixed total repayable</span></div>
        </div>
      </section>

      <section className="merchant-request-list" aria-label="Merchant loan requests">
        {merchantLoans.length > 0 ? merchantLoans.map((loan) => {
          const card = mockRiskCard(loan);
          return (
            <article className="merchant-loan-row" key={loan.id}>
              <div className="merchant-loan-icon"><Wallet size={18} /></div>
              <div className="merchant-loan-main">
                <div className="merchant-loan-title">
                  <h3>{card.headline}</h3>
                  <RiskTier tier={loan.risk_tier} />
                  <StatusBadge status={loan.status} />
                </div>
                <p>{card.summary}</p>
                <div className="merchant-loan-meta">
                  <span>Principal <b>{formatRupees(loan.requested_amount)}</b></span>
                  <span>Agreed fee <b>{formatRupees(loan.fee_amount)}</b></span>
                  <span>Fixed total <b>{formatRupees(loan.total_repayable)}</b></span>
                  {loan.status === "overdue" && defaultCount > 0 && (
                    <span>Overdue obligation <b>{formatRupees(Number(loan.total_repayable) * (1 + penalty.percent / 100))}</b></span>
                  )}
                </div>
                <LifecycleStepper status={loan.status} />
                <div className="merchant-repayment-control">
                  <span>Repayment mode</span>
                  <div className="repayment-toggle" role="group" aria-label={`Repayment mode for ${card.headline}`}>
                    <button
                      type="button"
                      className={loan.repayment_mode === "fixed_emi" ? "repayment-toggle-active" : ""}
                      onClick={() => onRepaymentMode(loan, "fixed_emi")}
                      disabled={busy === `mode-${loan.id}`}
                      aria-pressed={loan.repayment_mode === "fixed_emi"}
                    >
                      Fixed Daily EMI
                    </button>
                    <button
                      type="button"
                      className={loan.repayment_mode === "sales_linked" ? "repayment-toggle-active" : ""}
                      onClick={() => onRepaymentMode(loan, "sales_linked")}
                      disabled={busy === `mode-${loan.id}`}
                      aria-pressed={loan.repayment_mode === "sales_linked"}
                    >
                      Slow-Day Shield (10% of Daily QR)
                    </button>
                  </div>
                </div>
                {["matched", "disbursed", "repaying", "overdue"].includes(loan.status) && (
                  (() => {
                    const amountPaid = repaymentProgress[loan.id]?.amountPaid ?? 0;
                    const remaining = Math.max(0, Number(loan.total_repayable) - amountPaid);
                    const percent = Math.min(100, Math.max(0, (amountPaid / Number(loan.total_repayable)) * 100));
                    return (
                  <div className="loan-progress">
                    <div className="loan-progress-heading">
                      <b>Repayment progress</b>
                      <span>{formatRupees(amountPaid)} paid · {formatRupees(remaining)} remaining</span>
                    </div>
                    <div
                      className="loan-progress-track"
                      role="progressbar"
                      aria-label="Loan repayment progress"
                      aria-valuemin={0}
                      aria-valuemax={Number(loan.total_repayable)}
                      aria-valuenow={amountPaid}
                    >
                      <span style={{ width: `${percent}%` }} />
                    </div>
                    <small>Out of {formatRupees(loan.total_repayable)} fixed total (Principal + Agreed Fee). Recorded payments update this balance.</small>
                  </div>
                    );
                  })()
                )}
              </div>
              <VoiceControl
                playbackId={`merchant-loan-${loan.id}`}
                text={localizedRiskScript(loan, language)}
                language={language}
                className="merchant-loan-listen"
              />
            </article>
          );
        }) : (
          <div className="merchant-loan-empty">
            <Wallet size={21} />
            <b>No active loan requests yet</b>
            <span>When you request a suggested shortfall, it will appear here for lender discovery.</span>
          </div>
        )}
      </section>

      <section className="panel repayment-panel">
        <div className="repayment-heading">
          <div>
            <span className="section-kicker">SLOW-DAY SHIELD</span>
            <h2>One fixed total. A pace that flexes with sales.</h2>
            <p>Daily QR repayments adapt to sales; the agreed principal and fee never change.</p>
          </div>
        </div>

        <div className="repayment-regulatory-note">
          <ShieldCheck size={18} />
          <b>Fixed debt obligation, NOT profit-sharing. Principal + Agreed Fee is fixed upfront — zero bounce fees on slow or rainy days.</b>
        </div>

        <DailyQrSimulator loans={merchantLoans} language={language} />
      </section>

      <div className="compliance-strip">
        <ShieldCheck size={17} />
        <span>Discovery only. KYC, exposure checks and T+1 escrow settlement are handled by a licensed NBFC-P2P partner.</span>
        <span className="compliance-divider" />
        <b>No pooled funds</b>
        <span className="compliance-divider" />
        <b>No guaranteed returns</b>
      </div>
    </div>
  );
}

function DailyQrSimulator({
  loans,
  language,
}: {
  loans: LoanRequest[];
  language: Language;
}) {
  const [dailySales, setDailySales] = useState(300);
  const [selectedLoanId, setSelectedLoanId] = useState("auto");
  const previousLanguage = useRef(language);
  const activeLoans = loans.filter((loan) =>
    ["matched", "disbursed", "repaying", "overdue"].includes(loan.status),
  );
  const selectedLoan = selectedLoanId === "example"
    ? undefined
    : activeLoans.find((loan) => loan.id === selectedLoanId) ?? activeLoans[0];
  const principal = selectedLoan ? Number(selectedLoan.requested_amount) : 1000;
  const fee = selectedLoan ? Number(selectedLoan.fee_amount) : 100;
  const fixedTotal = selectedLoan ? Number(selectedLoan.total_repayable) : 1100;
  const fixedDailyEmi = Math.min(fixedTotal, Math.round(fixedTotal / (selectedLoan?.tenure_days ?? 10)));
  const salesLinkedDeduction = Math.min(dailySales * 0.1, fixedTotal);
  const salesLinkedRemaining = fixedTotal - salesLinkedDeduction;
  const fixedRemaining = Math.max(0, fixedTotal - fixedDailyEmi);
  const salesBadge = salesLinkedRemaining === 0
    ? "Closes early — capped at total"
    : salesLinkedDeduction < fixedDailyEmi
      ? "Zero bounce fee"
      : dailySales === 10_000 && fixedTotal === 1100
        ? `${formatRupees(salesLinkedRemaining)} left for Day 2`
      : "Remaining balance carried forward";
  const voiceScript = localizedShieldScript(principal, fee, fixedTotal, dailySales, language);

  useEffect(() => {
    if (previousLanguage.current === language) return;
    previousLanguage.current = language;
    speak(voiceScript, language, "slow-day-shield");
  }, [language]);

  return (
    <div className="daily-qr-simulator">
      <div className="simulator-heading">
        <div>
          <h3>Daily QR Sales Simulator</h3>
          <p>Preview one day's repayment against the fixed amount owed.</p>
        </div>
        <label className="simulator-loan-select">
          <span>Preview for</span>
          <select value={selectedLoanId} onChange={(event) => setSelectedLoanId(event.target.value)}>
            <option value="auto">
              {activeLoans.length > 0
                ? `Active loan${activeLoans.length === 1 ? "" : " (first)"}`
                : "Pitch-deck example (no active loan)"}
            </option>
            {activeLoans.map((loan) => (
              <option value={loan.id} key={loan.id}>
                {mockRiskCard(loan).headline} · {formatRupees(loan.total_repayable)}
              </option>
            ))}
            <option value="example">Pitch-deck example · {formatRupees(1100)}</option>
          </select>
        </label>
      </div>
      <div className="simulator-fixed-total">
        <span>Fixed total preview</span>
        <b>{formatRupees(principal)} principal + {formatRupees(fee)} fee = {formatRupees(fixedTotal)}</b>
      </div>
      <div className="sales-slider">
        <div className="sales-slider-label">
          <label htmlFor="daily-qr-sales">Daily QR Sales</label>
          <output htmlFor="daily-qr-sales">{formatRupees(dailySales)}</output>
        </div>
        <input
          id="daily-qr-sales"
          type="range"
          min="0"
          max="15000"
          step="100"
          value={dailySales}
          onChange={(event) => setDailySales(Number(event.target.value))}
        />
        <div className="sales-slider-bounds"><span>₹0</span><span>₹15,000</span></div>
        <div className="sales-presets" aria-label="Daily QR sales presets">
          <button type="button" className={dailySales === 300 ? "sales-preset-active" : ""} onClick={() => setDailySales(300)}>
            <b>Slow / Rainy Day</b><span>₹300</span>
          </button>
          <button type="button" className={dailySales === 10_000 ? "sales-preset-active" : ""} onClick={() => setDailySales(10_000)}>
            <b>Strong Day</b><span>₹10,000</span>
          </button>
          <button type="button" className={dailySales >= 11_000 ? "sales-preset-active" : ""} onClick={() => setDailySales(11_000)}>
            <b>Huge Day</b><span>₹11,000+</span>
          </button>
        </div>
      </div>
      <div className="simulator-comparison">
        <article className="simulator-result simulator-result-fixed">
          <div className="simulator-result-title"><h4>Fixed Daily EMI</h4><span>Same amount each day</span></div>
          <dl>
            <div><dt>Today's EMI</dt><dd>{formatRupees(fixedDailyEmi)}</dd></div>
            <div><dt>Balance after payment</dt><dd>{formatRupees(fixedRemaining)}</dd></div>
          </dl>
          <span className={`simulator-outcome ${dailySales < fixedDailyEmi ? "simulator-outcome-risk" : ""}`}>
            {dailySales < fixedDailyEmi ? "Bounce-fee risk — sales below EMI" : "EMI due regardless of sales"}
          </span>
        </article>
        <article className="simulator-result simulator-result-shield">
          <div className="simulator-result-title"><h4>Slow-Day Shield (10% QR)</h4><span>Sales-linked, balance-capped</span></div>
          <dl>
            <div><dt>Deducted today</dt><dd>{formatRupees(salesLinkedDeduction)}</dd></div>
            <div><dt>Remaining balance</dt><dd>{formatRupees(salesLinkedRemaining)}</dd></div>
          </dl>
          <span className="simulator-outcome">{salesBadge}</span>
        </article>
      </div>
      <p className="simulator-cap-formula"><ShieldCheck size={15} /> Daily Deduction = min(0.10 × Daily QR, Remaining Balance) — no over-deduction.</p>
      <p className="voice-script">{voiceScript}</p>
      <VoiceControl playbackId="slow-day-shield" text={voiceScript} language={language} className="simulator-listen" />
    </div>
  );
}

function LenderView({
  loans,
  borrowerById,
  metrics,
  merchantId,
  activeConsent,
  busy,
  questions,
  answers,
  qaGrounding,
  source,
  language,
  onQuestionChange,
  onAsk,
  onPledge,
  accountEmail,
  defaultCounts,
  panKycs,
}: {
  loans: LoanRequest[];
  borrowerById: Map<string, DemoUser>;
  metrics: MerchantMetrics | null;
  merchantId: string;
  activeConsent: boolean;
  busy: BusyAction;
  questions: Record<string, string>;
  answers: Record<string, string>;
  qaGrounding: Record<string, QAGrounding>;
  source: DataSource;
  language: Language;
  onQuestionChange: (loanId: string, value: string) => void;
  onAsk: (loan: LoanRequest, question: string) => void;
  onPledge: (loan: LoanRequest) => Promise<boolean>;
  accountEmail: string;
  defaultCounts: Record<string, number>;
  panKycs: Record<string, PanKyc>;
}) {
  const [tierFilter, setTierFilter] = useState<"all" | "A" | "B" | "C">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | LoanStatus>("all");
  const [sortBy, setSortBy] = useState<"risk" | "fee" | "amount">("risk");
  const [selectedLoan, setSelectedLoan] = useState<LoanRequest | null>(null);
  const [regulatoryConfirmed, setRegulatoryConfirmed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pledgeOtpOpen, setPledgeOtpOpen] = useState(false);
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!confirming) setSelectedLoan(null);
      setPledgeOtpOpen(false);
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [confirming]);
  const visibleLoans = [...loans]
    .filter((loan) => tierFilter === "all" || loan.risk_tier === tierFilter)
    .filter((loan) => statusFilter === "all" || loan.status === statusFilter)
    .sort((left, right) => {
      if (sortBy === "fee") return Number(right.fee_amount) - Number(left.fee_amount);
      if (sortBy === "amount") return Number(left.requested_amount) - Number(right.requested_amount);
      return Number(left.risk_score) - Number(right.risk_score);
    });

  async function confirmPledge(): Promise<void> {
    if (!selectedLoan || !regulatoryConfirmed) return;
    if (!isOtpVerified("pledge", accountEmail)) {
      setPledgeOtpOpen(true);
      return;
    }
    setConfirming(true);
    try {
      if (await onPledge(selectedLoan)) {
        setSelectedLoan(null);
        setRegulatoryConfirmed(false);
      }
    } finally {
      setConfirming(false);
    }
  }

  return (
    <div className="view-stack">
      <section className="lender-hero">
        <div className="lender-hero-icon"><Landmark size={23} /></div>
        <div className="flex-1">
          <span className="section-kicker">INDIVIDUAL P2P DISCOVERY</span>
          <h2>Meet the borrowers behind the opportunity.</h2>
          <p>Review aggregated risk cards and choose individual requests. Raw transaction rows and customer identifiers are never shown.</p>
        </div>
        <div className="lender-stat"><b>{loans.length}</b><span>requests to review</span></div>
      </section>

      <div className="lender-compliance">
        <ShieldCheck size={18} />
        <p>Individual borrower selection only · No pooled funds · No guaranteed returns · Raw UPI IDs and customer lists are never exposed.</p>
        <span>PARTNER ROUTE</span>
      </div>

      <section className="loan-filters" aria-label="Filter and sort borrower requests">
        <div className="filter-group">
          <span>Tier</span>
          {(["all", "A", "B", "C"] as const).map((tier) => (
            <button type="button" className={tierFilter === tier ? "filter-pill filter-pill-active" : "filter-pill"} key={tier} onClick={() => setTierFilter(tier)}>
              {tier === "all" ? "All" : `Tier ${tier}`}
            </button>
          ))}
        </div>
        <div className="filter-group">
          <span>Status</span>
          {(["all", "open", "matched", "repaying", "repaid", "overdue"] as const).map((status) => (
            <button type="button" className={statusFilter === status ? "filter-pill filter-pill-active" : "filter-pill"} key={status} onClick={() => setStatusFilter(status)}>
              {status === "all" ? "All" : status[0].toUpperCase() + status.slice(1)}
            </button>
          ))}
        </div>
        <label className="loan-sort">
          <span>Sort by</span>
          <select value={sortBy} onChange={(event) => setSortBy(event.target.value as typeof sortBy)}>
            <option value="risk">Lowest Risk Score</option>
            <option value="fee">Highest Fixed Return (Fee)</option>
            <option value="amount">Smallest Amount</option>
          </select>
        </label>
      </section>

      <section className="loan-card-grid">
        {visibleLoans.map((loan) => {
          const borrower = borrowerById.get(loan.borrower_id);
          const borrowerDefaultCount = defaultCounts[loan.borrower_id] ?? 0;
          const borrowerPenalty = penaltyForCount(borrowerDefaultCount);
          const borrowerPanKyc = panKycs[loan.borrower_id] ?? null;
          const isPrimary = borrower?.id === merchantId;
          const card = mockRiskCard(loan);
          const canAsk = source === "live" || (isPrimary && activeConsent && metrics !== null);
          const question = questions[loan.id] ?? "";
          const loadingQuestion = busy === `qa-${loan.id}`;
          const loadingStatus = busy === `loan-${loan.id}`;

          if (isPrimary && !activeConsent) {
            return (
              <article className="loan-card consent-hidden-card" key={loan.id}>
                <div className="consent-hidden-message">
                  <LockKeyhole size={21} />
                  <div>
                    <b>Consent Revoked — Hidden under DPDP Act</b>
                    <span>This borrower’s Risk Card and cash-flow metrics are hidden until consent is granted again.</span>
                  </div>
                </div>
              </article>
            );
          }

          return (
            <article className="loan-card" key={loan.id}>
              <div className="loan-card-top">
                <div className="borrower-avatar">M</div>
                <div className="min-w-0 flex-1">
                  <p className="loan-borrower-name">Anonymized merchant</p>
                  <p className="loan-borrower-caption">
                    <BadgeCheck size={12} /> Tier {borrower?.trust_tier ?? "—"} merchant
                  </p>
                  {borrowerPanKyc && <p className="kyc-trust-pill"><ShieldCheck size={11} /> KYC Verified</p>}
                  <span className={`penalty-badge penalty-${borrowerPenalty.tone}`}>{borrowerPenalty.label}</span>
                </div>
                <RiskTier tier={loan.risk_tier} />
              </div>

              <div className="risk-card-body">
                <div className="risk-headline-row">
                  <h3>{card.headline}</h3>
                  <span className="risk-score">Risk {Number(loan.risk_score).toFixed(0)}</span>
                </div>
                <p className="risk-summary">{card.summary}</p>
                <p className="risk-voice-script">{localizedRiskScript(loan, language)}</p>
                <ul className="risk-strengths">
                  {card.strengths.map((strength) => (
                    <li key={strength}><Check size={13} />{strength}</li>
                  ))}
                </ul>
                <div className="risk-watchout"><Info size={14} /><span>{card.watchout}</span></div>
              </div>

              <LifecycleStepper status={loan.status} />

              <div className="loan-metrics-row">
                <div>
                  <span>Consistency</span>
                  <b>{isPrimary && metrics && activeConsent ? formatPercent(metrics.consistencyScore) : "Not shared"}</b>
                </div>
                <div>
                  <span>Unique payers · SHA-256 verified</span>
                  <b>{isPrimary && metrics && activeConsent ? metrics.uniquePayerCount : "Not shared"}</b>
                </div>
                <div>
                  <span>DPDP Consent</span>
                  <b className={isPrimary && activeConsent ? "trust-consent-active" : "trust-consent-private"}>
                    {isPrimary && activeConsent ? "Active" : "Not shared"}
                  </b>
                </div>
              </div>

              <div className="loan-amount-line">
                <div><span>Principal</span><b>{formatRupees(loan.requested_amount)}</b></div>
                <div><span>Agreed fee</span><b>{formatRupees(loan.fee_amount)}</b></div>
                <div><span>Fixed total repayable</span><b>{formatRupees(loan.total_repayable)}</b></div>
                <div><span>Tenure</span><b>{loan.tenure_days ? `${loan.tenure_days} days` : "Flexible"}</b></div>
                <div><span>Mode</span><b>{loan.repayment_mode === "sales_linked" ? "10% Sales-Linked" : "Fixed EMI"}</b></div>
              </div>

              <div className="loan-status-row">
                <StatusBadge status={loan.status} />
                {loan.status === "open" ? (
                  <button
                    className="button button-primary button-small"
                    onClick={() => {
                      setSelectedLoan(loan);
                      setRegulatoryConfirmed(false);
                    }}
                    disabled={loadingStatus || borrowerDefaultCount >= 4}
                  >
                    <Handshake size={14} />
                    {borrowerDefaultCount >= 4 ? "Blocked — No New Loans" : "Pledge to This Borrower"}
                  </button>
                ) : (
                  <span className="terminal-label">{loan.status === "overdue" ? "Needs attention" : "Pledged / unavailable"}</span>
                )}
              </div>

              <div className="qa-section">
                <div className="qa-title">
                  <MessageCircle size={15} />
                  <b>Ask What-If AI</b>
                  <span className="qa-grounding-badge">Grounded in Aggregated Metrics · No Hallucinated Forecasts</span>
                </div>
                <div className="question-chips">
                  {QUESTION_STARTERS.map((starter) => (
                    <button
                      type="button"
                      key={starter}
                      disabled={!canAsk || loadingQuestion}
                      onClick={() => {
                        onQuestionChange(loan.id, starter);
                        onAsk(loan, starter);
                      }}
                    >
                      {starter}
                    </button>
                  ))}
                </div>
                <form
                  className="qa-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (question.trim()) onAsk(loan, question.trim());
                  }}
                >
                  <input
                    value={question}
                    onChange={(event) => onQuestionChange(loan.id, event.target.value)}
                    placeholder="Ask about this borrower's aggregated metrics…"
                    aria-label="Ask a question about this anonymized borrower"
                  />
                  <button
                    className="qa-submit"
                    type="submit"
                    disabled={!question.trim() || loadingQuestion || !canAsk}
                    title={!canAsk ? "Consent-based metrics are not available for this borrower." : "Ask question"}
                  >
                    {loadingQuestion ? <RefreshCw size={14} className="animate-spin" /> : <>Ask <ArrowRight size={14} /></>}
                  </button>
                </form>
                {answers[loan.id] && (
                  <>
                    <div className="qa-answer">
                      <Sparkles size={14} />
                      <p>{answers[loan.id]}</p>
                      <VoiceControl
                        playbackId={`qa-${loan.id}`}
                        text={answers[loan.id]}
                        language={language}
                        className="qa-answer-voice"
                      />
                    </div>
                    {qaGrounding[loan.id] && (
                      <details className="qa-json-toggle">
                        <summary>{qaGrounding[loan.id].sentToLlm ? "View JSON Sent to LLM" : "View Local Grounding JSON"}</summary>
                        <pre>{qaGrounding[loan.id].json}</pre>
                      </details>
                    )}
                  </>
                )}
                {!canAsk && (
                  <p className="qa-consent-note"><LockKeyhole size={12} /> Only consented merchant metrics can be used for Q&amp;A.</p>
                )}
              </div>

              <div className="risk-card-listen">
                <VoiceControl
                  playbackId={`risk-${loan.id}`}
                  text={localizedRiskScript(loan, language)}
                  language={language}
                  label="Listen to risk card"
                />
                <span><Clock3 size={12} /> Added {formatDate(loan.created_at)}</span>
              </div>
            </article>
          );
        })}
      </section>
      {visibleLoans.length === 0 && (
        <div className="pledged-empty"><Info size={20} /><b>No requests match these filters</b><span>Adjust the tier or status filters to see more borrowers.</span></div>
      )}
      {selectedLoan && (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !confirming) setSelectedLoan(null);
        }}>
          <section className="pledge-modal" role="dialog" aria-modal="true" aria-labelledby="pledge-modal-title">
            <button className="modal-close" type="button" aria-label="Close confirmation" onClick={() => setSelectedLoan(null)} disabled={confirming}><X size={17} /></button>
            <span className="section-kicker">INDIVIDUAL P2P COMMITMENT</span>
            <h2 id="pledge-modal-title">Confirm this borrower pledge</h2>
            <p className="pledge-modal-borrower">Anonymized merchant · Tier {selectedLoan.risk_tier}</p>
            <div className="pledge-economics">
              <div><span>Principal</span><b>{formatRupees(selectedLoan.requested_amount)}</b></div>
              <div><span>Agreed fee</span><b>{formatRupees(selectedLoan.fee_amount)}</b></div>
              <div><span>Fixed total</span><b>{formatRupees(selectedLoan.total_repayable)}</b></div>
            </div>
            <div className="pledge-repayment-note"><ShieldCheck size={16} /><span>Repayment model: 10% of Daily QR, zero bounce fees — NOT profit-sharing.</span></div>
            <label className="pledge-regulatory-check">
              <input type="checkbox" checked={regulatoryConfirmed} onChange={(event) => setRegulatoryConfirmed(event.target.checked)} />
              <span>I understand this is an individual P2P loan via a licensed NBFC-P2P partner (KYC &amp; T+1 escrow). Returns are not guaranteed.</span>
            </label>
            <div className="pledge-modal-actions">
              <button className="button button-outline" type="button" onClick={() => setSelectedLoan(null)} disabled={confirming}>Cancel</button>
              <button className="button button-primary" type="button" onClick={() => void confirmPledge()} disabled={!regulatoryConfirmed || confirming}>
                {confirming ? <RefreshCw size={15} className="animate-spin" /> : <Handshake size={15} />}
                Confirm pledge
              </button>
            </div>
          </section>
        </div>
      )}
      {pledgeOtpOpen && (
        <OtpModal
          action="pledge"
          accountEmail={accountEmail}
          title="Verify loan pledge"
          description="Confirm the individual P2P pledge with the 6-digit OTP."
          onCancel={() => setPledgeOtpOpen(false)}
          onVerified={() => {
            setPledgeOtpOpen(false);
            void confirmPledge();
          }}
        />
      )}
    </div>
  );
}

function PledgedLoansView({
  loans,
  pledgedLoanIds,
  busy,
  repaymentProgress,
  onStatus,
  onRepayment,
}: {
  loans: LoanRequest[];
  pledgedLoanIds: string[];
  busy: BusyAction;
  repaymentProgress: Record<string, RepaymentProgress>;
  onStatus: (loan: LoanRequest, status: LoanStatus) => void;
  onRepayment: (loan: LoanRequest, mode: "partial" | "repaid") => void;
}) {
  const pledged = loans.filter((loan) => pledgedLoanIds.includes(loan.id));
  const totalPledged = pledged.reduce((sum, loan) => sum + Number(loan.requested_amount), 0);
  const activeCount = pledged.filter((loan) =>
    loan.status === "matched" || loan.status === "disbursed" || loan.status === "repaying" || loan.status === "overdue",
  ).length;
  const expectedTotal = pledged.reduce((sum, loan) => sum + Number(loan.total_repayable), 0);
  const repaidCount = pledged.filter((loan) => loan.status === "repaid").length;

  return (
    <div className="view-stack">
      <section className="pledged-summary">
        <div>
          <span className="section-kicker">INDIVIDUAL COMMITMENTS</span>
          <h2>My Pledged Loans</h2>
          <p>Track only the individual borrower requests you selected.</p>
        </div>
        <div className="pledged-kpi-grid">
          <div className="pledged-kpi-card"><b>{formatRupees(totalPledged)}</b><span>Total Pledged</span></div>
          <div className="pledged-kpi-card"><b>{activeCount}</b><span>Active / Repaying</span></div>
          <div className="pledged-kpi-card"><b>{formatRupees(expectedTotal)}</b><span>Expected Fixed Total · Not guaranteed</span></div>
          <div className="pledged-kpi-card"><b>{repaidCount}</b><span>Fully Repaid</span></div>
        </div>
      </section>

      {pledged.length ? (
        <section className="pledged-loan-list" aria-label="Pledged loan requests">
          {pledged.map((loan) => {
            const nextStatus = STATUS_FLOW[loan.status];
            const loading = busy === `loan-${loan.id}`;
            const paid = repaymentProgress[loan.id]?.amountPaid ?? 0;
            const remaining = Math.max(0, Number(loan.total_repayable) - paid);
            const percent = Math.min(100, (paid / Number(loan.total_repayable)) * 100);
            return (
              <article className="pledged-loan-row" key={loan.id}>
                <div className="pledged-borrower-avatar">M</div>
                <div className="pledged-loan-details">
                  <div className="pledged-loan-heading">
                    <h3>Anonymized merchant</h3>
                    <RiskTier tier={loan.risk_tier} />
                    <StatusBadge status={loan.status} />
                  </div>
                  <p>{mockRiskCard(loan).headline} · Fixed total {formatRupees(loan.total_repayable)}</p>
                  <span>Principal {formatRupees(loan.requested_amount)} <i /> Agreed fee {formatRupees(loan.fee_amount)}</span>
                  <LifecycleStepper status={loan.status} />
                  {["matched", "disbursed", "repaying", "overdue"].includes(loan.status) && (
                    <div className="loan-progress">
                      <div className="loan-progress-heading">
                        <b>Repayment progress</b>
                        <span>{formatRupees(paid)} paid · {formatRupees(remaining)} remaining</span>
                      </div>
                      <div className="loan-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={Number(loan.total_repayable)} aria-valuenow={paid}>
                        <span style={{ width: `${percent}%` }} />
                      </div>
                    </div>
                  )}
                </div>
                <div className="pledged-actions">
                  {nextStatus ? (
                    <button className="button button-outline button-small" disabled={loading} onClick={() => onStatus(loan, nextStatus)}>
                      {loading ? <RefreshCw size={14} className="animate-spin" /> : <ArrowRight size={14} />}
                      {nextStatus === "disbursed" ? "Mark Disbursed (T+1 Escrow)" : "Start Repaying"}
                    </button>
                  ) : loan.status === "repaying" ? (
                    <>
                      <button className="button button-outline button-small" disabled={busy === `repayment-${loan.id}`} onClick={() => onRepayment(loan, "partial")}>Record Partial Payment (10% QR)</button>
                      <button className="button button-outline button-small" disabled={busy === `repayment-${loan.id}`} onClick={() => onRepayment(loan, "repaid")}>Mark Repaid</button>
                      <button className="button button-danger button-small" disabled={loading} onClick={() => onStatus(loan, "overdue")}>Mark Overdue</button>
                    </>
                  ) : (
                    <span className="terminal-label"><CheckCircle2 size={14} /> {loan.status === "overdue" ? "Needs attention" : "Lifecycle complete"}</span>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      ) : (
        <div className="pledged-empty">
          <Handshake size={23} />
          <b>No pledged loans yet</b>
          <span>Browse individual borrower requests and pledge to a borrower to track it here.</span>
        </div>
      )}

      <div className="lender-compliance">
        <ShieldCheck size={18} />
        <p><b>Individual borrower selection only.</b> No pooled funds or guaranteed returns. KYC and T+1 escrow are handled by a licensed NBFC-P2P partner.</p>
        <span>PARTNER ROUTE</span>
      </div>
    </div>
  );
}

function RiskTier({ tier }: { tier: "A" | "B" | "C" }) {
  return <span className={`risk-tier risk-tier-${tier.toLowerCase()}`}>Tier {tier}</span>;
}

function StatusBadge({ status }: { status: LoanStatus }) {
  return (
    <span className={`status-badge status-${status}`}>
      <i /> {status}
    </span>
  );
}

function LifecycleStepper({ status }: { status: LoanStatus }) {
  const stages: { id: LoanStatus; label: string }[] = [
    { id: "open", label: "Open" },
    { id: "matched", label: "Matched" },
    { id: "disbursed", label: "Disbursed" },
    { id: "repaying", label: "Repaying" },
    { id: "repaid", label: "Repaid" },
  ];
  const activeIndex = status === "overdue"
    ? stages.findIndex((stage) => stage.id === "repaying")
    : stages.findIndex((stage) => stage.id === status);

  return (
    <div className={`lifecycle-stepper ${status === "overdue" ? "lifecycle-overdue" : ""}`} aria-label={`Loan lifecycle: ${status === "overdue" ? "overdue" : status}`}>
      {stages.map((stage, index) => (
        <div className={`lifecycle-step ${index < activeIndex ? "lifecycle-step-done" : ""} ${index === activeIndex ? "lifecycle-step-current" : ""}`} key={stage.id}>
          <i>{index < activeIndex ? <Check size={9} /> : index + 1}</i>
          <span>{stage.label}</span>
          {index < stages.length - 1 && <b aria-hidden="true" />}
        </div>
      ))}
      {status === "overdue" && <span className="lifecycle-overdue-badge">Overdue</span>}
    </div>
  );
}

function ConsentView({
  consents,
  active,
  busy,
  panKyc,
  accountEmail,
  onPanVerified,
  onToggle,
}: {
  consents: ConsentRecord[];
  active: boolean;
  busy: boolean;
  panKyc: PanKyc | null;
  accountEmail: string;
  onPanVerified: (kyc: PanKyc) => void;
  onToggle: (revoking: boolean) => void;
}) {
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [pan, setPan] = useState("");
  const [panError, setPanError] = useState("");
  const [panOtpOpen, setPanOtpOpen] = useState(false);
  const auditEvents = consents
    .flatMap((record) => [
      {
        id: `${record.id}:grant`,
        action: "CONSENT_GRANTED",
        timestamp: record.granted_at,
        status: record.revoked_at ? "Revoked" : "Active",
        scope: "Aggregated QR Metrics · 3-Party Disclosure",
      },
      ...(record.revoked_at
        ? [{
            id: `${record.id}:revoke`,
            action: "CONSENT_REVOKED",
            timestamp: record.revoked_at,
            status: "Revoked",
            scope: "Aggregated QR Metrics · 3-Party Disclosure",
          }]
        : []),
    ])
    .sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp));

  function exportAuditLog(): void {
    const exportRows = auditEvents.map((event) => ({
      timestamp: event.timestamp,
      timestamp_ist: formatAuditTimestamp(event.timestamp),
      action: event.action,
      scope: event.scope,
      status: event.status,
    }));
    const blob = new Blob([JSON.stringify(exportRows, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "paytm-setu-consent-audit.json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function submitPan(): void {
    const normalizedPan = pan.trim().toUpperCase();
    if (!PAN_REGEX.test(normalizedPan)) {
      setPanError("Enter a valid Indian PAN: 5 letters, 4 digits, 1 letter.");
      return;
    }
    setPanError("");
    if (!isOtpVerified("pan", accountEmail)) {
      setPanOtpOpen(true);
      return;
    }
    void completePanVerification(normalizedPan);
  }

  async function completePanVerification(normalizedPan: string): Promise<void> {
    onPanVerified({
      maskedPan: maskPan(normalizedPan),
      panHash: await hashPan(normalizedPan),
      verifiedAt: new Date().toISOString(),
    });
    setPan("");
  }

  return (
    <div className="view-stack">
      <section className="consent-hero">
        <div className="consent-hero-icon"><ShieldCheck size={24} /></div>
        <div className="flex-1">
          <span className="section-kicker">YOUR DATA. YOUR CHOICE.</span>
          <h2>DPDP Consent &amp; Transparency Center</h2>
          <p>Review exactly what is used, who receives it, and when your consent changed.</p>
        </div>
        <div className={`consent-status-large ${active ? "is-active" : "is-revoked"}`}>
          {active ? <CheckCircle2 size={15} /> : <LockKeyhole size={15} />}
          {active ? "Active" : "Revoked"}
        </div>
      </section>

      <section className="panel kyc-profile-card">
        <div className="section-heading-simple">
          <div className="section-icon icon-green"><ShieldCheck size={18} /></div>
          <div>
            <span className="section-kicker">KYC &amp; PAN VERIFICATION</span>
            <h3>{panKyc ? "PAN Verified" : "Verify your PAN"}</h3>
          </div>
        </div>
        {panKyc ? (
          <div className="kyc-profile-success">
            <span className="verified-badge"><BadgeCheck size={13} /> PAN Verified</span>
            <code>{panKyc.maskedPan}</code>
            <small>SHA-256: {panKyc.panHash.slice(0, 16)}…</small>
            <p>Verified via licensed NBFC-P2P KYC partner · Full PAN never shown to lenders.</p>
          </div>
        ) : (
          <div className="kyc-profile-form">
            <label>
              <span>PAN Card number</span>
              <input
                value={pan}
                onChange={(event) => {
                  setPan(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10));
                  setPanError("");
                }}
                placeholder="ABCDE1234F"
                maxLength={10}
                autoComplete="off"
              />
            </label>
            <button type="button" className="button button-primary button-small" onClick={submitPan}>
              <ShieldCheck size={14} /> Submit &amp; Verify PAN
            </button>
            {panError && <div className="otp-error" role="alert">{panError}</div>}
          </div>
        )}
      </section>

      {panOtpOpen && (
        <OtpModal
          action="pan"
          accountEmail={accountEmail}
          title="Verify PAN submission"
          description="Confirm PAN submission with a 6-digit OTP. Only a masked PAN and SHA-256 hash are retained."
          onCancel={() => setPanOtpOpen(false)}
          onVerified={() => {
            setPanOtpOpen(false);
            void completePanVerification(pan.trim().toUpperCase());
          }}
        />
      )}

      <div className="consent-grid">
        <section className="panel consent-detail">
          <div className="section-heading-simple">
            <div className="section-icon icon-blue"><EyeIcon /></div>
            <div><span className="section-kicker">TRANSPARENCY</span><h3>What Is Shared vs. What Is Never Shared</h3></div>
          </div>
          <p className="consent-intro">
            Only consented, aggregated QR cash-flow metrics are used to explain a credit request.
          </p>
          <div className="consent-data-table-wrap">
            <table className="consent-data-table">
              <thead>
                <tr><th>Shared · Aggregated Only</th><th>Never Shared</th></tr>
              </thead>
              <tbody>
                {[
                  ["30-day QR avg", "Customer names"],
                  ["Consistency %", "Phone numbers"],
                  ["Unique-Payer Ratio", "Raw UPI IDs"],
                  ["Net Surplus", "Row-level transaction logs"],
                  ["Safe Loan Cap", "—"],
                ].map(([shared, blocked]) => (
                  <tr key={shared}>
                    <td><CheckCircle2 size={13} />{shared}</td>
                    <td><LockKeyhole size={13} />{blocked}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="zero-pii-badge"><ShieldCheck size={15} /><b>Zero-PII Hashing</b><span>Payer identity: Only SHA-256 <code>counterparty_hash</code> stored · No names, phones, or UPI IDs exposed.</span></div>
          <div className="consent-scope">
            <span>CONSENT SCOPE</span>
            <code>{CONSENT_SCOPE}</code>
          </div>
        </section>

        <section className="panel parties-panel">
          <div className="section-heading-simple">
            <div className="section-icon icon-green"><Users size={18} /></div>
            <div><span className="section-kicker">EXACTLY 3 PARTIES</span><h3>Who receives the data</h3></div>
          </div>
          <div className="party-list">
            <PartyItem number="01" title="Paytm Setu AI Risk Engine" detail="Receives aggregated metrics only; never raw UPI IDs, names, or phone numbers." icon={<Activity size={17} />} />
            <PartyItem number="02" title="Licensed NBFC-P2P Partner" detail="Handles KYC, exposure caps, lending, and T+1 escrow settlement." icon={<Landmark size={17} />} />
            <PartyItem number="03" title="Individual Lenders" detail="View only the anonymized AI Risk Card summary; no customer lists or raw rows." icon={<Handshake size={17} />} />
          </div>
          <div className="party-compliance"><Shield size={15} /> No pooled funds. No guaranteed returns.</div>
        </section>
      </div>

      <section className="panel consent-audit-panel">
        <div className="audit-heading">
          <div className="section-heading-simple">
            <div className="section-icon icon-amber"><Clock3 size={18} /></div>
            <div><span className="section-kicker">AUDIT TRAIL</span><h3>Consent history</h3></div>
          </div>
          <div className="audit-heading-actions">
            <button className="button button-outline button-small" onClick={exportAuditLog} disabled={auditEvents.length === 0}>
              <ArrowDownRight size={14} /> Export Audit Log (JSON)
            </button>
            <button
              className={`button ${active ? "button-danger" : "button-primary"}`}
              onClick={active ? () => setConfirmRevoke(true) : () => onToggle(false)}
              disabled={busy}
            >
              {busy ? <RefreshCw className="animate-spin" size={15} /> : active ? <LockKeyhole size={15} /> : <Check size={15} />}
              {active ? "Revoke Consent" : "Grant Consent"}
            </button>
          </div>
        </div>
        <p className="audit-subtitle">
          {active
            ? "Consent is active for aggregated QR metrics. Revocation hides the Risk Card and pauses proactive nudges immediately."
            : "Consent is revoked. No new cash-flow data is being fetched for future loan offers."}
        </p>
        {auditEvents.length > 0 ? (
          <div className="audit-table-wrap">
            <table className="consent-audit-table">
              <thead><tr><th>Timestamp · IST</th><th>Action</th><th>Scope</th><th>Status</th></tr></thead>
              <tbody>
                {auditEvents.map((event) => (
                  <tr key={event.id}>
                    <td>{formatAuditTimestamp(event.timestamp)}</td>
                    <td><code>{event.action}</code></td>
                    <td>{event.scope}</td>
                    <td><span className={`audit-state ${event.status === "Revoked" ? "audit-state-revoked" : ""}`}>{event.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="audit-empty"><Clock3 size={17} /> No consent events recorded yet.</div>
        )}
      </section>

      <div className="consent-footer-note">
        <Info size={15} />
        Consent is purpose-specific and can be withdrawn at any time. Existing loan records and lender obligations are not erased by revocation.
      </div>

      {confirmRevoke && (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) setConfirmRevoke(false);
        }}>
          <section className="consent-revoke-modal" role="dialog" aria-modal="true" aria-labelledby="consent-revoke-title">
            <span className="section-kicker">DPDP CONSENT</span>
            <h2 id="consent-revoke-title">Revoke aggregated metrics consent?</h2>
            <p>Your Risk Card will be hidden from lenders, and proactive Moment-of-Need nudges will pause immediately. You can grant consent again later.</p>
            <div className="pledge-modal-actions">
              <button className="button button-outline" type="button" onClick={() => setConfirmRevoke(false)} disabled={busy}>Keep Consent</button>
              <button
                className="button button-danger"
                type="button"
                onClick={() => {
                  setConfirmRevoke(false);
                  onToggle(true);
                }}
                disabled={busy}
              >
                {busy ? <RefreshCw size={15} className="animate-spin" /> : <LockKeyhole size={15} />}
                Revoke Consent
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function EyeIcon() {
  return <Info size={18} />;
}

function PartyItem({
  number,
  title,
  detail,
  icon,
}: {
  number: string;
  title: string;
  detail: string;
  icon: ReactNode;
}) {
  return (
    <div className="party-item">
      <span className="party-number">{number}</span>
      <span className="party-icon">{icon}</span>
      <div><b>{title}</b><span>{detail}</span></div>
      <ArrowRight className="party-arrow" size={15} />
    </div>
  );
}

export default App;
