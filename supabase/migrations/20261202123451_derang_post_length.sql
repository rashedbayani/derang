create or replace function public.derang_habit_request(viewer uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  action text := payload->>'action';
  post derang.habit_posts;
  moderator boolean;
  offset_rows integer := greatest(0,coalesce((payload->>'offset')::integer,0));
  listing text := payload->>'listing';
  rows jsonb;
begin
  if viewer is null then return '{"status":401}'; end if;
  moderator := exists(select 1 from derang.habit_moderators where user_id=viewer);
  if action='list' then
    if listing not in ('feed','mine','moderation') or listing is null then return '{"status":400}'; end if;
    if listing='moderation' and not moderator then return '{"status":403}'; end if;
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',p.id,'body',p.body,'status',p.status,'mine',p.author=viewer,
      'reaction',v.reaction,
      'results',case when p.status='approved' and (v.reaction is not null or p.author=viewer)
        then tally.results end
    ) order by p.sort_date desc,p.id),'[]') into rows
    from (
      select hp.*,coalesce(hp.published_at,hp.created_at) as sort_date from derang.habit_posts hp
      where (listing='feed' and hp.status='approved')
         or (listing='mine' and hp.author=viewer)
         or (listing='moderation' and hp.status='pending')
      order by sort_date desc,hp.id offset offset_rows limit 21
    ) p
    left join derang.habit_votes v on v.post_id=p.id and v.voter=viewer
    left join lateral (
      select case when count(*) >= 1 then jsonb_build_object(
        'same', count(*) filter(where vv.reaction='same'),
        'odd', count(*) filter(where vv.reaction='odd'),
        'relate', count(*) filter(where vv.reaction='relate'),
        'try', count(*) filter(where vv.reaction='try')
      ) end as results
      from derang.habit_votes vv where vv.post_id=p.id
        and (v.reaction is not null or p.author=viewer)
    ) tally on true;
    return jsonb_build_object('posts',rows,'moderator',moderator);
  elsif action='create' then
    perform pg_advisory_xact_lock(hashtextextended(viewer::text,0));
    if (select count(*) from derang.habit_posts
        where author=viewer and created_at > clock_timestamp()-interval '1 hour') >= 5 then
      return '{"status":429,"message":"در هر ساعت می‌تونی حداکثر ۵ نوشته ثبت کنی. کمی صبر کن و دوباره تلاش کن."}';
    end if;
    if char_length(btrim(coalesce(payload->>'body',''))) not between 1 and 200 then
      return '{"status":400,"message":"نوشته باید بین ۱ تا ۲۰۰ نویسه باشد."}';
    end if;
    insert into derang.habit_posts(author,body,created_at) values(viewer,btrim(payload->>'body'),clock_timestamp());
    return '{}';
  end if;
  select * into post from derang.habit_posts where id::text=payload->>'id' for update;
  if action='vote' then
    if not found or post.status<>'approved' then return '{"status":404}'; end if;
    if post.author=viewer then return '{"status":403,"message":"برای نوشتهٔ خودت نمی‌تونی رأی بدی."}'; end if;
    if payload->>'reaction' is null or (payload->>'reaction') not in ('same','odd','relate','try') then return '{"status":400}'; end if;
    insert into derang.habit_votes(post_id,voter,reaction) values(post.id,viewer,payload->>'reaction')
    on conflict do nothing;
    return '{}';
  elsif action='moderate' then
    if not moderator then return '{"status":403}'; end if;
    if post.id is null or post.status<>'pending' then return '{"status":404}'; end if;
    if payload->>'decision' is null or (payload->>'decision') not in ('approved','declined') then return '{"status":400}'; end if;
    update derang.habit_posts set status=payload->>'decision',
      published_at=case when payload->>'decision'='approved' then now() else null end
    where id=post.id;
    return '{}';
  end if;
  return '{"status":400}';
end $$;
revoke all on function public.derang_habit_request(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.derang_habit_request(uuid,jsonb) to service_role;
