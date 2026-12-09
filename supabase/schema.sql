create table if not exists public.game (
-- Complete Game Shelf schema for a new Supabase project.
-- Supabase supplies the auth and storage schemas, roles, and built-in functions.
  game_id bigint primary key,
  is_expansion boolean,
  bgg_last_checked_at timestamptz,
  bgg_rank integer,
  name text not null,
  description text,
  year_published integer,
  game_weight numeric,
  avg_rating numeric,
  bayes_avg_rating numeric,
  min_players integer,
  max_players integer,
  community_age_rec numeric,
  best_players text,
  manufacturer_playtime integer,
  community_min_playtime integer,
  community_max_playtime integer,
  manufacturer_age_rec integer,
  image_url text,
  bgg_url text generated always as ('https://boardgamegeek.com/boardgame/' || game_id::text) stored
);
alter table public.game add column if not exists is_expansion boolean;
alter table public.game add column if not exists bgg_last_checked_at timestamptz;
alter table public.game add column if not exists bgg_rank integer;
create index if not exists game_bgg_rank_idx on public.game(bgg_rank);
create table if not exists public.bgg_request_gate (
  id smallint primary key check (id = 1),
  next_allowed_at timestamptz not null default '-infinity'
);
insert into public.bgg_request_gate (id, next_allowed_at)
values (1, '-infinity')
on conflict (id) do nothing;
alter table public.bgg_request_gate enable row level security;
revoke all on table public.bgg_request_gate from anon, authenticated;
grant all on table public.bgg_request_gate to service_role;
create or replace function public.claim_bgg_request_slot()
returns timestamptz
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  request_at timestamptz;
begin
  update public.bgg_request_gate
  set next_allowed_at = greatest(next_allowed_at, clock_timestamp()) + interval '5 seconds'
  where id = 1
  returning next_allowed_at - interval '5 seconds' into request_at;
  return request_at;
end;
$$;
revoke all on function public.claim_bgg_request_slot() from public, anon, authenticated;
grant execute on function public.claim_bgg_request_slot() to service_role;
create table if not exists public.mechanic (
  name text primary key
);
create table if not exists public.game_mechanic (
  game_id bigint not null references public.game(game_id) on delete cascade,
  mechanic_name text not null references public.mechanic(name) on delete cascade,
  primary key (game_id, mechanic_name)
);
create table if not exists public.subcategory (
  name text primary key
);
create table if not exists public.game_subcategory (
  game_id bigint not null references public.game(game_id) on delete cascade,
  subcategory_name text not null references public.subcategory(name) on delete cascade,
  primary key (game_id, subcategory_name)
);
create table if not exists public."user" (
  user_id bigint not null primary key,
  username text not null,
  email text,
  default_scorecard_id bigint
);
create table if not exists public.bgg_hotness_subscriptions (
  user_id bigint primary key references public."user"(user_id) on delete cascade,
  email text not null check (char_length(btrim(email)) between 3 and 320),
  subscribed_at timestamptz not null default now(),
  last_sent_on date
);

-- Supabase Auth account to application profile mapping.
create sequence if not exists public.user_user_id_seq as bigint;
select setval(
  'public.user_user_id_seq',
  coalesce((select max(user_id) from public."user"), 1),
  (select max(user_id) is not null from public."user")
);
alter sequence public.user_user_id_seq owned by public."user".user_id;
alter table public."user"
  alter column user_id set default nextval('public.user_user_id_seq'::regclass);
alter table public."user"
  add column if not exists auth_user_id uuid references auth.users(id) on delete cascade;
alter table public."user"
  add column if not exists bgg_username text;
alter table public."user"
  add column if not exists avatar_path text;
create unique index if not exists user_auth_user_id_uidx
  on public."user" (auth_user_id);
create unique index if not exists user_authenticated_username_lower_uidx
  on public."user" (lower(username))
  where auth_user_id is not null;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  profile_username text;
begin
  profile_username := nullif(btrim(new.raw_user_meta_data ->> 'username'), '');
  if profile_username is null then
    profile_username := 'player_' || left(new.id::text, 8);
  end if;
  if profile_username !~ '^[A-Za-z0-9_.-]{3,32}$' then
    raise exception 'Username must be 3-32 letters, numbers, dots, underscores, or hyphens.';
  end if;
  insert into public."user" (auth_user_id, username, email)
  values (new.id, profile_username, new.email)
  on conflict (auth_user_id) do nothing;
  return new;
