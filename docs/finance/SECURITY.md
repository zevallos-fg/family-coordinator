# Finance module: security runbook

The finance module reads bank data for one household. The rule it is built
around: nothing in it can move money, and nothing an attacker could take from it
lets them log in to a bank.

## What exists, where it lives, what it unlocks

| Secret | Lives in | Alone, it unlocks | Rotate by |
| --- | --- | --- | --- |
| Bank usernames and passwords | 1Password only. Typed into Teller Connect, never seen by this app | The bank account | The bank |
| Teller access token (one per linked bank) | Supabase Vault, readable by `service_role` only | Nothing: Teller rejects a token without our client certificate | Disconnect and relink the bank, or revoke the certificate |
| Teller client certificate + private key | 1Password, pushed to Vercel as Sensitive env vars | Nothing without a token | Teller dashboard: new certificate, then `push-vercel-secrets.ps1` |
| Supabase service-role key | 1Password, pushed to Vercel as a Sensitive env var | The whole database, including Vault tokens | Supabase dashboard: roll the key, then `push-vercel-secrets.ps1` |
| `finance_sync_secret` | Supabase Vault only (32+ characters) | Triggering a sync, nothing else | `vault.update_secret` |

The worst realistic breach needs the service-role key **and** the Teller
certificate. With both, someone could read transaction history. They still
cannot move money, because of the read-only controls below.

## Read-only, enforced three times

1. **Teller dashboard (you):** confirm the Payments product is not enabled on the
   application. Teller's docs do not say Connect's product list limits a token,
   so this is the control that cannot be coded around.
2. **Connect:** asks only for `READ_ONLY_PRODUCTS` = transactions, balance
   (`lib/finance/teller-scope.ts`).
3. **Server:** `lib/finance/teller.ts` issues GET only, and refuses any path
   outside accounts, transactions and balances before a request is made.
   CI step "Finance stays read-only" fails the build if any of this changes.

## Keeping secrets out of reach

- **No secret in the repository.** It is public. `.env*` and `.env.op` are
  ignored, and the CI `secret scan` job (gitleaks) fails any push or PR that
  contains a key, token or private key.
- **No secret on disk.** Local commands run under `op run --env-file=.env.op`,
  the pattern `worker/mcp` already uses. Vercel gets values through
  `scripts/finance/push-vercel-secrets.ps1`, which streams 1Password to Vercel
  over stdin.
- **No secret in telemetry.** Sentry never captures request bodies on
  `/api/finance/*` and scrubs them again before sending
  (`sentry.server.config.ts`). Teller errors are sanitized before logging.
- **Accounts are the real attack surface.** Passkeys or two-factor on GitHub,
  Vercel, Supabase, Teller and 1Password. Least privilege: only Fernando is an
  owner on Vercel, Supabase and Teller.
- **Bank-side backstop:** alerts on every outgoing transfer and every new payee,
  on every account linked here.

## Kill switch (in this order, about five minutes)

1. **Teller dashboard → revoke the client certificate.** Every linked bank stops
   answering at once; stolen tokens become useless.
2. **Supabase → roll the service-role key.** Then run
   `.\scripts\finance\push-vercel-secrets.ps1 -Environment production` and redeploy.
3. **Vercel → remove `TELLER_CERT_B64` and `TELLER_KEY_B64`.** The app shows
   "Teller not configured" instead of failing.
4. **Banks:** review recent activity and change any password that was ever typed
   outside Teller Connect.
5. **Afterwards:** issue a new Teller certificate and relink each bank.

## Data loss

The banks hold the source data; a fresh sync rebuilds every transaction. What
cannot be rebuilt is what you typed: debt balances, bill list, budget limits and
group corrections.

- Supabase Pro keeps 7 days of daily backups. The free plan has none you can
  restore, so take your own.
- Weekly, from your own machine (never from CI: this repository is public, and
  workflow artifacts are visible):

  ```powershell
  op run --env-file=.env.op -- npx supabase db dump --linked --data-only --schema public `
    -f "$HOME\Backups\family-co\fin-$(Get-Date -Format yyyy-MM-dd).sql"
  ```

  Keep that folder in an encrypted location (FileVault or BitLocker, or a
  1Password document).
