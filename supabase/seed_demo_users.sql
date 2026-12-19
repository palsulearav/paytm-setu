-- Paytm Setu demo seed. Safe to re-run from the Supabase SQL Editor.
-- Demo passwords are verified by src/lib/auth.ts; the documented public.users
-- table has no email/password columns and this app does not use Supabase Auth.
-- Demo merchant tiers are represented by loan_requests.risk_tier (A/B/C);
-- users.trust_tier is numeric in the current app schema.

INSERT INTO public.users (id, role, name, upi_handle, trust_tier, created_at)
VALUES
  ('10000000-0000-0000-0000-000000000001', 'merchant', 'Sharma Chai & Kirana', 'sharma.demo@paytm', 2, now()),
  ('10000000-0000-0000-0000-000000000002', 'merchant', 'Patel Medical & General', 'patel.demo@paytm', 2, now()),
  ('10000000-0000-0000-0000-000000000004', 'merchant', 'Desai Tiffin & Snacks', 'desai.demo@paytm', 1, now()),
  ('10000000-0000-0000-0000-000000000003', 'lender', 'Rohan Mehta', 'rohan.demo@paytm', 1, now()),
  ('10000000-0000-0000-0000-000000000005', 'lender', 'Ananya Kulkarni', 'ananya.demo@paytm', 1, now()),
  ('10000000-0000-0000-0000-000000000006', 'lender', 'Vikram Joshi', 'vikram.demo@paytm', 1, now())
ON CONFLICT (id) DO UPDATE SET
  role = EXCLUDED.role,
  name = EXCLUDED.name,
  upi_handle = EXCLUDED.upi_handle,
  trust_tier = EXCLUDED.trust_tier;

-- These are optional columns in the app: only update them when present.
-- The PAN value itself is never stored; this is a synthetic masked demo value.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'users'
      AND column_name = 'default_count'
  ) THEN
    EXECUTE $seed$
      UPDATE public.users
      SET default_count = CASE id
        WHEN '10000000-0000-0000-0000-000000000001'::uuid THEN 0
        WHEN '10000000-0000-0000-0000-000000000002'::uuid THEN 1
        WHEN '10000000-0000-0000-0000-000000000004'::uuid THEN 0
        ELSE default_count
      END
      WHERE id IN (
        '10000000-0000-0000-0000-000000000001'::uuid,
        '10000000-0000-0000-0000-000000000002'::uuid,
        '10000000-0000-0000-0000-000000000004'::uuid
      )
    $seed$;
  ELSE
    RAISE NOTICE 'Optional users.default_count is absent; skipped default-count seed.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'users'
      AND column_name = 'pan_masked'
  ) AND EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'users'
      AND column_name = 'pan_hash'
  ) THEN
    EXECUTE $seed$
      UPDATE public.users
      SET pan_masked = 'ABCDE****F',
          pan_hash = '6442fd73a940c1186d6268bd27f89233e12429902c7805037e8aab6e717be6d9'
      WHERE id = '10000000-0000-0000-0000-000000000001'::uuid
    $seed$;
  ELSE
    RAISE NOTICE 'Optional users.pan_masked/users.pan_hash are absent; skipped PAN metadata seed.';
  END IF;
END
$$;

INSERT INTO public.dpdp_consents (id, user_id, scope, granted_at, revoked_at)
VALUES
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'qr_cashflow_aggregated_summary', now() - interval '12 days', NULL),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'qr_cashflow_aggregated_summary', now() - interval '12 days', NULL),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000004', 'qr_cashflow_aggregated_summary', now() - interval '12 days', NULL)
ON CONFLICT (id) DO UPDATE SET
  user_id = EXCLUDED.user_id,
  scope = EXCLUDED.scope,
  granted_at = EXCLUDED.granted_at,
  revoked_at = EXCLUDED.revoked_at;

