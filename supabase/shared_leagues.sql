-- League links: one connected person shares their league, leaguemates open the link with no ESPN login.
-- Run once in Supabase -> SQL Editor. Safe to run again.
--
-- Nobody can read or list this table directly. The only ways in are the three functions below:
-- open a league if you know its code, create one, or update one if you hold its secret key.
-- ESPN login cookies are never part of a shared league.

create table if not exists public.shared_leagues (
  code       text primary key check (code ~ '^[A-Za-z0-9]{12}$'),
  key_hash   text not null,
  data       text not null check (char_length(data) <= 900000),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table public.shared_leagues enable row level security;
revoke all on public.shared_leagues from anon, authenticated;

create or replace function public.shared_league_get(p_code text)
returns table (data text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.data, s.updated_at from public.shared_leagues s where s.code = p_code;
$$;

create or replace function public.shared_league_create(p_code text, p_key text, p_data text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if char_length(p_key) < 24 then return false; end if;
  -- leagues nobody has refreshed for 300 days are dropped
  delete from public.shared_leagues where updated_at < now() - interval '300 days';
  insert into public.shared_leagues (code, key_hash, data)
  values (p_code, encode(sha256(convert_to(p_key, 'UTF8')), 'hex'), p_data);
  return true;
end $$;

create or replace function public.shared_league_update(p_code text, p_key text, p_data text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.shared_leagues set data = p_data, updated_at = now()
  where code = p_code and key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  return found;
end $$;

create or replace function public.shared_league_delete(p_code text, p_key text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  delete from public.shared_leagues
  where code = p_code and key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  return found;
end $$;

revoke all on function public.shared_league_get(text), public.shared_league_create(text, text, text),
  public.shared_league_update(text, text, text), public.shared_league_delete(text, text) from public;
grant execute on function public.shared_league_get(text), public.shared_league_create(text, text, text),
  public.shared_league_update(text, text, text), public.shared_league_delete(text, text) to anon, authenticated;
