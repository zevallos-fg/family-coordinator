# Finance module: turning it on

Nothing in this branch touches production until these steps are done, in order.

## 1. SimpleFIN Bridge (the bank feed)

Teller withdrew its API in 2026; the feed is SimpleFIN Bridge, read-only by protocol.

1. At beta-bridge.simplefin.org, check **Supported institutions** for every bank and card, then subscribe
   ($15/year covers up to 25 institutions).
2. Link the banks. Each person types their own bank login into SimpleFIN; this app never sees it.
3. Create a **Setup Token** for an app named "Family Co AI". It works once.
4. In the app: Money → Accounts → **Connect bank feed**, paste the token, Connect. The server claims it,
   stores the access URL in Vault (`fn_fin_store_simplefin`) and runs the first sync. Connecting again with a
   new token replaces the stored access.

## 2. Vercel environment variables

No feed-specific variables. `SUPABASE_SERVICE_ROLE_KEY` must already be set: the sync needs it to read the
access URL from Vault. The old `TELLER_*` variables can be deleted.

## 3. Database

1. Apply `supabase/migrations/20261209170000_finance.sql`.
2. Check the two Vault calls match this project: the migration calls
   `vault.create_secret(secret, name, description)` and `vault.update_secret(id, secret)`
   positionally. They were validated against stand-ins, not a live Supabase.
3. Run `npm run migrations:verify:live`.

## 4. Daily sync (not in the migration on purpose)

It needs a secret in Vault and a deployed route first. Once both exist:

```sql
-- 32+ random characters; the check function refuses anything shorter.
select vault.create_secret('<random 48 chars>', 'finance_sync_secret', 'pg_cron -> /api/finance/sync');

select cron.schedule('finance-sync-daily', '17 9 * * *', $$
  select net.http_post(
    url := 'https://family-coordinator.vercel.app/api/finance/sync',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-finance-sync-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'finance_sync_secret')),
    body := '{}'::jsonb)
$$);
```

Without this, feed accounts only refresh when someone taps "Sync now", and show as stale after 10 days. SimpleFIN asks for 24 or fewer requests a day; one sync is one request.

## 5. After the first sync

- Check one checking withdrawal and one card purchase in Money. Both must show as money out. The protocol says
  positive amounts are deposits; the code flips the sign so spending is positive.
- SimpleFIN has no account type. Cards are recognised by name (Visa, Mastercard, Platinum, Rewards...) or a
  negative balance; check each account's type in the Accounts list.

## Known gaps

- Every sync reads the bridge's full 90-day window. For each feed account, days the CSV history already
  covers for the same account (same type and last four) are skipped, so the two never overlap. Importing a
  statement later for days the feed already holds still counts those transactions twice. Older history than
  90 days comes from CSV imports.
- `fn_fin_seed_rules` runs on every import, enroll and first page load. A seed rule someone deletes comes
  back. There is no rules screen yet, so this is latent.
- The app's pass-through check (`v_fin_pass_through_unmatched`) accepts any outgoing transfer of the same
  amount within 5 days; `lib/finance/checks.ts` pairs them one to one. The view can miss a second wire of the
  same amount.
