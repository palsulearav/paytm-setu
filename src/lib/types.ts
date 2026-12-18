export type AppTab = "merchant" | "lender" | "consent";
export type Language = "en" | "hi" | "mr";
export type EntryType = "inflow" | "outflow";
export type LoanStatus =
  | "open"
  | "matched"
  | "disbursed"
  | "repaying"
  | "repaid"
  | "overdue";

export interface DemoUser {
  id: string;
  role: "merchant" | "lender";
  name: string;
  upi_handle: string;
  trust_tier: number;
  created_at?: string;
}

export interface CashflowEntry {
  id: string;
  user_id: string;
  amount: number | string;
  entry_type: EntryType;
  counterparty_hash: string;
  category: string | null;
  occurred_at: string;
}

export interface RiskCardData {
  headline: string;
  summary: string;
  strengths: string[];
  watchout: string;
}

export interface LoanRequest {
  id: string;
  borrower_id: string;
  requested_amount: number | string;
  fee_amount: number | string;
  total_repayable: number | string;
  repayment_mode: "sales_linked" | "fixed_emi";
  tenure_days: number | null;
  risk_score: number | string;
  risk_tier: "A" | "B" | "C";
  ai_risk_card: RiskCardData | null;
  status: LoanStatus;
  created_at: string;
}

export interface ConsentRecord {
  id: string;
  user_id: string;
  scope: string;
  granted_at: string;
  revoked_at: string | null;
}

export interface UpcomingBill {
  amount: number;
  predicted_date: string;
  days_until_due: number;
}

export interface MerchantMetrics {
  baselineDailyAvg: number;
  currentDailyAvg: number;
  cashflowDipPct: number | null;
  consistencyScore: number;
  uniquePayerCount: number;
  uniquePayerRatio: number;
  netSurplus: number;
  safeLoanCap: number;
  upcomingBill: UpcomingBill | null;
  currentBalance: number;
  projectedGap: number;
  suggestedLoan: number;
}
