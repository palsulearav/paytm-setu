# Paytm Setu — AI-Powered P2P Merchant Credit Discovery & Matching

> **Paytm Build for India AI Hackathon — Mumbai Edition (Finale: December 20, 2026)**  
> **Problem Statement:** **PS 3 — Credit: Grow the Book and the Segments**  
> **Team:** `bitrangers` | **Lead:** Arav Palsule (`palsulearav934@gmail.com` | `23107036@apsit.edu.in`)

---

## Overview

**Paytm Setu** turns a small merchant's **DPDP-consented digital/QR cash flows** into their collateral—shifting credit from *"apply for a loan"* to *"money is available when the need arises."*

Instead of physical collateral, manual income self-reporting, or rigid daily/monthly EMIs, Paytm Setu reads consented digital/QR inflows and recurring supplier outflows, detects cash-flow dips *before* a merchant gets stuck, and connects verified merchants directly to individual P2P lenders via a **licensed NBFC-P2P partner**.

---

## Official Problem Statement Alignment (PS 3)

1. **Credit that shows up at the right moment:** Move from *"apply for a loan"* to *"money is available when the need arises"* by detecting cash-flow dips and upcoming supplier bills automatically.
2. **Credit for the merchant and the micro-enterprise:** Merchants already show us their digital/QR cash flows. Paytm Setu builds lending discovery and repayment products they trust and keep using.

---

## Core Architecture: Two-Layer AI-Core (Zero Custom ML Training)

Paytm Setu deliberately avoids training a fragile custom ML model on synthetic data. Instead, it separates **auditable math** from **plain-language AI**:

```text
DPDP-Consented QR Cash Flows (Hashed Counterparty IDs Only)
        │
        ▼
┌────────────────────────────────────────────────────────────────┐
│ Layer 1 — Deterministic Math Engine (Supabase SQL / TypeScript)│
│ • 30-day rolling baseline (no manual income entry)             │
│ • Consistency Score & Unique-Payer Ratio (blocks fake loops)   │
│ • Net Surplus & Safe Loan Cap                                  │
│ • Recurring supplier bill & ≥15% cash-flow dip detection       │
│ • Flexible sales-linked repayment deduction math               │
└────────────────────────────────────────────────────────────────┘
        │  Compact Aggregated JSON Only (Never Raw Rows)
        ▼
┌────────────────────────────────────────────────────────────────┐
│ Layer 2 — Pre-trained LLM Engine (Supabase Edge Functions)     │
│ • Plain-language AI Risk Cards (Tier A / B / C)                │
│ • Proactive "Moment of Need" nudge cards                       │
│ • Grounded interactive Lender "What-If" Q&A (exact ₹ figures)  │
│ • Multilingual voice scripts (EN / HI / MR) → Web Speech API   │
└────────────────────────────────────────────────────────────────┘
        │
        ▼
Merchant View  │  Lender View  │  DPDP Consent & Transparency Center
```

* **Why it is AI-Core:** Removing the LLM breaks the platform's core value—plain-language Risk Cards, proactive Moment-of-Need nudges, grounded lender What-If Q&A, and multilingual voice scripts.
* **Why Layer 1 stays deterministic:** Every ₹ calculation, fraud ratio, loan cap, and repayment deduction is 100% auditable with zero hallucination.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React + TypeScript + Vite (deployed on **Vercel**) |
| **Backend & Database** | **Supabase** (PostgreSQL, Edge Functions, optional `pg_cron`) |
| **AI Layer** | Pre-trained LLM API invoked strictly server-side from Supabase Edge Functions (`temperature: 0.2`) |
| **Voice Layer (TTS)** | Browser built-in **Web Speech API (`window.speechSynthesis`)** supporting `en-IN`, `hi-IN`, `mr-IN` (zero paid voice APIs) |

---

## Database Schema (Supabase PostgreSQL — 5 Tables)

