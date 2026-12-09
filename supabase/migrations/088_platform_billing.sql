-- ============================================================================
-- 088 — SchoolAid Platform Billing (Super Admin only)
-- ============================================================================
-- Forward-only and additive. No school-finance table, subscription, feature
-- switch or school-admin route is touched.
--
-- WHAT THIS IS
--   Invoices for money a SCHOOL pays SchoolAid. It is deliberately separate from
--   `student_bills`, `payments` and `receipts`, which are money a PARENT pays a
--   school. The two ledgers never share a table, a receipt number or a currency.
--
-- SAFETY MODEL
--   - Super Admin only: every table is `is_super_admin()` under RLS, and every
--     RPC is executable only by `service_role`. There is NO school-admin policy
--     in this version.
--   - Issued invoice terms are frozen. Corrections are separate documents:
--       * no payments recorded  -> void and reissue (a new linked invoice)
--       * payments recorded     -> an adjustment invoice or a credit note
--   - Payments and audit events are append-only. A mistake is voided, never
--     deleted.
--   - Currency is platform billing currency (NGN/XOF), not the school's
--     parent-fee currency, and is locked onto the invoice.
--
-- NOT APPLIED YET. This file is the review deliverable.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Settings and price catalogue
-- ----------------------------------------------------------------------------
create table if not exists public.platform_billing_settings (
  id             uuid primary key default gen_random_uuid(),
  singleton      boolean not null default true unique check (singleton),
  currency       text not null default 'NGN' check (currency in ('NGN','XOF')),
  account_name   text,
  bank_name      text,
  account_number text,
  phone          text,
  whatsapp       text,
  website        text,
  invoice_prefix text not null default 'SA',
  invoice_footer text,
  logo_url       text,
  updated_by     uuid references public.profiles(id) on delete set null,
  updated_at     timestamptz not null default now()
);

insert into public.platform_billing_settings (singleton)
values (true)
on conflict do nothing;

create table if not exists public.platform_feature_prices (
  feature_key  text primary key,
  label        text not null,
  description  text,
  billing_mode text not null default 'per_student'
               check (billing_mode in ('per_student','fixed')),
  amount       numeric(14,2) not null default 0 check (amount >= 0),
  is_active    boolean not null default true,
  updated_by   uuid references public.profiles(id) on delete set null,
  updated_at   timestamptz not null default now()
);

-- The default base rate is ₦500 per active student. Feature rates start at 0
-- and are configured by Super Admin; a zero-priced enabled feature bills 0.
insert into public.platform_feature_prices
  (feature_key, label, billing_mode, amount)
values
  ('platform_access', 'Platform access', 'per_student', 500),
  ('cbt',             'CBT',             'per_student', 0),
  ('finance',         'Finance module',  'per_student', 0),
  ('website',         'Website',         'per_student', 0),
  ('attendance',      'Attendance',      'per_student', 0),
  ('ai',              'AI assistant',    'per_student', 0)
on conflict (feature_key) do nothing;

