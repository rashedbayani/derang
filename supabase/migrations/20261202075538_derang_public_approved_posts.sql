create function public.derang_public_habits(page_number integer)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'body',p.body)
    order by p.published_at desc,p.id),'[]')
  from (
    select id,body,published_at from derang.habit_posts where status='approved'
    order by published_at desc,id
    offset (greatest(0,page_number)::bigint * 12) limit 13
  ) p;
$$;
revoke all on function public.derang_public_habits(integer) from public, anon, authenticated;
grant execute on function public.derang_public_habits(integer) to service_role;