end;
$$;
revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
drop trigger if exists on_auth_user_created_create_profile on auth.users;
create trigger on_auth_user_created_create_profile
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create or replace function public.sync_auth_profile_email()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public."user"
  set email = new.email
  where auth_user_id = new.id and email is distinct from new.email;
  return new;
end;
$$;
revoke all on function public.sync_auth_profile_email() from public, anon, authenticated;
drop trigger if exists on_auth_user_email_changed_sync_profile on auth.users;
create trigger on_auth_user_email_changed_sync_profile
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function public.sync_auth_profile_email();
alter table public."user" add column if not exists default_scorecard_id bigint;
create table if not exists public.user_collection (
  user_id bigint not null references public."user"(user_id) on delete cascade,
  game_id bigint not null references public.game(game_id) on delete cascade,
  numplays integer not null default 0 check (numplays >= 0),
  bgg_numplays integer not null default 0 check (bgg_numplays >= 0),
  own boolean not null default true,
  date_added date not null default current_date,
  primary key (user_id, game_id)
);
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_collection' and column_name = 'bgg_numplays'
  ) then
    alter table public.user_collection
      add column bgg_numplays integer not null default 0 check (bgg_numplays >= 0);
    update public.user_collection set bgg_numplays = numplays;
  end if;
end;
$$;
create table if not exists public.player (
  user_id bigint not null references public."user"(user_id) on delete cascade,
  player_id bigint generated by default as identity,
  name text not null,
  primary key (user_id, player_id)
);
create table if not exists public.scorecard (
  scorecard_id bigint generated by default as identity primary key,
  user_id bigint not null references public."user"(user_id) on delete cascade,
  scorecard jsonb not null,
  created_at timestamptz not null default now(),
  unique (user_id, scorecard_id)
);
create table if not exists public.user_game_scorecard_default (
  user_id bigint not null references public."user"(user_id) on delete cascade,
  game_id bigint not null references public.game(game_id) on delete cascade,
  scorecard_id bigint not null,
  primary key (user_id, game_id),
  foreign key (user_id, scorecard_id)
    references public.scorecard(user_id, scorecard_id) on delete cascade
);
create table if not exists public.play (
  user_id bigint not null references public."user"(user_id) on delete cascade,
  play_id bigint generated by default as identity,
  game_id bigint not null references public.game(game_id) on delete cascade,
  scorecard_id bigint not null,
  played_at timestamptz not null default now(),
  primary key (user_id, play_id),
  foreign key (user_id, scorecard_id)
    references public.scorecard(user_id, scorecard_id) on delete cascade
);
create table if not exists public.play_player (
  user_id bigint not null,
  play_id bigint not null,
  player_id bigint not null,
  score numeric,
  score_breakdown jsonb not null default '{}'::jsonb check (jsonb_typeof(score_breakdown) = 'object'),
  is_winner boolean,
  primary key (user_id, play_id, player_id),
  foreign key (user_id, play_id)
    references public.play(user_id, play_id) on delete cascade,
  foreign key (user_id, player_id)
    references public.player(user_id, player_id) on delete cascade
);
create table if not exists public.play_expansion (
  user_id bigint not null,
  play_id bigint not null,
  expansion_game_id bigint not null references public.game(game_id) on delete cascade,
  primary key (user_id, play_id, expansion_game_id),
  foreign key (user_id, play_id)
    references public.play(user_id, play_id) on delete cascade
);
create index if not exists play_expansion_user_game_idx
  on public.play_expansion(user_id, expansion_game_id);
create table if not exists public.user_expansion_base_game (
  user_id bigint not null references public."user"(user_id) on delete cascade,
  expansion_game_id bigint not null,
  base_game_id bigint not null,
  primary key (user_id, expansion_game_id, base_game_id),
  check (expansion_game_id <> base_game_id),
  foreign key (user_id, expansion_game_id)
    references public.user_collection(user_id, game_id) on delete cascade,
  foreign key (user_id, base_game_id)
    references public.user_collection(user_id, game_id) on delete cascade
);
create index if not exists user_expansion_base_game_base_idx
  on public.user_expansion_base_game(user_id, base_game_id);
alter table public.play_player
  add column if not exists score_breakdown jsonb not null default '{}'::jsonb;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.play_player'::regclass
      and conname = 'play_player_score_breakdown_object_check'
  ) then
    alter table public.play_player
      add constraint play_player_score_breakdown_object_check
      check (jsonb_typeof(score_breakdown) = 'object');
  end if;