1. **`users`** — `id` (UUID, PK), `role` (`'merchant' | 'lender'`), `name`, `upi_handle`, `trust_tier`, `created_at`
2. **`dpdp_consents`** — `id` (UUID, PK), `user_id` (FK), `scope`, `granted_at`, `revoked_at` (nullable, set on one-tap Revoke Consent)
3. **`cashflow_entries`** — `id` (UUID, PK), `user_id` (FK), `amount`, `entry_type` (`'inflow' | 'outflow'`), `counterparty_hash` (SHA-256 — raw UPI IDs/phone numbers are **never** stored), `category`, `occurred_at`
4. **`loan_requests`** — `id` (UUID, PK), `borrower_id` (FK), `requested_amount` (`P`), `fee_amount` (`F`), `total_repayable` (`P + F`), `repayment_mode` (`'sales_linked' | 'fixed_emi'`), `tenure_days`, `risk_score`, `risk_tier` (`'A' | 'B' | 'C'`), `ai_risk_card` (JSONB/TEXT), `status` (`'open' → 'matched' → 'disbursed' → 'repaying' → 'repaid' | 'overdue'`), `created_at`
5. **`repayments`** — `id` (UUID, PK), `loan_id` (FK), `lender_id` (FK), `due_date`, `amount_due`, `amount_paid`, `status` (`'pending' | 'paid' | 'partial' | 'overdue'`), `created_at`

---

## The 6 Locked-In Features

1. **P2P Matching (Licensed NBFC-P2P Partner Route):**
   * Merchants view verified status, trust tier, and safe loan cap.
   * Individual lenders browse **AI Risk Cards** (never raw statements or customer identities) and explicitly pledge to specific borrowers across the lifecycle (`open` → `matched` → `disbursed` → `repaying` → `repaid` / `overdue`).
   * Discovery supports tier/status filters and risk, fee, or amount sorting; each pledge requires explicit regulatory confirmation and records its lender link and due-date schedule in `repayments`.
   * The lender portfolio exposes pledged/active/repaid totals and lifecycle actions, while the merchant loan page shows the same lifecycle stepper after refresh.
2. **Proactive "Moment of Need" Detection:**
   * Automatically flags cash-flow dips (`>= 15%`) and upcoming recurring supplier bills (1–3 days out).
   * Pops up an LLM-generated nudge card with one-tap request for the exact shortfall.
   * Includes a live **"Simulate Slow Week"** button for real-time demo triggering.
3. **Flexible Sales-Linked Repayment ("Slow-Day Shield"):**
   * Side-by-side interactive toggle comparing **Fixed Daily EMI** vs. **Sales-Linked Repayment (10% of Daily QR)**.
   * Day-by-day simulation table (slow day vs. normal day vs. huge day) showing zero bounce fees and zero over-deduction.
4. **Interactive Lender "What-If" Q&A on Risk Cards:**
   * Prompt input beneath every Risk Card with 3 starter chips:
     * *"What if weekend sales drop 20%?"*
     * *"Is the Safe Loan Cap conservative enough?"*
     * *"How does Slow-Day Shield protect repayment?"*
   * Grounded strictly in that merchant's aggregated metrics (2–3 sentences, exact ₹ figures).
5. **Multilingual Voice AI (TTS):**
   * One-tap **Listen** button on nudges, Risk Cards, and repayment summaries in **English (`en-IN`)**, **Hindi (`hi-IN`)**, and **Marathi (`mr-IN`)** via `window.speechSynthesis`.
6. **DPDP Consent & Transparency Center:**
   * Shows exact aggregated fields shared, timestamped grant/revocation audit log (`dpdp_consents`), and one-tap **Revoke Consent**.

---

## Exact Mathematical Rules

### 1. Merchant Transparency & Scoring (No Manual Income Entry)
* Merchants do **not** manually type *"I make ₹2,000/day."* Baselines are auto-computed from 30–90 days of consented digital/QR history.
* **Consistency Score:** `(Days with >= 1 valid customer inflow) / (Total days in window)`
* **Unique-Payer Ratio:** `(Distinct counterparty_hash on inflows) / (Total inflow count)` — detects and blocks circular/self-transfer inflation.
* **Net Surplus:** `Total Inflows - Total Outflows`
* **Safe Loan Cap:** Conservative fraction of monthly Net Surplus.

### 2. Proactive "Moment of Need" Detection
* **Cash-Flow Dip:**
  * `baseline_daily_avg = (Total QR inflows in last 30 days) / 30`
  * `current_daily_avg = (Total QR inflows in last 7 days) / 7`
  * `cashflow_dip_pct = ((baseline_daily_avg - current_daily_avg) / baseline_daily_avg) * 100`
  * Flags **`cashflow_dip`** if `cashflow_dip_pct >= 15`.
* **Upcoming Supplier Bill:**
  * Groups past `outflow` entries by `counterparty_hash`.
  * If recurring (2–3+ times at regular weekly/bi-weekly/monthly intervals) and `predicted_next_date` is **1–3 days** away, flags **`upcoming_bill`**.
