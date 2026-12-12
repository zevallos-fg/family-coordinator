-- The cash-flow sheet's own Apps Script posts to /api/finance/sheet-snapshot
-- with x-sheet-sync-secret. The route holds no copy of the secret; it asks this
-- function, which compares against Vault (`sheet_sync_secret`, inserted out of
-- band). Same arrangement as fn_fin_check_sync_secret. Replaces the Claude
-- "Cash-flow sheet read" scheduled task (2026-12-12 usage check).
create or replace function public.fn_fin_check_sheet_secret(p_secret text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ok boolean;
begin
  -- Callable with the public anon key, so it must not be a guessing oracle for
  -- a short secret: the Vault secret is 32+ characters.
  if p_secret is null or length(p_secret) < 32 then
    return false;
  end if;
  select exists (select 1 from vault.decrypted_secrets
                  where name = 'sheet_sync_secret' and decrypted_secret = p_secret)
    into v_ok;
  return coalesce(v_ok, false);
end;
$$;
revoke all on function public.fn_fin_check_sheet_secret(text) from public, anon, authenticated;
grant execute on function public.fn_fin_check_sheet_secret(text) to anon, authenticated, service_role;