-- Synthetic SHA-256 payer hashes; no customer identifiers are stored.
WITH payer_hashes AS (
  SELECT ARRAY[
    'aa47e1add00e8e567eb4bbd793044bb699717ee43d61c2cc7e5e685ca3284e1e',
    '19b41b51cd7f713e7db75f87684c3fcd26334a585f78d14de95fdee32f986f48',
    '93a24ba710ad7bb6f915ad45f87dfd38b168dee7d6eea5597c5bbb0cd514a32d',
    '72c622bfe910ebb8e5c6529fe243ec0027fa46b2d3c84da9f1e244efba2fba8b',
    'c2d479374cfd3b088902a24e40725dcc7b1176f789762287a80bff5ea15cc589',
    '4462b7b4f64adf31be2dbec1a6deccd511d405c188ea77e83f321bb3030d3eaf',
    '64899bdf818228d7094f5027dcd1d7fc7efda6f3717993edad03d48ae2b856de',
    'f48ed4ecf678b7867588183feabf63506d2389a5c0d337d4ce2fe7390916450e',
    'a6ad9eeb8af91a8865b619bece00cbfe28d20dcf710e66284364c42a7ff68e1e',
    '8d27ba80e43e4ade8fce741b0c69650e03fc32d8b1f5a67abf3350922a6cf555',
    'edf031f5a23ea9c5df0c5d413f8772a73e9665e364abec0a775f1643bf71b8af',
    '60839f34e798518beacb2bdfb52106d642a7e9d89b5ef12c21c3f031eecce1ab',
    'f6ff65992b80351e113cb5702876f84e722c5d0abe3a55aad11ea796d55ebe7f',
    'be524f9fee9d9a8dccff6b7fe624d042fe6ba3e5a81511d29e81f652ef060815',
    '1d462d34bbb177dbe11829ca162b9e5d2ee2088164c057108cf328b22482e673',
    '5540d34293fd4b9ffc539c7331c6b037188654cf9c0337072165335fc85541de',
    '80cdfbfd5d48312af713abd01cb27d1087aebecb722faf92c4f261ff072e754b',
    'bdfa28f43a12456843c470009a0eda07b0119a9549397386b56f57d1c9744129',
    '014f4407b2cefb4289955f50ecbeaf0a57e741fb7a33b52259529eb31128cafd',
    'c383dbb313b47164b973418083b2f34f72254ea6ecb08c6b09e176a2b4311d05',
    'a41c82e57d8d0ba4a92d638f6833cc8e99fcc81053f844e25eef8ff34a6eb811',
    '5e2e032cbe8039d86b8d7c9ed25099da0eabe663c7bc88064f30d51f95bc7a8f',
    '1428ed0480025e1e13361b524bb359dde4c0e392ad9e98c1276c02bd475df53d',
    '70b2283f2eaffea2c63fee7454c22b61a2e7621f4356db3bc6e7db8de4040893',
    '783848701f30d9c5c079b93dd3edbecb6796a6eeb64324e09f85b2266faa7cd0',
    'b58fe74cb8d9051b0e5af7ad537619073f20e5405738f871368583422e393b14',
    'c5063a2991e541043fa2b13f7035aa79725de9b2a170a7c4c6cfb03cc6aa6afd',
    '1d9299ca72a3403f78b74832aa539d18a7fd3ec380ca416125f057de4171e23e',
    'c9b359429174953ddaea055e36d157dbfe26efff6594ebb5c32a3d8261b36adb',
    'f7a9417aad0ecb46cf0c5dd42a34d2e22fd937c7deb5297cebf1751e3c0521cf',
    '32926dcb630566a97907bee5b3505d59bcd92bfc9cd22ba91605db6c3a3482b5',
    'dd73c375e67f3acd3c697d3bb88d5ade9621a755ce999aa3bcb39c7ec7c2ffd9',
    '2cddf3c41016942b4c4bae0df1b3c8c352daacfe42d674ea23fa85c87ea4fc3f',
    '875cfcc9ef0c7dd8086bdcdaf6f813c6764543095bf0c543c895b85f76d0e9df',
    'e327c271cc90a19a0fda96791e6133dd19d3c6b616e2bf85d150d6f5f7818485',
    'a7a03047673e1317d7bf13e90f405f853c9baa481aa953d3eb35b3c40ae0a57b',
    '24c258dc42d5f66a6e13911960be5f8b3e55bf01deb71baca1f7aab196b4bb99',
    '5b068b0a68f466915da3fde7579963c0e988d7f8799868efc9407e6aa1c772d3',
    'c34d0ee82a926b28f0a32972cce0336d34ff690c771fe3cb594832aa1f4ee563',
    'a4b129df0bb98ddc418db0693d704868c75a83cc6444f5322ce675241f9baf49',
    '643b6cada81172737195ee0e1e364241984357f9fa37a744df2d7e8541c418e8',
    'ad42854d91795b26bef055e31df27ae576631274f1a14054d3c100ec9ae853e6',
    '0eb583436a2a7c05de0ca88db43e6c84a8ebaa81cb623187ecea24505505f016',
    'b8ff505a947f0608d64cc3095465ff01f862cdb75a70101549a0dcc73df1a551',
    'dc5c8a7f739d387353dad3e8f2b86b05f79a06f200e61ceb99fd44577942552a'
  ]::text[] AS hashes
),
borrowers (user_id, daily_amount, recent_amount) AS (
  VALUES
    ('10000000-0000-0000-0000-000000000001'::uuid, 500::numeric, 500::numeric),
    ('10000000-0000-0000-0000-000000000002'::uuid, 500::numeric, 400::numeric),
    ('10000000-0000-0000-0000-000000000004'::uuid, 360::numeric, 360::numeric)
)
INSERT INTO public.cashflow_entries (
  id, user_id, amount, entry_type, counterparty_hash, category, occurred_at
)
SELECT
  md5('paytm-setu-demo-qr:' || b.user_id::text || ':' || d.day_offset::text || ':' || s.slot::text)::uuid,
  b.user_id,
  CASE
    WHEN b.user_id = '10000000-0000-0000-0000-000000000002'::uuid
      AND d.day_offset < 7 THEN b.recent_amount
    ELSE b.daily_amount
  END,
  'inflow',
  p.hashes[((d.day_offset * 6 + s.slot) % cardinality(p.hashes)) + 1],
  'qr_sale',
  now() - d.day_offset * interval '1 day' - interval '1 hour' + s.slot * interval '10 minutes'