-- ----------------------------------------------------------------------------
-- 2. Invoices and their lines
-- ----------------------------------------------------------------------------
create table if not exists public.platform_invoices (
  id                    uuid primary key default gen_random_uuid(),
  school_id             uuid not null references public.schools(id) on delete restrict,
  kind                  text not null default 'invoice'
                        check (kind in ('invoice','credit_note','adjustment')),
  parent_invoice_id     uuid references public.platform_invoices(id) on delete restrict,
  invoice_number        text unique,
  status                text not null default 'draft'
                        check (status in ('draft','issued','void')),
  session_id            uuid references public.academic_sessions(id) on delete set null,
  term_id               uuid references public.academic_terms(id) on delete set null,
  period_label          text not null,
  currency              text not null default 'NGN' check (currency in ('NGN','XOF')),
  student_count         integer not null check (student_count >= 0),
  student_count_manual  boolean not null default false,
  student_count_reason  text,
  subtotal              numeric(14,2) not null default 0 check (subtotal >= 0),
  adjustments_total     numeric(14,2) not null default 0,
  total                 numeric(14,2) not null default 0,
  amount_paid           numeric(14,2) not null default 0 check (amount_paid >= 0),
  payment_status        text not null default 'unpaid'
                        check (payment_status in ('unpaid','partially_paid','paid','overpaid')),
  notes                 text,
  due_at                date,
  issued_at             timestamptz,
  issued_by             uuid references public.profiles(id) on delete set null,
  voided_at             timestamptz,
  voided_by             uuid references public.profiles(id) on delete set null,
  void_reason           text,
  created_by            uuid references public.profiles(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (id, school_id),
  check ((student_count_manual = false)
         or (student_count_reason is not null
             and length(btrim(student_count_reason)) > 0)),
  check ((status = 'draft' and issued_at is null and invoice_number is null)
         or (status in ('issued','void')
             and issued_at is not null and invoice_number is not null)),
  check ((status <> 'void')
         or (voided_at is not null
             and length(btrim(coalesce(void_reason,''))) > 0)),
  -- A draft may sit at 0 while it is being assembled; the sign is enforced at
  -- issue time by `platform_issue_invoice`.
  check (
    status = 'draft'
    or (kind = 'invoice' and total >= 0)
    or (kind = 'credit_note' and total <= 0)
    or (kind = 'adjustment' and total <> 0)
  )
);

create table if not exists public.platform_invoice_lines (
  id            uuid primary key default gen_random_uuid(),
  invoice_id    uuid not null,
  school_id     uuid not null,
  line_type     text not null check (line_type in ('feature','adjustment')),
  feature_key   text,
  label         text not null,
  billing_mode  text check (billing_mode in ('per_student','fixed')),
  unit_amount   numeric(14,2) not null default 0,
  quantity      integer not null default 1 check (quantity >= 0),
  amount        numeric(14,2) not null,
  reason        text,
  display_order integer not null default 0,
  created_at    timestamptz not null default now(),
  foreign key (invoice_id, school_id)
    references public.platform_invoices(id, school_id) on delete cascade,
  check (
    (line_type = 'feature'
      and feature_key is not null
      and billing_mode is not null
      and amount >= 0)
    or
    (line_type = 'adjustment'
      and feature_key is null
      and amount <> 0
      and reason is not null
      and length(btrim(reason)) > 0)
  )
);

-- ----------------------------------------------------------------------------
-- 3. Payments, audit and numbering
-- ----------------------------------------------------------------------------
create table if not exists public.platform_invoice_payments (
  id              uuid primary key default gen_random_uuid(),
  invoice_id      uuid not null,
  school_id       uuid not null,
  receipt_number  text not null unique,
  amount          numeric(14,2) not null check (amount > 0),
  paid_at         timestamptz not null default now(),
  method          text not null,
  reference       text,
  evidence_url    text,
  notes           text,
  payment_source  text not null default 'manual'
                  check (payment_source in ('manual','historical','system')),
  idempotency_key text unique,
  recorded_by     uuid references public.profiles(id) on delete set null,
  recorded_at     timestamptz not null default now(),
  voided_at       timestamptz,
  voided_by       uuid references public.profiles(id) on delete set null,
  void_reason     text,
  foreign key (invoice_id, school_id)
    references public.platform_invoices(id, school_id) on delete restrict,
  check ((voided_at is null)
         or (void_reason is not null and length(btrim(void_reason)) > 0))
);

create table if not exists public.platform_billing_events (
  id             uuid primary key default gen_random_uuid(),
  invoice_id     uuid,
  payment_id     uuid,
  school_id      uuid,
  actor_id       uuid references public.profiles(id) on delete set null,
  action         text not null,
  previous_value jsonb,
  new_value      jsonb,
  reason         text,
  created_at     timestamptz not null default now()
);

create table if not exists public.platform_billing_counters (
  kind        text not null,
  period      text not null,
  last_number integer not null default 0,
  primary key (kind, period)
);

create index if not exists idx_platform_invoices_school
  on public.platform_invoices (school_id, created_at desc);
create index if not exists idx_platform_invoices_status
  on public.platform_invoices (status, issued_at desc);
create index if not exists idx_platform_lines_invoice
  on public.platform_invoice_lines (invoice_id, display_order);
create index if not exists idx_platform_payments_invoice
  on public.platform_invoice_payments (invoice_id, paid_at);
create index if not exists idx_platform_events_invoice
  on public.platform_billing_events (invoice_id, created_at);

-- ----------------------------------------------------------------------------
-- 4. RLS — Super Admin only. No school-admin policy in this version.
-- ----------------------------------------------------------------------------
alter table public.platform_billing_settings enable row level security;
alter table public.platform_feature_prices   enable row level security;
alter table public.platform_invoices         enable row level security;
alter table public.platform_invoice_lines    enable row level security;
alter table public.platform_invoice_payments enable row level security;
alter table public.platform_billing_events   enable row level security;
alter table public.platform_billing_counters enable row level security;

do $$
declare t text;
begin
  foreach t in array array[
    'platform_billing_settings','platform_feature_prices','platform_invoices',
    'platform_invoice_lines','platform_invoice_payments',
    'platform_billing_events','platform_billing_counters'
  ] loop
    execute format('drop policy if exists platform_billing_super_admin on public.%I', t);
    execute format(
      'create policy platform_billing_super_admin on public.%I for all using (is_super_admin()) with check (is_super_admin())',
      t);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 5. Immutability guards
-- ----------------------------------------------------------------------------
create or replace function public.platform_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger platform_settings_touch
  before update on public.platform_billing_settings
  for each row execute function public.platform_touch_updated_at();
create trigger platform_prices_touch
  before update on public.platform_feature_prices
  for each row execute function public.platform_touch_updated_at();
create trigger platform_invoices_touch
  before update on public.platform_invoices
  for each row execute function public.platform_touch_updated_at();

create or replace function public.platform_invoice_lines_guard()
returns trigger language plpgsql as $$
declare s text;
begin
  select status into s from public.platform_invoices
   where id = coalesce(new.invoice_id, old.invoice_id);
  if s is distinct from 'draft' then
    raise exception 'invoice lines can only change while the invoice is a draft';
  end if;
  return coalesce(new, old);
end $$;
create trigger platform_invoice_lines_guard
  before insert or update or delete on public.platform_invoice_lines
  for each row execute function public.platform_invoice_lines_guard();

create or replace function public.platform_invoice_payments_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'payments are append-only; void the payment instead';
  end if;
  if old.voided_at is not null then
    raise exception 'a voided payment cannot be changed again';
  end if;
  if new.invoice_id <> old.invoice_id
     or new.amount <> old.amount
     or new.receipt_number <> old.receipt_number
     or new.paid_at <> old.paid_at then
    raise exception 'payment amount, invoice, receipt number and date are immutable';
  end if;
  return new;
end $$;
create trigger platform_invoice_payments_guard
  before update or delete on public.platform_invoice_payments
  for each row execute function public.platform_invoice_payments_guard();

create or replace function public.platform_invoices_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'issued invoices cannot be deleted; void them instead';
    end if;
    return old;
  end if;

  -- A void invoice is final except for the payment projection.
  if old.status = 'void' then
    if new.school_id <> old.school_id
       or new.invoice_number is distinct from old.invoice_number
       or new.currency <> old.currency
       or new.student_count <> old.student_count
       or new.subtotal <> old.subtotal
       or new.total <> old.total
       or new.period_label <> old.period_label
       or new.issued_at is distinct from old.issued_at
       or new.voided_at is distinct from old.voided_at
       or new.void_reason is distinct from old.void_reason then
      raise exception 'a voided invoice is final';
    end if;
    return new;
  end if;

  -- Issued terms are frozen; only void and the payment projection may move.
  if old.status = 'issued' then
    if new.school_id <> old.school_id
       or new.invoice_number is distinct from old.invoice_number
       or new.currency <> old.currency
       or new.student_count <> old.student_count
       or new.subtotal <> old.subtotal
       or new.total <> old.total
       or new.period_label <> old.period_label
       or new.session_id is distinct from old.session_id
       or new.term_id is distinct from old.term_id
       or new.issued_at is distinct from old.issued_at then
      raise exception 'issued invoice terms are frozen';
    end if;
  end if;

  return new;
end $$;
create trigger platform_invoices_guard
  before update or delete on public.platform_invoices
  for each row execute function public.platform_invoices_guard();

create or replace function public.platform_events_guard()
returns trigger language plpgsql as $$
begin
  raise exception 'billing events are append-only';
end $$;
create trigger platform_events_guard
  before update or delete on public.platform_billing_events
  for each row execute function public.platform_events_guard();

-- ----------------------------------------------------------------------------
-- 6. Numbering and payment projection
-- ----------------------------------------------------------------------------
create or replace function public.next_platform_billing_number(p_kind text, p_period text)
returns text language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.platform_billing_counters(kind, period, last_number)
  values (p_kind, p_period, 1)
  on conflict (kind, period) do update
    set last_number = public.platform_billing_counters.last_number + 1
  returning last_number into n;
  return p_kind || '-' || p_period || '-' || lpad(n::text, 4, '0');
end $$;

create or replace function public.platform_recompute_invoice(p_invoice_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_total numeric(14,2);
  v_paid  numeric(14,2);
  v_status text;
begin
  select total into v_total from public.platform_invoices where id = p_invoice_id;
  if v_total is null then return; end if;
  select coalesce(sum(amount), 0) into v_paid
    from public.platform_invoice_payments
   where invoice_id = p_invoice_id and voided_at is null;
  v_status := case
    when v_paid <= 0 then 'unpaid'
    when v_paid < v_total then 'partially_paid'
    when v_paid = v_total then 'paid'
    else 'overpaid'
  end;
  update public.platform_invoices
     set amount_paid = v_paid, payment_status = v_status, updated_at = now()
   where id = p_invoice_id;
end $$;

-- ----------------------------------------------------------------------------
-- 7. RPCs — all SECURITY DEFINER, service_role only
-- ----------------------------------------------------------------------------
create or replace function public.platform_create_invoice(p_payload jsonb, p_actor uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id          uuid;
  v_school      uuid := nullif(p_payload->>'school_id','')::uuid;
  v_kind        text := coalesce(nullif(p_payload->>'kind',''), 'invoice');
  v_parent      uuid := nullif(p_payload->>'parent_invoice_id','')::uuid;
  v_subtotal    numeric(14,2);
  v_adjustments numeric(14,2);
  v_total       numeric(14,2);
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'super_admin') then
    raise exception 'super admin required';
  end if;
  if v_school is null then raise exception 'school_id is required'; end if;
  if v_kind not in ('invoice','credit_note','adjustment') then
    raise exception 'invalid document kind';
  end if;

  if nullif(p_payload->>'session_id','') is not null
     and not exists (
       select 1 from public.academic_sessions s
        where s.id = (p_payload->>'session_id')::uuid and s.school_id = v_school
     ) then
    raise exception 'session does not belong to this school';
  end if;
  if nullif(p_payload->>'term_id','') is not null
     and not exists (
       select 1 from public.academic_terms t
        where t.id = (p_payload->>'term_id')::uuid and t.school_id = v_school
     ) then
    raise exception 'term does not belong to this school';
  end if;

  insert into public.platform_invoices
    (school_id, kind, parent_invoice_id, session_id, term_id, period_label,
     currency, student_count, student_count_manual, student_count_reason,
     notes, due_at, created_by)
  values
    (v_school, v_kind, v_parent,
     nullif(p_payload->>'session_id','')::uuid,
     nullif(p_payload->>'term_id','')::uuid,
     coalesce(nullif(p_payload->>'period_label',''), 'Billing period'),
     coalesce(nullif(p_payload->>'currency',''), 'NGN'),
     coalesce((p_payload->>'student_count')::int, 0),
     coalesce((p_payload->>'student_count_manual')::boolean, false),
     nullif(p_payload->>'student_count_reason',''),
     nullif(p_payload->>'notes',''),
     nullif(p_payload->>'due_at','')::date,
     p_actor)
  returning id into v_id;

  insert into public.platform_invoice_lines
    (invoice_id, school_id, line_type, feature_key, label, billing_mode,
     unit_amount, quantity, amount, reason, display_order)
  select
    v_id, v_school,
    line->>'line_type',
    nullif(line->>'feature_key',''),
    line->>'label',
    nullif(line->>'billing_mode',''),
    coalesce((line->>'unit_amount')::numeric, 0),
    coalesce((line->>'quantity')::int, 1),
    (line->>'amount')::numeric,
    nullif(line->>'reason',''),
    ord - 1
  from jsonb_array_elements(coalesce(p_payload->'lines','[]'::jsonb))
       with ordinality as t(line, ord);

  select coalesce(sum(case when line_type = 'feature' then amount else 0 end), 0),
         coalesce(sum(case when line_type = 'adjustment' then amount else 0 end), 0)
    into v_subtotal, v_adjustments
    from public.platform_invoice_lines
   where invoice_id = v_id;

  v_total := v_subtotal + v_adjustments;

  update public.platform_invoices
     set subtotal = v_subtotal, adjustments_total = v_adjustments, total = v_total
   where id = v_id;

  insert into public.platform_billing_events
    (invoice_id, school_id, actor_id, action, new_value)
  values
    (v_id, v_school, p_actor, 'invoice_created',
     jsonb_build_object('kind', v_kind, 'total', v_total));

  return v_id;
end $$;

create or replace function public.platform_save_draft_invoice(
  p_invoice_id uuid, p_payload jsonb, p_actor uuid
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school      uuid;
  v_status      text;
  v_subtotal    numeric(14,2);
  v_adjustments numeric(14,2);
  v_total       numeric(14,2);
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'super_admin') then
    raise exception 'super admin required';
  end if;

  select school_id, status into v_school, v_status
    from public.platform_invoices where id = p_invoice_id for update;
  if v_school is null then raise exception 'invoice not found'; end if;
  if v_status <> 'draft' then raise exception 'only a draft invoice can be changed'; end if;

  if nullif(p_payload->>'session_id','') is not null
     and not exists (
       select 1 from public.academic_sessions s
        where s.id = (p_payload->>'session_id')::uuid and s.school_id = v_school
     ) then
    raise exception 'session does not belong to this school';
  end if;
  if nullif(p_payload->>'term_id','') is not null
     and not exists (
       select 1 from public.academic_terms t
        where t.id = (p_payload->>'term_id')::uuid and t.school_id = v_school
     ) then
    raise exception 'term does not belong to this school';
  end if;

  update public.platform_invoices set
    session_id = nullif(p_payload->>'session_id','')::uuid,
    term_id = nullif(p_payload->>'term_id','')::uuid,
    period_label = coalesce(nullif(p_payload->>'period_label',''), period_label),
    currency = coalesce(nullif(p_payload->>'currency',''), currency),
    student_count = coalesce((p_payload->>'student_count')::int, student_count),
    student_count_manual = coalesce((p_payload->>'student_count_manual')::boolean, student_count_manual),
    student_count_reason = nullif(p_payload->>'student_count_reason',''),
    notes = nullif(p_payload->>'notes',''),
    due_at = nullif(p_payload->>'due_at','')::date,
    updated_at = now()
  where id = p_invoice_id;

  delete from public.platform_invoice_lines where invoice_id = p_invoice_id;

  insert into public.platform_invoice_lines
    (invoice_id, school_id, line_type, feature_key, label, billing_mode,
     unit_amount, quantity, amount, reason, display_order)
  select
    p_invoice_id, v_school,
    line->>'line_type',
    nullif(line->>'feature_key',''),
    line->>'label',
    nullif(line->>'billing_mode',''),
    coalesce((line->>'unit_amount')::numeric, 0),
    coalesce((line->>'quantity')::int, 1),
    (line->>'amount')::numeric,
    nullif(line->>'reason',''),
    ord - 1
  from jsonb_array_elements(coalesce(p_payload->'lines','[]'::jsonb))
       with ordinality as t(line, ord);

  select coalesce(sum(case when line_type = 'feature' then amount else 0 end), 0),
         coalesce(sum(case when line_type = 'adjustment' then amount else 0 end), 0)
    into v_subtotal, v_adjustments
    from public.platform_invoice_lines
   where invoice_id = p_invoice_id;

  v_total := v_subtotal + v_adjustments;

  update public.platform_invoices
     set subtotal = v_subtotal, adjustments_total = v_adjustments, total = v_total
   where id = p_invoice_id;

  insert into public.platform_billing_events
    (invoice_id, school_id, actor_id, action, new_value)
  values
    (p_invoice_id, v_school, p_actor, 'invoice_draft_updated',
     jsonb_build_object('total', v_total));

  return p_invoice_id;
end $$;

create or replace function public.platform_issue_invoice(p_invoice_id uuid, p_actor uuid)
returns public.platform_invoices language plpgsql security definer set search_path = public as $$
declare
  v public.platform_invoices;
  v_prefix text;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'super_admin') then
    raise exception 'super admin required';
  end if;

  select * into v from public.platform_invoices where id = p_invoice_id for update;
  if v.id is null then raise exception 'invoice not found'; end if;
  if v.status = 'issued' then return v; end if;
  if v.status = 'void' then raise exception 'a void invoice cannot be issued'; end if;
  if v.kind = 'invoice' and v.total < 0 then raise exception 'an invoice total cannot be negative'; end if;
  if v.kind = 'credit_note' and v.total > 0 then raise exception 'a credit note must be zero or negative'; end if;
  if v.kind = 'adjustment' and v.total = 0 then raise exception 'an adjustment must be non-zero'; end if;

  v_prefix := case v.kind
    when 'credit_note' then 'CRN'
    when 'adjustment' then 'ADJ'
    else 'INV'
  end;

  update public.platform_invoices
     set status = 'issued',
         invoice_number = public.next_platform_billing_number(v_prefix, to_char(now(),'YYYY')),
         issued_at = now(),
         issued_by = p_actor,
         updated_at = now()
   where id = p_invoice_id
   returning * into v;

  insert into public.platform_billing_events
    (invoice_id, school_id, actor_id, action, new_value)
  values
    (p_invoice_id, v.school_id, p_actor, 'invoice_issued',
     jsonb_build_object('invoice_number', v.invoice_number, 'total', v.total));

  return v;
end $$;

create or replace function public.platform_record_payment(
  p_invoice_id uuid,
  p_amount numeric,
  p_paid_at timestamptz,
  p_method text,
  p_reference text,
  p_evidence_url text,
  p_notes text,
  p_payment_source text,
  p_idempotency_key text,
  p_actor uuid
)
returns public.platform_invoice_payments
language plpgsql security definer set search_path = public as $$
declare
  v             public.platform_invoices;
  v_paid        numeric(14,2);
  v_payment     public.platform_invoice_payments;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'super_admin') then
    raise exception 'super admin required';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'payment amount must be greater than zero';
  end if;

  if p_idempotency_key is not null then
    select * into v_payment
      from public.platform_invoice_payments
     where idempotency_key = p_idempotency_key;
    if v_payment.id is not null then return v_payment; end if;
  end if;

  select * into v from public.platform_invoices where id = p_invoice_id for update;
  if v.id is null then raise exception 'invoice not found'; end if;
  if v.status <> 'issued' then
    raise exception 'payments are only accepted on an issued invoice';
  end if;
  if v.kind <> 'invoice' then
    raise exception 'payments are only accepted on a normal invoice';
  end if;

  select coalesce(sum(amount), 0) into v_paid
    from public.platform_invoice_payments
   where invoice_id = p_invoice_id and voided_at is null;

  if round(p_amount + v_paid, 2) > round(v.total, 2) then
    raise exception 'payment exceeds the outstanding balance of %', (v.total - v_paid);
  end if;

  insert into public.platform_invoice_payments
    (invoice_id, school_id, receipt_number, amount, paid_at, method, reference,
     evidence_url, notes, payment_source, idempotency_key, recorded_by)
  values
    (p_invoice_id, v.school_id,
     public.next_platform_billing_number('RCPT', to_char(now(),'YYYY')),
     p_amount, coalesce(p_paid_at, now()),
     coalesce(nullif(p_method,''), 'other'),
     nullif(p_reference,''), nullif(p_evidence_url,''), nullif(p_notes,''),
     coalesce(nullif(p_payment_source,''), 'manual'),
     nullif(p_idempotency_key,''), p_actor)
  returning * into v_payment;

  perform public.platform_recompute_invoice(p_invoice_id);

  insert into public.platform_billing_events
    (invoice_id, payment_id, school_id, actor_id, action, new_value)
  values
    (p_invoice_id, v_payment.id, v.school_id, p_actor, 'payment_recorded',
     jsonb_build_object('amount', p_amount, 'paid_at', p_paid_at, 'source', p_payment_source));

  return v_payment;