end;
$$;
create or replace function public.sync_user_collection_numplays(p_user_id bigint, p_game_id bigint)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.user_collection as uc
  set numplays = uc.bgg_numplays + (
    select count(*)::integer
    from public.play as p
    where p.user_id = p_user_id and p.game_id = p_game_id
  )
  where uc.user_id = p_user_id and uc.game_id = p_game_id;
end;
$$;
create or replace function public.sync_numplays_after_play_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.sync_user_collection_numplays(old.user_id, old.game_id);
    return old;
  end if;

  if tg_op = 'UPDATE' and (old.user_id, old.game_id) is distinct from (new.user_id, new.game_id) then
    perform public.sync_user_collection_numplays(old.user_id, old.game_id);
  end if;
  perform public.sync_user_collection_numplays(new.user_id, new.game_id);
  return new;
end;
$$;
create or replace function public.sync_numplays_before_collection_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  new.numplays := new.bgg_numplays + (
    select count(*)::integer
    from public.play as p
    where p.user_id = new.user_id and p.game_id = new.game_id
  );
  return new;
end;
$$;
drop trigger if exists sync_collection_numplays_after_play_change on public.play;
create trigger sync_collection_numplays_after_play_change
  after insert or update or delete on public.play
  for each row execute function public.sync_numplays_after_play_change();
drop trigger if exists sync_numplays_before_collection_change on public.user_collection;
create trigger sync_numplays_before_collection_change
  before insert or update on public.user_collection
  for each row execute function public.sync_numplays_before_collection_change();
update public.user_collection as uc
set numplays = uc.bgg_numplays + (
  select count(*)::integer
  from public.play as p
  where p.user_id = uc.user_id and p.game_id = uc.game_id
);
create index if not exists play_user_game_played_at_idx
  on public.play(user_id, game_id, played_at desc);
create index if not exists play_player_user_player_idx
  on public.play_player(user_id, player_id);
create unique index if not exists scorecard_game_preset_per_user_uidx
  on public.scorecard (user_id)
  where scorecard ->> 'preset' = 'game-default';
create or replace function public.save_play_with_scores(
  p_play_id bigint,
  p_game_id bigint,
  p_scorecard_id bigint,
  p_played_at timestamptz,
  p_participants jsonb
)
returns bigint
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_user_id bigint := public.current_app_user_id();
  v_template jsonb;
  v_scorecard_id bigint;
  v_rows jsonb;
  v_rule text;
  v_player jsonb;
  v_player_id bigint;
  v_requested_player_id bigint;
  v_new_player_name text;
  v_row jsonb;
  v_row_id text;
  v_score_text text;
  v_score numeric;
  v_total numeric;
  v_breakdown jsonb;
  v_player_complete boolean;
  v_play_complete boolean := true;
  v_computed jsonb := '[]'::jsonb;
  v_best numeric;
  v_result jsonb;
  v_saved_play_id bigint;