FROM borrowers AS b
CROSS JOIN generate_series(0, 34) AS d(day_offset)
CROSS JOIN generate_series(0, 5) AS s(slot)
CROSS JOIN payer_hashes AS p
ON CONFLICT (id) DO UPDATE SET
  user_id = EXCLUDED.user_id,
  amount = EXCLUDED.amount,
  entry_type = EXCLUDED.entry_type,
  counterparty_hash = EXCLUDED.counterparty_hash,
  category = EXCLUDED.category,
  occurred_at = EXCLUDED.occurred_at;

-- Patel's four weekly supplier payments predict the next bill in two days.
INSERT INTO public.cashflow_entries (
  id, user_id, amount, entry_type, counterparty_hash, category, occurred_at
)
SELECT
  md5('paytm-setu-demo-patel-bill:' || bill.day_offset::text)::uuid,
  '10000000-0000-0000-0000-000000000002'::uuid,
  8500,
  'outflow',
  '67a68768183b39b12ef162e51834cebc3418d8023f6b73910194a3935fb0dda7',
  'supplier_bill',
  now() - bill.day_offset * interval '1 day' - interval '1 hour'
FROM (VALUES (26), (19), (12), (5)) AS bill(day_offset)
ON CONFLICT (id) DO UPDATE SET
  user_id = EXCLUDED.user_id,
  amount = EXCLUDED.amount,
  entry_type = EXCLUDED.entry_type,
  counterparty_hash = EXCLUDED.counterparty_hash,
  category = EXCLUDED.category,
  occurred_at = EXCLUDED.occurred_at;

