# Finance module: turning it on

Nothing in this branch touches production until these steps are done, in order.

## 1. Teller account (sandbox first)

1. Sign up at teller.io and create an application. Note the Application ID.
2. Download the client certificate and private key from the Teller dashboard.
   Sandbox does not need them; development and production do.
3. In the application settings, confirm the Payments product is **not** enabled.

## 2. Vercel environment variables

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_TELLER_APP_ID` | the Application ID |
| `NEXT_PUBLIC_TELLER_ENV` | `sandbox`, later `development` |
| `TELLER_ENV` | same as above |
| `TELLER_CERT_B64` | base64 of certificate.pem, kept in 1Password (development and production only) |
| `TELLER_KEY_B64` | base64 of private_key.pem, kept in 1Password (development and production only) |

`SUPABASE_SERVICE_ROLE_KEY` must already be set: the sync needs it to read tokens from Vault.

Store the three secrets in 1Password, never on disk. In PowerShell, base64 each PEM straight into the
clipboard, paste it into the 1Password item, then delete the downloaded PEM files:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("certificate.pem")) | Set-Clipboard
```

Then push them to Vercel as Sensitive variables with
`.\scripts\finance\push-vercel-secrets.ps1 -Environment preview` (and `production`). Set the two
`NEXT_PUBLIC_*` values and `TELLER_ENV` in the dashboard; they are not secrets. See `SECURITY.md`.

## 3. Database

1. Apply `supabase/migrations/20261205060000_finance_teller.sql`.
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

Without this, Teller accounts only refresh when someone taps "Sync now", and show as stale after 10 days.

## 5. Before linking a real bank

- Link one sandbox account (Teller's sandbox login is `username` / `password`) and check the sign of a
  checking withdrawal and a card purchase in Money. Both must show as money out. Teller's docs do not state
  the sign convention; the code follows a production Teller integration.
- Open the enroll request's transaction in Sentry and confirm it carries no request body.

## Known gaps

- Imports are not deduplicated against Teller rows. Importing a statement for an account Teller already
  syncs counts those transactions twice. Import history for accounts Teller does not cover, or for months
  before the Teller link.
- `fn_fin_seed_rules` runs on every import, enroll and first page load. A seed rule someone deletes comes
  back. There is no rules screen yet, so this is latent.
- The app's pass-through check (`v_fin_pass_through_unmatched`) accepts any outgoing transfer of the same
  amount within 5 days; `lib/finance/checks.ts` pairs them one to one. The view can miss a second wire of the
  same amount.