begin
  if v_user_id is null then
    raise exception 'A signed-in application profile is required.';
  end if;
  if jsonb_typeof(p_participants) is distinct from 'array' then
    raise exception 'Select at least one player.';
  end if;
  if jsonb_array_length(p_participants) < 1 then
    raise exception 'Select at least one player.';
  end if;
  if not exists (select 1 from public.game where game_id = p_game_id) then
    raise exception 'The selected game could not be found.';
  end if;

  if p_scorecard_id is null then
    insert into public.scorecard (user_id, scorecard)
    values (v_user_id, jsonb_build_object(
      'type', 'template', 'preset', 'game-default', 'name', 'Game preset',
      'rows', jsonb_build_array(jsonb_build_object('id', 'round-1', 'name', 'Round 1')),
      'winner', 'highest'
    ))
    on conflict (user_id) where (scorecard ->> 'preset') = 'game-default' do nothing
    returning scorecard_id into v_scorecard_id;
    if v_scorecard_id is null then
      select scorecard_id into v_scorecard_id from public.scorecard
      where user_id = v_user_id and scorecard ->> 'preset' = 'game-default';
    end if;
  else
    v_scorecard_id := p_scorecard_id;
  end if;
  select scorecard into v_template from public.scorecard
  where user_id = v_user_id and scorecard_id = v_scorecard_id;
  if not found then raise exception 'Choose one of your scorecard templates.'; end if;
  v_rows := v_template -> 'rows';
  v_rule := v_template ->> 'winner';
  if jsonb_typeof(v_rows) is distinct from 'array' then
    raise exception 'The selected scorecard template has no scoring rows.';
  end if;
  if jsonb_array_length(v_rows) < 1 then
    raise exception 'The selected scorecard template has no scoring rows.';
  end if;
  if jsonb_array_length(v_rows) > 20 then
    raise exception 'A scorecard can have no more than 20 scoring rows.';
  end if;
  if v_rule is null or v_rule not in ('highest', 'lowest') then
    raise exception 'The scorecard template must specify highest or lowest wins.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_rows) as r(value)
    where nullif(r.value ->> 'id', '') is null
  ) then raise exception 'Every scoring row must have an id.'; end if;
  if (select count(*) from jsonb_array_elements(v_rows)) <>
     (select count(distinct value ->> 'id') from jsonb_array_elements(v_rows)) then
    raise exception 'Scoring row ids must be unique.';
  end if;
  if (select count(*) from jsonb_array_elements(p_participants) as p(value)) <>
     (select count(distinct p.value ->> 'player_id') from jsonb_array_elements(p_participants) as p(value)) then
    raise exception 'A player can only be included once.';
  end if;

  for v_player in select value from jsonb_array_elements(p_participants)
  loop
    begin
      v_requested_player_id := (v_player ->> 'player_id')::bigint;
    exception when others then
      raise exception 'Each selected player must have a valid id.';
    end;
    if v_requested_player_id < 0 then
      v_new_player_name := nullif(btrim(v_player ->> 'new_player_name'), '');
      if v_new_player_name is null then raise exception 'Name each new player before saving the play.'; end if;
      insert into public.player(user_id, name) values (v_user_id, v_new_player_name)
      returning player_id into v_player_id;
    else
      v_player_id := v_requested_player_id;
      if not exists (select 1 from public.player where user_id = v_user_id and player_id = v_player_id) then
        raise exception 'A selected player is not in your roster.';
      end if;
    end if;
    if jsonb_typeof(v_player -> 'scores') is distinct from 'object' then
      raise exception 'Player scores must be an object.';
    end if;

    v_total := 0;
    v_breakdown := '{}'::jsonb;
    v_player_complete := true;
    for v_row in select value from jsonb_array_elements(v_rows)
    loop
      v_row_id := v_row ->> 'id';
      v_score_text := v_player -> 'scores' ->> v_row_id;
      if v_score_text is null or btrim(v_score_text) = '' then
        v_player_complete := false;
        v_play_complete := false;
        continue;
      end if;
      begin
        v_score := v_score_text::numeric;
      exception when others then
        raise exception 'Every score must be numeric.';
      end;
      v_total := v_total + v_score;
      v_breakdown := v_breakdown || jsonb_build_object(v_row_id, v_score);
    end loop;
    v_computed := v_computed || jsonb_build_array(jsonb_build_object(
      'player_id', v_player_id,
      'score', case when v_player_complete then to_jsonb(v_total) else 'null'::jsonb end,
      'score_breakdown', v_breakdown
    ));
  end loop;

  if v_play_complete then
    if v_rule = 'highest' then
      select max((value ->> 'score')::numeric) into v_best from jsonb_array_elements(v_computed);
    else
      select min((value ->> 'score')::numeric) into v_best from jsonb_array_elements(v_computed);
    end if;
  end if;
  if p_play_id is null then
    insert into public.play(user_id, game_id, scorecard_id, played_at)
    values (v_user_id, p_game_id, v_scorecard_id, coalesce(p_played_at, now()))
    returning play_id into v_saved_play_id;
  else
    perform 1 from public.play where user_id = v_user_id and play_id = p_play_id for update;
    if not found then raise exception 'The play to update could not be found.'; end if;
    update public.play set game_id = p_game_id, scorecard_id = v_scorecard_id,
      played_at = coalesce(p_played_at, played_at)
    where user_id = v_user_id and play_id = p_play_id;
    delete from public.play_player where user_id = v_user_id and play_id = p_play_id;
    v_saved_play_id := p_play_id;
  end if;

  for v_result in select value from jsonb_array_elements(v_computed)
  loop
    insert into public.play_player(user_id, play_id, player_id, score, score_breakdown, is_winner)
    values (v_user_id, v_saved_play_id, (v_result ->> 'player_id')::bigint,
      (v_result ->> 'score')::numeric, v_result -> 'score_breakdown',
      case when v_play_complete then (v_result ->> 'score')::numeric = v_best else null end);
  end loop;
  return v_saved_play_id;
end;
$$;
create or replace function public.save_play_with_expansions(
  p_play_id bigint,
  p_game_id bigint,
  p_scorecard_id bigint,
  p_played_at timestamptz,
  p_participants jsonb,
  p_expansion_game_ids bigint[] default '{}'::bigint[]
)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id bigint := public.current_app_user_id();
  v_saved_play_id bigint;
  v_expansion_count integer;
  v_unique_expansion_count integer;
