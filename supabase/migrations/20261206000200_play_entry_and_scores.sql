-- Store a user's preferred template and each player's per-row score values.
alter table public."user"
  add column if not exists default_scorecard_id bigint;
grant update (default_scorecard_id) on public."user" to authenticated;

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

-- The basic one-row, high-score-wins template is seeded once per user on demand.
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
      'type', 'template',
      'preset', 'game-default',
      'name', 'Game preset',
      'rows', jsonb_build_array(jsonb_build_object('id', 'round-1', 'name', 'Round 1')),
      'winner', 'highest'
    ))
    on conflict (user_id) where (scorecard ->> 'preset') = 'game-default' do nothing
    returning scorecard_id into v_scorecard_id;
    if v_scorecard_id is null then
      select scorecard_id into v_scorecard_id
      from public.scorecard
      where user_id = v_user_id and scorecard ->> 'preset' = 'game-default';
    end if;
  else
    v_scorecard_id := p_scorecard_id;
  end if;

  select scorecard into v_template
  from public.scorecard
  where user_id = v_user_id and scorecard_id = v_scorecard_id;
  if not found then
    raise exception 'Choose one of your scorecard templates.';
  end if;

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
  ) then
    raise exception 'Every scoring row must have an id.';
  end if;
  if (select count(*) from jsonb_array_elements(v_rows)) <>
     (select count(distinct value ->> 'id') from jsonb_array_elements(v_rows)) then
    raise exception 'Scoring row ids must be unique.';
  end if;

  if (
    select count(*) from jsonb_array_elements(p_participants) as p(value)
  ) <> (
    select count(distinct p.value ->> 'player_id')
    from jsonb_array_elements(p_participants) as p(value)
  ) then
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
      if v_new_player_name is null then
        raise exception 'Name each new player before saving the play.';
      end if;
      insert into public.player (user_id, name)
      values (v_user_id, v_new_player_name)
      returning player_id into v_player_id;
    else
      v_player_id := v_requested_player_id;
      if not exists (
        select 1 from public.player
        where user_id = v_user_id and player_id = v_player_id
      ) then
        raise exception 'A selected player is not in your roster.';
      end if;
    end if;
    if jsonb_typeof(v_player -> 'scores') is distinct from 'object' then
      raise exception 'Each player needs a score for every scoring row.';
    end if;

    v_total := 0;
    v_breakdown := '{}'::jsonb;
    for v_row in select value from jsonb_array_elements(v_rows)
    loop
      v_row_id := v_row ->> 'id';
      v_score_text := v_player -> 'scores' ->> v_row_id;
      if v_score_text is null or btrim(v_score_text) = '' then
        raise exception 'Enter a score for every player and scoring row.';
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
      'score', v_total,
      'score_breakdown', v_breakdown
    ));
  end loop;

  if v_rule = 'highest' then
    select max((value ->> 'score')::numeric) into v_best
    from jsonb_array_elements(v_computed);
  else
    select min((value ->> 'score')::numeric) into v_best
    from jsonb_array_elements(v_computed);
  end if;

  if p_play_id is null then
    insert into public.play (user_id, game_id, scorecard_id, played_at)
    values (v_user_id, p_game_id, v_scorecard_id, coalesce(p_played_at, now()))
    returning play_id into v_saved_play_id;
  else
    perform 1 from public.play
    where user_id = v_user_id and play_id = p_play_id
    for update;
    if not found then
      raise exception 'The play to update could not be found.';
    end if;
    update public.play
    set game_id = p_game_id,
        scorecard_id = v_scorecard_id,
        played_at = coalesce(p_played_at, played_at)
    where user_id = v_user_id and play_id = p_play_id;
    delete from public.play_player
    where user_id = v_user_id and play_id = p_play_id;
    v_saved_play_id := p_play_id;
  end if;

  for v_result in select value from jsonb_array_elements(v_computed)
  loop
    insert into public.play_player (
      user_id, play_id, player_id, score, score_breakdown, is_winner
    ) values (
      v_user_id,
      v_saved_play_id,
      (v_result ->> 'player_id')::bigint,
      (v_result ->> 'score')::numeric,
      v_result -> 'score_breakdown',
      (v_result ->> 'score')::numeric = v_best
    );
  end loop;

  return v_saved_play_id;
end;
$$;

revoke all on function public.save_play_with_scores(bigint, bigint, bigint, timestamptz, jsonb)
  from public, anon;
grant execute on function public.save_play_with_scores(bigint, bigint, bigint, timestamptz, jsonb)
  to authenticated;

notify pgrst, 'reload schema';