INSERT INTO public.loan_requests (
  id, borrower_id, requested_amount, fee_amount, total_repayable,
  repayment_mode, tenure_days, risk_score, risk_tier, ai_risk_card, status, created_at
)
VALUES
  (
    '40000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001',
    10000, 1000, 11000, 'sales_linked', 30, 18, 'A',
    '{"headline":"Steady QR activity","summary":"A healthy Tier A profile with consistent QR sales and an active Slow-Day Shield.","strengths":["30-day QR history","45 hashed payers"],"watchout":"Demo profile; lender review still applies."}',
    'repaying', now() - interval '20 days'
  ),
  (
    '40000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000002',
    9000, 900, 9900, 'sales_linked', 30, 52, 'B',
    '{"headline":"Moderate risk profile","summary":"A prior default and a recent QR dip require careful review.","strengths":["Established QR history","Active cash-flow consent"],"watchout":"One prior default; preview the applicable 10% penalty ladder."}',
    'overdue', now() - interval '45 days'
  ),
  (
    '40000000-0000-0000-0000-000000000003',
    '10000000-0000-0000-0000-000000000004',
    6000, 600, 6600, 'sales_linked', 30, 68, 'C',
    '{"headline":"Newer merchant profile","summary":"An open request is ready for lender review and pledging.","strengths":["30-day QR history","Active cash-flow consent"],"watchout":"Tier C profile; review affordability before pledging."}',
    'open', now() - interval '1 day'
  ),
  (
    '40000000-0000-0000-0000-000000000004',
    '10000000-0000-0000-0000-000000000002',
    12000, 1200, 13200, 'sales_linked', 45, 48, 'B',
    '{"headline":"Matched merchant request","summary":"A lender has matched this request; repayment has not started.","strengths":["Active cash-flow consent","Stable QR history"],"watchout":"Continue to monitor cash flow before disbursal."}',
    'matched', now() - interval '8 days'
  ),
  (
    '40000000-0000-0000-0000-000000000005',
    '10000000-0000-0000-0000-000000000001',
    5000, 500, 5500, 'fixed_emi', 30, 14, 'A',
    '{"headline":"Completed repayment","summary":"This demo loan has completed its repayment lifecycle.","strengths":["Paid in full","Consistent QR activity"],"watchout":"Past performance does not guarantee future outcomes."}',
    'repaid', now() - interval '60 days'
  )
ON CONFLICT (id) DO UPDATE SET
  borrower_id = EXCLUDED.borrower_id,
  requested_amount = EXCLUDED.requested_amount,
  fee_amount = EXCLUDED.fee_amount,
  total_repayable = EXCLUDED.total_repayable,
  repayment_mode = EXCLUDED.repayment_mode,
  tenure_days = EXCLUDED.tenure_days,
  risk_score = EXCLUDED.risk_score,
  risk_tier = EXCLUDED.risk_tier,
  ai_risk_card = EXCLUDED.ai_risk_card,
  status = EXCLUDED.status,
  created_at = EXCLUDED.created_at;

INSERT INTO public.repayments (
  id, loan_id, lender_id, due_date, amount_due, amount_paid, status, created_at
)
VALUES
  (
    '50000000-0000-0000-0000-000000000001',
    '40000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000003',
    current_date + 14, 11000, 2750, 'partial', now() - interval '20 days'
  ),
  (
    '50000000-0000-0000-0000-000000000002',
    '40000000-0000-0000-0000-000000000004',
    '10000000-0000-0000-0000-000000000005',
    current_date + 37, 13200, 0, 'pending', now() - interval '8 days'
  ),
  (
    '50000000-0000-0000-0000-000000000003',
    '40000000-0000-0000-0000-000000000005',
    '10000000-0000-0000-0000-000000000005',
    current_date - 30, 5500, 5500, 'paid', now() - interval '60 days'
  )
ON CONFLICT (id) DO UPDATE SET
  loan_id = EXCLUDED.loan_id,
  lender_id = EXCLUDED.lender_id,
  due_date = EXCLUDED.due_date,
  amount_due = EXCLUDED.amount_due,
  amount_paid = EXCLUDED.amount_paid,
  status = EXCLUDED.status,
  created_at = EXCLUDED.created_at;
