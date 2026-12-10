# Finance module: security runbook

The finance module reads bank data for one household. The rule it is built
around: nothing in it can move money, and nothing an attacker could take from it
lets them log in to a bank.

## What exists, where it lives, what it unlocks

| Secret | Lives in | Alone, it unlocks | Rotate by |
| --- | --- | --- | --- |
| Bank usernames and passwords | 1Password only. Typed into SimpleFIN Bridge, never seen by this app | The bank account | The bank |
| SimpleFIN access URL (one per family) | Supabase Vault, readable by `service_role` only | Read-only transaction and balance data | SimpleFIN Bridge: disable the app's access, then reconnect with a new setup token |
| SimpleFIN setup token | Nowhere: pasted once into Money → Connect, claimed immediately | Nothing after it is claimed | n/a |
| Supabase service-role key | 1Password, pushed to Vercel as a Sensitive env var | The whole database, including Vault | Supabase dashboard: roll the key, then `push-vercel-secrets.ps1` |
| `finance_sync_secret` | Supabase Vault only (32+ characters) | Triggering a sync, nothing else | `vault.update_secret` |

The worst realistic breach needs the service-role key. With it, someone could
read the access URL and so transaction history. They still cannot move money:
SimpleFIN has no write operations.

## Read-only, enforced twice

1. **Protocol:** SimpleFIN defines no way to move money; the bridge only serves
   accounts, balances and transactions.
2. **Server:** `lib/finance/simplefin.ts` only claims a setup token (POST, once)
   and reads `/accounts` (GET), and only on `*.simplefin.org` hosts. CI step
   "Finance stays read-only" fails the build if a write call is added.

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
  (`sentry.server.config.ts`). SimpleFIN errors are sanitized before logging.
- **Accounts are the real attack surface.** Passkeys or two-factor on GitHub,
  Vercel, Supabase, SimpleFIN and 1Password. Least privilege: only Fernando is an
  owner on Vercel, Supabase and SimpleFIN.
- **Bank-side backstop:** alerts on every outgoing transfer and every new payee,
  on every account linked here.

## Kill switch (in this order, about five minutes)

1. **SimpleFIN Bridge → disable the Family Co AI app's access.** The stored
   access URL stops working at once.
2. **Supabase → roll the service-role key.** Then run
   `.\scripts\finance\push-vercel-secrets.ps1 -Environment production` and redeploy.
3. **Banks:** review recent activity and change any password that was ever typed
   outside SimpleFIN.
4. **Afterwards:** create a new setup token and reconnect in Money.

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