* **Shortfall Suggestion:**
  ```ts
  const projectedGap = upcomingBill ? upcomingBill.amount - currentBalance : 0;

  if (cashflowDipPct >= 15 || projectedGap > 0) {
    const suggestedLoan = Math.max(
      0,
      Math.min(projectedGap > 0 ? projectedGap : safeLoanCap * 0.5, safeLoanCap)
    );
  }
  ```

### 3. Flexible Sales-Linked Repayment ("Slow-Day Shield")
> **Important Distinction:** This is **NOT** profit-sharing. It is a **FIXED total debt obligation (`Principal + Agreed Fee`)** repaid at a variable daily pace tied to gross QR inflows.

```text
Total Repayable       = Principal + Agreed Fee (fixed upfront)
Daily Deduction       = min(0.10 × Daily QR Inflow, Remaining Balance)
New Remaining Balance = Remaining Balance - Daily Deduction
```

**Worked Example:** Borrow **₹1,000** + **₹100** agreed fee = **₹1,100 fixed total**

| Day Type | Daily QR Sales | Deduction | Remaining Balance | Outcome |
| :--- | ---: | ---: | ---: | :--- |
| Slow / rainy day | ₹300 | **₹30** | ₹1,070 | Zero bounce fee |
| Strong day | ₹10,000 | **₹1,000** | ₹100 | Mostly cleared in 1 day |
| Huge day | ₹11,000+ | **₹1,100** | ₹0 | Closes early, zero over-deduction |

---

## Regulatory & Compliance Guardrails

* **RBI NBFC-P2P Partner Route:** Paytm Setu acts strictly as the **AI discovery and matching layer**. KYC, exposure-cap enforcement, lending, and **T+1 escrow settlement** run through a **licensed NBFC-P2P partner**.
* **No Pooling / No Guaranteed Returns:** Individual lenders explicitly select individual borrowers. No pooled "ABC" buckets, no closed user groups, and no guaranteed yield promises.
* **DPDP Act 3-Party Data Disclosure Only:**
  1. **AI Risk Engine** (Supabase + LLM Edge Function) — computes safe loan cap & generates Risk Cards.
  2. **Licensed NBFC-P2P Partner** — runs compliance/KYC checks and manages escrow.
  3. **Individual P2P Lenders** — see **only the Risk Card summary**, never raw transaction logs or customer lists.
* **Digital/QR Scope Only:** All metrics strictly reflect **consented digital/QR cash flows** (never unverified physical cash).

---

## Market Context & 30–60 Day Pilot

* **Addressable Gap:** ~**₹30 lakh crore** MSME credit gap in India (SIDBI, May 2025: ₹64L Cr demand vs. ₹34L Cr formal supply).
* **Paytm Distribution Wedge:** **1.44 crore** subscription-led merchant device base (Soundbox/POS, Q3 FY26; +27 lakh YoY) and **7.6 crore** monthly transacting users. Capturing 1%–2% (~1.44–2.88 lakh merchants) at ₹5k–₹15k cycles = **₹72–₹432 crore** discovery volume per cycle.
* **Pilot Plan:**
  * **Days 1–15:** NBFC-P2P sandbox integration + shadow-mode dip/bill detection (Mumbai food & kirana cohort).
  * **Days 16–30:** Closed live pilot (50–100 verified QR merchants & individual P2P lenders, ₹1,000–₹15,000 cycles).
  * **Days 31–60:** Scale to 500+ merchants; explore roadmap items (*Invoice/Supplier-Bill OCR*, *Repeat-Borrower Trust Ladder*, *WhatsApp & Soundbox nudges*).
* **Target Metrics:** `>= 92%` on-time fixed-total repayment | `>= 15%` proactive nudge-to-request conversion | `100%` audit-clean DPDP consent/revocation logs.

---

## Local Setup

```bash
git clone [https://github.com/palsulearav/paytm-setu.git](https://github.com/palsulearav/paytm-setu.git)
cd paytm-setu
npm install
npm run build
npm run dev
```

Copy `.env.example` to `.env.local` and add your Supabase project credentials. Without them, the frontend opens in local demo mode.

```env
VITE_SUPABASE_URL=your_supabase_project_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

Run the Supabase demo seed SQL before connecting live data. The frontend calls the `paytm-setu-ai` Edge Function for nudges, lender Q&A, and speech scripts when it is deployed.

---

## Team

* **Team Name:** `bitrangers`
* **Arav Palsule** — Team Lead (`palsulearav934@gmail.com` | `23107036@apsit.edu.in`)