begin
  if v_user_id is null then
    raise exception 'A signed-in application profile is required.';
  end if;
  if not exists (
    select 1 from public.game
    where game_id = p_game_id and is_expansion is false
  ) then
    raise exception 'Choose a base game. Expansions must be added to a base game.';
  end if;

  select count(*)::integer, count(distinct expansion_game_id)::integer
  into v_expansion_count, v_unique_expansion_count
  from unnest(coalesce(p_expansion_game_ids, '{}'::bigint[])) as requested(expansion_game_id);
  if v_expansion_count <> v_unique_expansion_count then
    raise exception 'An expansion can only be selected once.';
  end if;
  if exists (
    select 1
    from unnest(coalesce(p_expansion_game_ids, '{}'::bigint[])) as requested(expansion_game_id)
    left join public.game as expansion on expansion.game_id = requested.expansion_game_id
    where expansion.game_id is null
      or expansion.is_expansion is distinct from true
      or (
        not exists (
          select 1 from public.user_expansion_base_game as link
          where link.user_id = v_user_id
            and link.expansion_game_id = expansion.game_id
            and link.base_game_id = p_game_id
        )
        and not (
          p_play_id is not null
          and exists (
            select 1
            from public.play_expansion as existing
            join public.play as prior_play
              on prior_play.user_id = existing.user_id and prior_play.play_id = existing.play_id
            where existing.user_id = v_user_id
              and existing.play_id = p_play_id
              and existing.expansion_game_id = expansion.game_id
              and prior_play.game_id = p_game_id
          )
        )
      )
  ) then
    raise exception 'Choose expansions linked to this base game.';
  end if;

  v_saved_play_id := public.save_play_with_scores(
    p_play_id, p_game_id, p_scorecard_id, p_played_at, p_participants
  );

  delete from public.play_expansion
  where user_id = v_user_id and play_id = v_saved_play_id;
  insert into public.play_expansion(user_id, play_id, expansion_game_id)
  select v_user_id, v_saved_play_id, requested.expansion_game_id
  from unnest(coalesce(p_expansion_game_ids, '{}'::bigint[])) as requested(expansion_game_id);

  return v_saved_play_id;
