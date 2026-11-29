alter table derang.groups add column account_owner uuid, add column share_key text;
create index on derang.groups(account_owner) where account_owner is not null;

create function public.derang_account_request(action text, user_id uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
  g derang.groups;
  m derang.members;
  credential text := payload->>'sessionHash';
begin
  if user_id is null then return '{"status":401}'; end if;
  if action='list' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',grp.id,'name',grp.name,'deadline',grp.deadline,
      'open',not grp.closed and grp.deadline > extract(epoch from clock_timestamp())*1000,
      'owner',coalesce(grp.account_owner=user_id,false),'membership',case
        when p.approved then 'approved' when p.declined then 'declined' when p.id is not null then 'pending' else null end,
      'feedbackCount',case when p.approved and (grp.closed or grp.deadline <= extract(epoch from clock_timestamp())*1000)
        and exists(select 1 from derang.totals t where t.recipient=p.id and t.count>=3)
        then (select count(*) from derang.receipts r where r.recipient=p.id) else null end
    ) order by grp.deadline desc),'[]') into result
    from derang.groups grp left join derang.members p
      on p.group_id=grp.id and p.auth_user_id=user_id and not p.removed
    where grp.account_owner=user_id or p.id is not null;
    return jsonb_build_object('groups',result);
  elsif action='join' then
    return public.derang_group_request('register','',payload || jsonb_build_object('authId',user_id));
  elsif action='create' then
    result := public.derang_group_request('new_group',credential,payload);
    if result ? 'status' then return result; end if;
    update derang.groups set account_owner=user_id,share_key=payload->>'groupKey' where group_key_hash=payload->>'groupHash';
    return '{}';
  elsif action='open' then
    select * into g from derang.groups where id::text=payload->>'id' for update;
    if not found then return '{"status":404,"message":"گروه پیدا نشد."}'; end if;
    if payload->>'role'='owner' then
      if g.account_owner is distinct from user_id then return '{"status":403,"message":"دسترسی مدیریت نداری."}'; end if;
      insert into derang.owner_sessions(hash,group_id) values(credential,g.id);
      return jsonb_build_object('groupKey',g.share_key);
    end if;
    select * into m from derang.members where group_id=g.id and auth_user_id=user_id and approved and not removed;
    if not found then return '{"status":403,"message":"عضویت تأییدشده‌ای در این گروه نداری."}'; end if;
    insert into derang.sessions(hash,member_id) values(credential,m.id);
    return '{}';
  end if;
  return '{"status":404,"message":"صفحه پیدا نشد."}';
end $$;
revoke all on function public.derang_account_request(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.derang_account_request(text,uuid,jsonb) to service_role;