end $$;

create or replace function public.platform_void_payment(
  p_payment_id uuid, p_reason text, p_actor uuid
)
returns public.platform_invoice_payments
language plpgsql security definer set search_path = public as $$
declare v public.platform_invoice_payments;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'super_admin') then
    raise exception 'super admin required';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 5 then
    raise exception 'a void reason is required';
  end if;

  select * into v from public.platform_invoice_payments where id = p_payment_id for update;
  if v.id is null then raise exception 'payment not found'; end if;
  if v.voided_at is not null then raise exception 'payment is already voided'; end if;

  update public.platform_invoice_payments
     set voided_at = now(), voided_by = p_actor, void_reason = btrim(p_reason)
   where id = p_payment_id
   returning * into v;

  perform public.platform_recompute_invoice(v.invoice_id);

  insert into public.platform_billing_events
    (invoice_id, payment_id, school_id, actor_id, action, reason)
  values
    (v.invoice_id, v.id, v.school_id, p_actor, 'payment_voided', btrim(p_reason));

  return v;
end $$;

create or replace function public.platform_void_invoice(
  p_invoice_id uuid, p_reason text, p_actor uuid
)
returns public.platform_invoices
language plpgsql security definer set search_path = public as $$
declare v public.platform_invoices;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'super_admin') then
    raise exception 'super admin required';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 5 then
    raise exception 'a void reason is required';
  end if;

  select * into v from public.platform_invoices where id = p_invoice_id for update;
  if v.id is null then raise exception 'invoice not found'; end if;
  if v.status <> 'issued' then raise exception 'only an issued invoice can be voided'; end if;

  update public.platform_invoices
     set status = 'void', voided_at = now(), voided_by = p_actor,
         void_reason = btrim(p_reason), updated_at = now()
   where id = p_invoice_id
   returning * into v;

  insert into public.platform_billing_events
    (invoice_id, school_id, actor_id, action, reason)
  values (p_invoice_id, v.school_id, p_actor, 'invoice_voided', btrim(p_reason));

  return v;
