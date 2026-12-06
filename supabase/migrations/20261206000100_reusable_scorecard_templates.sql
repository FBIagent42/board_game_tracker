-- A saved scorecard is a reusable template, so multiple plays may refer to it.
alter table public.play
  drop constraint if exists play_scorecard_id_key;

notify pgrst, 'reload schema';