end;
$$;
create or replace function public.set_expansion_base_game_link(
  p_expansion_game_id bigint,
  p_base_game_id bigint,
  p_linked boolean
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id bigint := public.current_app_user_id();
begin
  if v_user_id is null then
    raise exception 'A signed-in application profile is required.';
  end if;
  if not exists (
    select 1 from public.game
    where game_id = p_expansion_game_id and is_expansion is true
  ) then
    raise exception 'Choose an expansion.';
  end if;
  if not exists (
    select 1 from public.user_collection
    where user_id = v_user_id and game_id = p_expansion_game_id and own is true
  ) then
    raise exception 'The expansion must be in your collection.';
  end if;
  if p_linked is not true then
    delete from public.user_expansion_base_game
    where user_id = v_user_id and expansion_game_id = p_expansion_game_id
      and base_game_id = p_base_game_id;
    return;
  end if;
  if p_base_game_id is null then
    raise exception 'Choose a base game.';
  end if;
  if not exists (
    select 1 from public.game
    where game_id = p_base_game_id and is_expansion is false
  ) then
    raise exception 'Choose a base game.';
  end if;
  if not exists (
    select 1 from public.user_collection
    where user_id = v_user_id and game_id = p_base_game_id and own is true
  ) then
    raise exception 'The base game must be in your collection.';
  end if;

  insert into public.user_expansion_base_game(user_id, expansion_game_id, base_game_id)
  values (v_user_id, p_expansion_game_id, p_base_game_id)
  on conflict (user_id, expansion_game_id, base_game_id) do nothing;
end;
$$;
create index if not exists game_name_idx on public.game using gin (to_tsvector('simple', name));
create index if not exists game_mechanic_name_idx on public.game_mechanic(mechanic_name);
create index if not exists game_subcategory_name_idx on public.game_subcategory(subcategory_name);
drop function if exists public.random_catalog_game(text, text, text[], text[]);
drop function if exists public.random_catalog_game(text, text, text[], text[], integer, text, integer, bigint[], integer);
create or replace function public.random_catalog_game(
  p_name_query text default null,
  p_expansion_filter text default 'all',
  p_categories text[] default '{}'::text[],
  p_mechanics text[] default '{}'::text[],
  p_player_count integer default null,
  p_player_count_mode text default 'supports',
  p_max_playtime integer default null,
  p_excluded_game_ids bigint[] default '{}'::bigint[],
  p_candidate_limit integer default 12,
  p_top100_only boolean default false
)
returns setof public.game
language plpgsql
volatile
security invoker
set search_path = pg_catalog, public
as $$
begin
  if p_expansion_filter not in ('all', 'base', 'expansions') then
    raise exception 'Choose a valid expansion filter.';
  end if;
  if p_player_count is not null and p_player_count not between 1 and 30 then
    raise exception 'Choose a player count between 1 and 30.';
  end if;
  if p_player_count_mode not in ('supports', 'exact') then
    raise exception 'Choose a valid player count mode.';
  end if;
  if p_max_playtime is not null and p_max_playtime not between 1 and 1440 then
    raise exception 'Choose a play time between 1 and 1440 minutes.';
  end if;
  if p_candidate_limit not between 1 and 30 then
    raise exception 'Candidate limit must be between 1 and 30.';
  end if;

  return query
  select g.*
  from public.game as g
  where (nullif(btrim(p_name_query), '') is null or g.name ilike '%' || btrim(p_name_query) || '%')
    and (not p_top100_only or g.bgg_rank between 1 and 100)
    and (p_expansion_filter = 'all'
      or g.is_expansion is null
      or (p_expansion_filter = 'base' and g.is_expansion is false)
      or (p_expansion_filter = 'expansions' and g.is_expansion is true))
    and (p_player_count is null
      or g.min_players is null
      or g.max_players is null
      or (p_player_count_mode = 'exact'
        and g.min_players = p_player_count
        and g.max_players = p_player_count)
      or (p_player_count_mode = 'supports'
        and g.min_players <= p_player_count
        and g.max_players >= p_player_count))
    and (p_max_playtime is null
      or coalesce(g.community_max_playtime, g.manufacturer_playtime, g.community_min_playtime) is null
      or coalesce(g.community_max_playtime, g.manufacturer_playtime, g.community_min_playtime) <= p_max_playtime)
    and (coalesce(cardinality(p_categories), 0) = 0
      or exists (
        select 1 from public.game_subcategory as category
        where category.game_id = g.game_id and category.subcategory_name = any(p_categories)
      )
      or not exists (
        select 1 from public.game_subcategory as known_category where known_category.game_id = g.game_id
      ))
    and (coalesce(cardinality(p_mechanics), 0) = 0
      or exists (
        select 1 from public.game_mechanic as mechanic
        where mechanic.game_id = g.game_id and mechanic.mechanic_name = any(p_mechanics)
      )
      or not exists (
        select 1 from public.game_mechanic as known_mechanic where known_mechanic.game_id = g.game_id
      ))
    and not (g.game_id = any(coalesce(p_excluded_game_ids, '{}'::bigint[])))
  order by random()
  limit p_candidate_limit;
end;
$$;
drop function if exists public.sync_bgg_ranks(jsonb);
create or replace function public.sync_bgg_ranks(p_rows jsonb, p_refresh_catalog boolean default false)
returns integer
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  updated_count integer;
begin
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Rank updates must be a JSON array.';
  end if;
  if p_refresh_catalog then
    insert into public.game as game (game_id, name, bgg_rank)
    select ranked.game_id, btrim(ranked.name), ranked.bgg_rank
    from jsonb_to_recordset(p_rows) as ranked(game_id bigint, name text, bgg_rank integer)
    where ranked.game_id > 0
      and nullif(btrim(ranked.name), '') is not null
      and (ranked.bgg_rank is null or ranked.bgg_rank >= 0)
    on conflict (game_id) do update
      set name = excluded.name,
          bgg_rank = coalesce(excluded.bgg_rank, game.bgg_rank);
  else
    update public.game as game
    set bgg_rank = ranked.bgg_rank
    from jsonb_to_recordset(p_rows) as ranked(game_id bigint, name text, bgg_rank integer)
    where game.game_id = ranked.game_id
      and ranked.bgg_rank is not null
      and ranked.bgg_rank >= 0;
  end if;
  get diagnostics updated_count = row_count;
  return updated_count;
end;
$$;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage on schema public to anon, authenticated;
grant select on table public.game to anon, authenticated;
grant usage on schema public to service_role;
grant select on table public."user" to authenticated;
grant select, insert, update, delete on table public.user_collection to authenticated;
grant all on table public."user", public.user_collection, public.game to service_role;
revoke all on table public."user", public.user_collection from anon;
alter table public.game enable row level security;
alter table public."user" enable row level security;
alter table public.user_collection enable row level security;
alter table public.player enable row level security;
alter table public.scorecard enable row level security;
alter table public.user_game_scorecard_default enable row level security;
alter table public.play enable row level security;
alter table public.play_player enable row level security;
alter table public.play_expansion enable row level security;
alter table public.user_expansion_base_game enable row level security;
alter table public.bgg_hotness_subscriptions enable row level security;
alter table public.mechanic enable row level security;
alter table public.game_mechanic enable row level security;
alter table public.subcategory enable row level security;
alter table public.game_subcategory enable row level security;
drop policy if exists website_read_games on public.game;
create policy website_read_games on public.game for select to anon using (true);
drop policy if exists authenticated_read_games on public.game;
create policy authenticated_read_games on public.game for select to authenticated using (true);
drop policy if exists authenticated_read_mechanics on public.mechanic;
create policy authenticated_read_mechanics on public.mechanic for select to authenticated using (true);
drop policy if exists authenticated_read_game_mechanics on public.game_mechanic;
create policy authenticated_read_game_mechanics on public.game_mechanic for select to authenticated using (true);
drop policy if exists authenticated_read_subcategories on public.subcategory;
create policy authenticated_read_subcategories on public.subcategory for select to authenticated using (true);
drop policy if exists authenticated_read_game_subcategories on public.game_subcategory;
create policy authenticated_read_game_subcategories on public.game_subcategory for select to authenticated using (true);
grant select on public.mechanic, public.game_mechanic, public.subcategory, public.game_subcategory to authenticated;

create or replace function public.current_app_user_id()
returns bigint
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select u.user_id from public."user" as u
  where u.auth_user_id = (select auth.uid())
  limit 1
$$;
revoke all on function public.current_app_user_id() from public, anon;
grant execute on function public.current_app_user_id() to authenticated;

drop policy if exists authenticated_read_own_user on public."user";
create policy authenticated_read_own_user on public."user"
  for select to authenticated using (auth_user_id = (select auth.uid()));
drop policy if exists authenticated_update_own_user on public."user";
create policy authenticated_update_own_user on public."user"
  for update to authenticated
  using (auth_user_id = (select auth.uid()))
  with check (auth_user_id = (select auth.uid()));
drop policy if exists authenticated_read_own_collection on public.user_collection;
create policy authenticated_read_own_collection on public.user_collection
  for select to authenticated using (user_id = (select public.current_app_user_id()));
drop policy if exists authenticated_insert_own_collection on public.user_collection;
create policy authenticated_insert_own_collection on public.user_collection
  for insert to authenticated with check (user_id = (select public.current_app_user_id()));
drop policy if exists authenticated_update_own_collection on public.user_collection;
create policy authenticated_update_own_collection on public.user_collection
  for update to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));
