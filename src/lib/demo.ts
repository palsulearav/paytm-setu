import type {
  CashflowEntry,
  ConsentRecord,
  DemoUser,
  LoanRequest,
} from "./types";

export const DEMO_MERCHANT_ID = "10000000-0000-0000-0000-000000000001";
export const DEMO_LENDER_ID = "10000000-0000-0000-0000-000000000003";
export const CONSENT_SCOPE = "qr_cashflow_aggregated_summary";
export const SUPPLIER_HASH =
  "67a68768183b39b12ef162e51834cebc3418d8023f6b73910194a3935fb0dda7";

export const DEMO_MERCHANT: DemoUser = {
  id: DEMO_MERCHANT_ID,
  role: "merchant",
  name: "Sharma Chai & Kirana",
  upi_handle: "sharma.demo@paytm",
  trust_tier: 2,
};

export const DEMO_LENDER: DemoUser = {
  id: DEMO_LENDER_ID,
  role: "lender",
  name: "Rohan Mehta — P2P Lender",
  upi_handle: "rohan.demo@paytm",
  trust_tier: 1,
};

export const MOCK_USERS: DemoUser[] = [
  DEMO_MERCHANT,
  {
    id: "10000000-0000-0000-0000-000000000002",
    role: "merchant",
    name: "Patel Fresh Mart",
    upi_handle: "patel.demo@paytm",
    trust_tier: 2,
  },
  DEMO_LENDER,
];

export function makeMockEntries(now = new Date()): CashflowEntry[] {
  const entries: CashflowEntry[] = [];
  for (let dayOffset = 0; dayOffset < 30; dayOffset += 1) {
    const date = new Date(now);
    date.setDate(now.getDate() - (29 - dayOffset));
    date.setHours(10, 0, 0, 0);
    for (let slot = 0; slot < 6; slot += 1) {
      const occurredAt = new Date(date.getTime() + slot * 79 * 60_000);
      entries.push({
        id: `mock-sale-${dayOffset}-${slot}`,
        user_id: DEMO_MERCHANT_ID,
        amount: 300 + ((dayOffset * 37 + slot * 53) % 100),
        entry_type: "inflow",
        counterparty_hash: mockHash(((dayOffset * 6 + slot) % 45) + 1),
        category: "qr_sale",
        occurred_at: occurredAt.toISOString(),
      });
    }
  }

  const daysSinceMonday = (now.getDay() + 6) % 7;
  for (let weekOffset = 0; weekOffset < 4; weekOffset += 1) {
    const billDate = new Date(now);
    billDate.setDate(now.getDate() - daysSinceMonday - weekOffset * 7);
    billDate.setHours(12, 0, 0, 0);
    entries.push({
      id: `mock-supplier-${weekOffset}`,
      user_id: DEMO_MERCHANT_ID,
      amount: 9800 + weekOffset * 125,
      entry_type: "outflow",
      counterparty_hash: SUPPLIER_HASH,
      category: "supplier_bill",
      occurred_at: billDate.toISOString(),
    });
  }
  return entries;
}

export function makeMockLoans(now = new Date()): LoanRequest[] {
  return [
    {
      id: "40000000-0000-0000-0000-000000000001",
      borrower_id: DEMO_MERCHANT_ID,
      requested_amount: 1000,
      fee_amount: 100,
      total_repayable: 1100,
      repayment_mode: "fixed_emi",
      tenure_days: 14,
      risk_score: 18,
      risk_tier: "A",
      ai_risk_card: {
        headline: "Strong repayment profile",
        summary:
          "Stable QR inflows and recurring supplier payments support this small request.",
        strengths: [
          "Consistent daily QR sales",
          "Active cashflow consent",
        ],
        watchout: "Short cashflow history in this demo dataset.",
      },
      status: "repaying",
      created_at: now.toISOString(),
    },
    {
      id: "40000000-0000-0000-0000-000000000002",
      borrower_id: "10000000-0000-0000-0000-000000000002",
      requested_amount: 5000,
      fee_amount: 350,
      total_repayable: 5350,
      repayment_mode: "sales_linked",
      tenure_days: 30,
      risk_score: 42,
      risk_tier: "B",
      ai_risk_card: {
        headline: "Promising with moderate risk",
        summary:
          "A reasonable match for a lender comfortable with sales-linked repayment.",
        strengths: [
          "Established merchant activity",
          "Frequent small transactions",
        ],
        watchout: "Limited demo repayment history.",
      },
      status: "open",
      created_at: now.toISOString(),
    },
    {
      id: "40000000-0000-0000-0000-000000000003",
      borrower_id: DEMO_MERCHANT_ID,
      requested_amount: 10000,
      fee_amount: 700,
      total_repayable: 10700,
      repayment_mode: "fixed_emi",
      tenure_days: 60,
      risk_score: 55,
      risk_tier: "B",
      ai_risk_card: {
        headline: "Larger request needs review",
        summary:
          "Recurring sales are present, though the requested principal is higher.",
        strengths: [
          "Regular QR inflows",
          "Recurring supplier bill pattern",
        ],
        watchout: "Review affordability before matching the full amount.",
      },
      status: "open",
      created_at: now.toISOString(),
    },
  ];
}

export function makeMockConsents(now = new Date()): ConsentRecord[] {
  return [
    {
      id: "20000000-0000-0000-0000-000000000001",
      user_id: DEMO_MERCHANT_ID,
      scope: CONSENT_SCOPE,
      granted_at: new Date(now.getTime() - 12 * 24 * 60 * 60 * 1000).toISOString(),
      revoked_at: null,
    },
  ];
}

export async function makeSeededPayerHashes(): Promise<string[]> {
  return Promise.all(
    Array.from({ length: 52 }, (_, index) =>
      sha256Hex(`demo-counterparty-${String(index + 1).padStart(2, "0")}`),
    ),
  );
}

export async function makeStableUuid(value: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  ).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function mockHash(index: number): string {
  return index.toString(16).padStart(64, "0");
}