end $$;

create or replace function public.platform_reissue_invoice(
  p_invoice_id uuid, p_payload jsonb, p_actor uuid
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v     public.platform_invoices;
  v_new uuid;
  v_paid numeric(14,2);
  v_number text;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'super_admin') then
    raise exception 'super admin required';
  end if;

  select * into v from public.platform_invoices where id = p_invoice_id for update;
  if v.id is null then raise exception 'invoice not found'; end if;
  if v.status <> 'issued' then raise exception 'only an issued invoice can be reissued'; end if;
  if v.kind <> 'invoice' then raise exception 'only a normal invoice can be reissued'; end if;

  select coalesce(sum(amount), 0) into v_paid
    from public.platform_invoice_payments
   where invoice_id = p_invoice_id and voided_at is null;
  if v_paid <> 0 then
    raise exception 'an invoice with payments cannot be reissued; create an adjustment or credit note instead';
  end if;

  v_new := public.platform_create_invoice(
    p_payload || jsonb_build_object(
      'school_id', v.school_id,
      'kind', 'invoice',
      'parent_invoice_id', p_invoice_id
    ),
    p_actor
  );

  select invoice_number into v_number
    from public.platform_issue_invoice(v_new, p_actor);

  update public.platform_invoices
     set status = 'void', voided_at = now(), voided_by = p_actor,
         void_reason = 'Reissued as ' || v_number, updated_at = now()
   where id = p_invoice_id;

  insert into public.platform_billing_events
    (invoice_id, school_id, actor_id, action, new_value)
  values
    (v_new, v.school_id, p_actor, 'invoice_reissued',
     jsonb_build_object('replaces', v.invoice_number, 'invoice_number', v_number));

  return v_new;