drop policy if exists authenticated_delete_own_collection on public.user_collection;
create policy authenticated_delete_own_collection on public.user_collection
  for delete to authenticated using (user_id = (select public.current_app_user_id()));
drop policy if exists website_read_users on public."user";
drop policy if exists website_read_collection on public.user_collection;
drop policy if exists user_owns_player_rows on public.player;
create policy user_owns_player_rows on public.player
  for all to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));
drop policy if exists user_owns_scorecard_rows on public.scorecard;
create policy user_owns_scorecard_rows on public.scorecard
  for all to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));
drop policy if exists user_owns_game_scorecard_defaults on public.user_game_scorecard_default;
create policy user_owns_game_scorecard_defaults on public.user_game_scorecard_default
  for all to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));
drop policy if exists user_owns_play_rows on public.play;
create policy user_owns_play_rows on public.play
  for all to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));
drop policy if exists user_owns_play_player_rows on public.play_player;
create policy user_owns_play_player_rows on public.play_player
  for all to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));
drop policy if exists user_owns_play_expansion_rows on public.play_expansion;
create policy user_owns_play_expansion_rows on public.play_expansion
  for all to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));
drop policy if exists user_owns_expansion_base_game_rows on public.user_expansion_base_game;
create policy user_owns_expansion_base_game_rows on public.user_expansion_base_game
  for all to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));
drop policy if exists user_owns_bgg_hotness_subscription on public.bgg_hotness_subscriptions;
create policy user_owns_bgg_hotness_subscription
  on public.bgg_hotness_subscriptions for all to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));
