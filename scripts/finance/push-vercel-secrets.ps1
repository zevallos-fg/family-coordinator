# Push the finance module's secrets from 1Password to Vercel as Sensitive
# (write-only) environment variables. Each value travels 1Password -> pipe ->
# Vercel: never written to a file, a variable you can echo, shell history, or
# this repository.
#
# Run from the repo root in PowerShell, with the 1Password CLI signed in and the
# project linked (`vercel link`):
#
#   .\scripts\finance\push-vercel-secrets.ps1 -Environment production
#
# Edit the op:// references below to match your vault and item names. They are
# references, not secrets, so they are safe to commit.
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("production", "preview")]
  [string]$Environment
)
$ErrorActionPreference = "Stop"

foreach ($cmd in "op", "vercel") {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "$cmd CLI not found on PATH" }
}
op whoami *> $null
if ($LASTEXITCODE -ne 0) { throw "Sign in to 1Password first: op signin" }

$secrets = [ordered]@{
  "TELLER_CERT_B64"           = "op://Family Co AI/Teller/certificate_b64"
  "TELLER_KEY_B64"            = "op://Family Co AI/Teller/private_key_b64"
  "SUPABASE_SERVICE_ROLE_KEY" = "op://Family Co AI/Supabase/service_role_key"
}

foreach ($name in $secrets.Keys) {
  # Replace, never duplicate: remove any existing value first ("not found" is fine).
  vercel env rm $name $Environment --yes *> $null
  op read --no-newline $secrets[$name] | vercel env add $name $Environment --sensitive *> $null
  if ($LASTEXITCODE -ne 0) { throw "Failed to set $name. Nothing after it was changed." }
  Write-Host "set $name ($Environment, sensitive)"
}

Write-Host "Done. Check names with 'vercel env ls $Environment', then redeploy."
