begin;

create or replace function public.admin_has_permission(p_permission text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_permission in (
      'access_admin',
      'review_landlords',
      'review_payouts',
      'view_payments',
      'view_documents',
      'reveal_ghana_card',
      'view_audit_log'
    ) then public.is_admin()
    else false
  end
$$;

revoke all on function public.admin_has_permission(text) from public, anon;
grant execute on function public.admin_has_permission(text) to authenticated;

create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  admin_id uuid not null,
  action text not null,
  target_type text not null,
  target_id text,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_target_idx
  on public.admin_audit_log (target_type, target_id, created_at desc);
create index if not exists admin_audit_log_admin_idx
  on public.admin_audit_log (admin_id, created_at desc);

create or replace function public.admin_audit_log_block_changes() returns trigger
language plpgsql as $$
begin
  raise exception 'The admin audit log cannot be changed or deleted.' using errcode = '42501';
end;
$$;

drop trigger if exists admin_audit_log_no_update_delete on public.admin_audit_log;
create trigger admin_audit_log_no_update_delete
  before update or delete on public.admin_audit_log
  for each row execute function public.admin_audit_log_block_changes();

drop trigger if exists admin_audit_log_no_truncate on public.admin_audit_log;
create trigger admin_audit_log_no_truncate
  before truncate on public.admin_audit_log
  for each statement execute function public.admin_audit_log_block_changes();

alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from anon, authenticated;
grant select on public.admin_audit_log to authenticated;

drop policy if exists "admin_audit_log_select" on public.admin_audit_log;
create policy "admin_audit_log_select" on public.admin_audit_log for select
  using (public.admin_has_permission('view_audit_log'));

create or replace function public.admin_write_audit(
  p_action text,
  p_target_type text,
  p_target_id text,
  p_old jsonb,
  p_new jsonb
) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, old_value, new_value)
  values (auth.uid(), p_action, p_target_type, p_target_id, p_old, p_new);
end;
$$;

revoke all on function public.admin_write_audit(text, text, text, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.mask_ghana_card(p_number text) returns text
language sql immutable set search_path = public as $$
  select case
    when p_number is null or btrim(p_number) = '' then null
    when upper(btrim(p_number)) ~ '^[A-Z]{3}-[0-9]{9}-[0-9]$'
      then substr(upper(btrim(p_number)), 1, 3) || '-•••••' || substr(upper(btrim(p_number)), 10, 4) || '-' || substr(upper(btrim(p_number)), 15, 1)
    else '•••••••••••••'
  end
$$;

create or replace function public.admin_list_pending_landlords() returns table (
  landlord_id uuid,
  first_name text,
  last_name text,
  email text,
  phone text,
  submitted_at timestamptz,
  ghana_card_number text,
  card_front_path text,
  card_back_path text,
  selfie_path text,
  document_path text,
  legal_first_name text,
  legal_last_name text,
  payout_network text,
  payout_momo_number text,
  payout_account_name text,
  payout_resolved_at timestamptz,
  payout_resolve_error text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.admin_has_permission('review_landlords') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return query
    select l.id, l.first_name, l.last_name, l.email, l.phone, l.kyc_submitted_at,
           public.mask_ghana_card(v.ghana_card_number),
           v.card_front_path, v.card_back_path, v.selfie_path, v.document_path,
           l.legal_first_name, l.legal_last_name, l.payout_network, l.payout_momo_number,
           l.payout_account_name, l.payout_resolved_at, l.payout_resolve_error
    from public.landlords l
    join public.landlord_verifications v on v.landlord_id = l.id
    where l.kyc_status = 'pending' and l.deleted_at is null
    order by l.kyc_submitted_at asc nulls last;
end;
$$;

create or replace function public.admin_reveal_ghana_card(p_landlord_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_number text;
begin
  if not public.admin_has_permission('reveal_ghana_card') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select ghana_card_number into v_number
    from public.landlord_verifications where landlord_id = p_landlord_id;
  if v_number is null then
    raise exception 'No verification on file for this landlord.' using errcode = 'CR001';
  end if;
  perform public.admin_write_audit(
    'reveal_ghana_card', 'landlord', p_landlord_id::text,
    null, jsonb_build_object('field', 'ghana_card_number')
  );
  return v_number;
end;
$$;

create or replace function public.admin_log_document_views(
  p_landlord_id uuid,
  p_kinds text[]
) returns table (kind text, path text)
language plpgsql security definer set search_path = public as $$
declare
  v_row public.landlord_verifications%rowtype;
  v_kinds text[];
  v_kind text;
begin
  if not public.admin_has_permission('view_documents') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into v_row from public.landlord_verifications where landlord_id = p_landlord_id;
  if v_row.landlord_id is null then
    raise exception 'No verification on file for this landlord.' using errcode = 'CR001';
  end if;
  v_kinds := coalesce(nullif(p_kinds, '{}'::text[]), array['card_front', 'card_back', 'selfie', 'ownership']);
  foreach v_kind in array v_kinds loop
    if v_kind is null or v_kind not in ('card_front', 'card_back', 'selfie', 'ownership') then
      raise exception 'Unknown document type.' using errcode = 'CR001';
    end if;
  end loop;
  foreach v_kind in array v_kinds loop
    perform public.admin_write_audit(
      'view_document', 'landlord', p_landlord_id::text,
      null, jsonb_build_object('document', v_kind)
    );
    kind := v_kind;
    path := case v_kind
      when 'card_front' then v_row.card_front_path
      when 'card_back' then v_row.card_back_path
      when 'selfie' then v_row.selfie_path
      else v_row.document_path
    end;
    return next;
  end loop;
end;
$$;

revoke all on function public.mask_ghana_card(text) from public, anon;
revoke all on function public.admin_list_pending_landlords() from public, anon;
revoke all on function public.admin_reveal_ghana_card(uuid) from public, anon;
revoke all on function public.admin_log_document_views(uuid, text[]) from public, anon;
grant execute on function public.mask_ghana_card(text) to authenticated;
grant execute on function public.admin_list_pending_landlords() to authenticated;
grant execute on function public.admin_reveal_ghana_card(uuid) to authenticated;
grant execute on function public.admin_log_document_views(uuid, text[]) to authenticated;

drop policy if exists "landlord_verifications_select" on public.landlord_verifications;
create policy "landlord_verifications_select" on public.landlord_verifications for select
  using (landlord_id = public.current_landlord_id());

drop policy if exists "Admins read verification documents" on storage.objects;

notify pgrst, 'reload schema';

commit;