revoke all on table public.player, public.scorecard, public.user_game_scorecard_default, public.play, public.play_player, public.play_expansion, public.user_expansion_base_game from anon;
grant select, insert, update, delete on table public.player, public.scorecard, public.user_game_scorecard_default, public.play, public.play_player to authenticated;
grant select on table public.play_expansion to authenticated;
grant select on table public.user_expansion_base_game to authenticated;
revoke insert, update, delete on table public.user_expansion_base_game from authenticated;
revoke all on table public.bgg_hotness_subscriptions from anon;
grant select, insert, update, delete on table public.bgg_hotness_subscriptions to authenticated;
grant all on table public.bgg_hotness_subscriptions to service_role;
grant update (default_scorecard_id) on public."user" to authenticated;
grant update (bgg_username) on public."user" to authenticated;
grant update (username, avatar_path) on public."user" to authenticated;
revoke all on function public.save_play_with_scores(bigint, bigint, bigint, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function public.save_play_with_expansions(bigint, bigint, bigint, timestamptz, jsonb, bigint[]) from public, anon;
grant execute on function public.save_play_with_expansions(bigint, bigint, bigint, timestamptz, jsonb, bigint[]) to authenticated;
revoke all on function public.set_expansion_base_game_link(bigint, bigint, boolean) from public, anon;
grant execute on function public.set_expansion_base_game_link(bigint, bigint, boolean) to authenticated;
revoke all on function public.random_catalog_game(text, text, text[], text[], integer, text, integer, bigint[], integer, boolean) from public, anon;
grant execute on function public.random_catalog_game(text, text, text[], text[], integer, text, integer, bigint[], integer, boolean) to authenticated;
revoke all on function public.sync_bgg_ranks(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.sync_bgg_ranks(jsonb, boolean) to service_role;
revoke all on function public.sync_user_collection_numplays(bigint, bigint) from public, anon, authenticated;
revoke all on function public.sync_numplays_after_play_change() from public, anon, authenticated;
revoke all on function public.sync_numplays_before_collection_change() from public, anon, authenticated;
grant execute on function public.sync_user_collection_numplays(bigint, bigint) to service_role;
grant execute on function public.sync_numplays_after_play_change() to service_role;
grant execute on function public.sync_numplays_before_collection_change() to service_role;

create or replace function public.lookup_auth_email_by_username(p_username text)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select u.email from public."user" as u
  where u.auth_user_id is not null and lower(u.username) = lower(p_username)
  limit 1
$$;
revoke all on function public.lookup_auth_email_by_username(text) from public, anon, authenticated;
grant execute on function public.lookup_auth_email_by_username(text) to service_role;

create or replace function public.is_username_available(p_username text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select case
    when btrim(coalesce(p_username, '')) !~ '^[A-Za-z0-9_.-]{3,32}$' then false
    else not exists (
      select 1 from public."user" as u
      where lower(u.username) = lower(btrim(p_username))
    )
  end
$$;
revoke all on function public.is_username_available(text) from public;
grant execute on function public.is_username_available(text) to anon, authenticated;

create or replace function public.add_game_to_my_collection(p_game_id bigint)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  app_user_id bigint := public.current_app_user_id();
begin
  if app_user_id is null then
    raise exception 'A signed-in application profile is required.';
  end if;
  insert into public.user_collection (user_id, game_id, numplays, own)
  values (app_user_id, p_game_id, 0, true)
  on conflict (user_id, game_id) do update set own = true;
end;
$$;
revoke all on function public.add_game_to_my_collection(bigint) from public, anon;
grant execute on function public.add_game_to_my_collection(bigint) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-pictures', 'profile-pictures', false, 5242880,
        array['image/jpeg', 'image/png', 'image/webp']::text[])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists profile_picture_read_own on storage.objects;
create policy profile_picture_read_own on storage.objects for select to authenticated
  using (bucket_id = 'profile-pictures' and (storage.foldername(name))[1] = (select auth.uid()::text));
drop policy if exists profile_picture_insert_own on storage.objects;
create policy profile_picture_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-pictures' and (storage.foldername(name))[1] = (select auth.uid()::text));
drop policy if exists profile_picture_update_own on storage.objects;
create policy profile_picture_update_own on storage.objects for update to authenticated
  using (bucket_id = 'profile-pictures' and (storage.foldername(name))[1] = (select auth.uid()::text))
  with check (bucket_id = 'profile-pictures' and (storage.foldername(name))[1] = (select auth.uid()::text));
drop policy if exists profile_picture_delete_own on storage.objects;
create policy profile_picture_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'profile-pictures' and (storage.foldername(name))[1] = (select auth.uid()::text));

notify pgrst, 'reload schema';