end $$;

create or replace function public.platform_create_adjustment(
  p_parent_id uuid, p_kind text, p_payload jsonb, p_actor uuid
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v public.platform_invoices;
  v_new uuid;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'super_admin') then
    raise exception 'super admin required';
  end if;
  if p_kind not in ('adjustment','credit_note') then
    raise exception 'kind must be adjustment or credit_note';
  end if;

  select * into v from public.platform_invoices where id = p_parent_id for update;
  if v.id is null then raise exception 'parent invoice not found'; end if;
  if v.status <> 'issued' then
    raise exception 'adjustments are only created against an issued invoice';
  end if;
  if v.kind <> 'invoice' then
    raise exception 'adjustments must target a normal invoice';
  end if;

  v_new := public.platform_create_invoice(
    p_payload || jsonb_build_object(
      'school_id', v.school_id,
      'kind', p_kind,
      'parent_invoice_id', p_parent_id
    ),
    p_actor
  );

  perform public.platform_issue_invoice(v_new, p_actor);

  insert into public.platform_billing_events
    (invoice_id, school_id, actor_id, action, new_value)
  values
    (v_new, v.school_id, p_actor, 'invoice_adjustment_created',
     jsonb_build_object('parent', v.invoice_number, 'kind', p_kind));

  return v_new;
