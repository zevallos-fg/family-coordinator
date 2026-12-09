import type { FinRow, FinViewRow } from "@/lib/supabase/database.types";

/** Shapes the Money page hands its client components. Plain, serializable. */

export type DebtSummary = FinViewRow<"v_fin_debt_summary">;
export type PayoffRow = FinViewRow<"v_fin_payoff_order">;
export type DebtRow = Pick<
  FinRow<"fin_debts">,
  "id" | "name" | "kind" | "owner_label" | "account_id" | "apr_bps" | "min_payment_cents" | "due_day" | "credit_limit_cents"
>;
export type LastSnapshot = { as_of: string; balance_cents: number };

export type BillDueRow = FinViewRow<"v_fin_bills_due">;
export type BillRow = Pick<
  FinRow<"fin_bills">,
  "id" | "name" | "owner_label" | "amount_cents" | "due_day" | "autopay" | "pay_from_account_id" | "debt_id" | "match_text"
>;

export type AccountOption = { id: string; label: string; type: "depository" | "credit" };

export type GroupOption = { key: string; label: string };

export type ReviewTxn = {
  id: string;
  posted_on: string;
  amount_cents: number;
  description: string;
  counterparty: string | null;
  status: "posted" | "pending";
  account_label: string | null;
};

export type AccountView = {
  id: string;
  name: string;
  institution_name: string | null;
  last_four: string | null;
  owner_label: string;
  type: "depository" | "credit";
  balance_cents: number | null;
  last_txn_on: string | null;
  last_synced_at: string | null;
  is_stale: boolean;
  imported: boolean;
};

export type EnrollmentView = Pick<
  FinRow<"fin_enrollments">,
  "id" | "owner_label" | "institution_name" | "status" | "last_synced_at" | "last_error"
>;