end $$;

-- ----------------------------------------------------------------------------
-- 8. Execute only as the service role
-- ----------------------------------------------------------------------------
revoke all on function public.next_platform_billing_number(text,text) from public, anon, authenticated;
revoke all on function public.platform_recompute_invoice(uuid) from public, anon, authenticated;
revoke all on function public.platform_create_invoice(jsonb,uuid) from public, anon, authenticated;
revoke all on function public.platform_save_draft_invoice(uuid,jsonb,uuid) from public, anon, authenticated;
revoke all on function public.platform_issue_invoice(uuid,uuid) from public, anon, authenticated;
revoke all on function public.platform_record_payment(uuid,numeric,timestamptz,text,text,text,text,text,text,uuid) from public, anon, authenticated;
revoke all on function public.platform_void_payment(uuid,text,uuid) from public, anon, authenticated;
revoke all on function public.platform_void_invoice(uuid,text,uuid) from public, anon, authenticated;
revoke all on function public.platform_reissue_invoice(uuid,jsonb,uuid) from public, anon, authenticated;
revoke all on function public.platform_create_adjustment(uuid,text,jsonb,uuid) from public, anon, authenticated;

grant execute on function public.next_platform_billing_number(text,text) to service_role;
grant execute on function public.platform_recompute_invoice(uuid) to service_role;
grant execute on function public.platform_create_invoice(jsonb,uuid) to service_role;
grant execute on function public.platform_save_draft_invoice(uuid,jsonb,uuid) to service_role;
grant execute on function public.platform_issue_invoice(uuid,uuid) to service_role;
grant execute on function public.platform_record_payment(uuid,numeric,timestamptz,text,text,text,text,text,text,uuid) to service_role;
grant execute on function public.platform_void_payment(uuid,text,uuid) to service_role;
grant execute on function public.platform_void_invoice(uuid,text,uuid) to service_role;
grant execute on function public.platform_reissue_invoice(uuid,jsonb,uuid) to service_role;
grant execute on function public.platform_create_adjustment(uuid,text,jsonb,uuid) to service_role;
