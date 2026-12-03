-- 0001_core.sql — core schema (POC scope)
-- Multi-sport: discipline defaults + per-tournament rules live in jsonb (validated by Zod in the app).
-- Isolation: every business table carries tournament_id; cross-tournament links are blocked by composite FKs.

create extension if not exists btree_gist;

-- ---------------------------------------------------------------------------
-- profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  is_platform_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- disciplines (sport-agnostic defaults)
-- ---------------------------------------------------------------------------
create table public.disciplines (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  default_rules jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- tournaments
-- rules example keys: pool_count, match_duration_minutes, break_minutes, scoring, standings
-- ---------------------------------------------------------------------------
create table public.tournaments (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  discipline_id uuid not null references public.disciplines (id),
  starts_at timestamptz not null,
  venue text,
  capacity integer check (capacity > 0),
  rules jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'open', 'running', 'done')),
  is_public boolean not null default false,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint rules_is_object check (jsonb_typeof(rules) = 'object'),
  -- D5: number of pools is configurable (integer >= 1)
  constraint rules_pool_count_valid check (
    case when rules ? 'pool_count'
      then jsonb_typeof(rules -> 'pool_count') = 'number' and (rules ->> 'pool_count') ~ '^[1-9][0-9]*$'
      else true
    end
  )
);

-- ---------------------------------------------------------------------------
-- per-tournament roles (a user may hold different roles in different tournaments)
-- Platform admin is NOT a tournament role: see profiles.is_platform_admin.
-- ---------------------------------------------------------------------------
create table public.tournament_members (
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('organizer', 'team_manager')),
  created_at timestamptz not null default now(),
  primary key (tournament_id, user_id, role)
);
create index tournament_members_user_idx on public.tournament_members (user_id);

-- ---------------------------------------------------------------------------
-- pools, fields, teams, matches
-- unique (id, tournament_id) enables composite FKs that prevent cross-tournament references
-- ---------------------------------------------------------------------------
create table public.pools (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  name text not null,
  position integer not null check (position >= 1),
  unique (id, tournament_id),
  unique (tournament_id, position)
);

create table public.fields (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  name text not null,
  is_available boolean not null default true,
  unique (id, tournament_id),
  unique (tournament_id, name)
);

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  pool_id uuid,
  manager_id uuid references public.profiles (id) on delete set null,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  contact_email text not null check (contact_email ~* '^[^@\s]+@[^@\s]+$'),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected', 'waitlisted', 'withdrawn')),
  created_at timestamptz not null default now(),
  unique (id, tournament_id),
  unique (tournament_id, name),
  foreign key (pool_id, tournament_id) references public.pools (id, tournament_id)
    on delete set null (pool_id)
);
create index teams_tournament_idx on public.teams (tournament_id);
create index teams_manager_idx on public.teams (manager_id);

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  pool_id uuid,
  field_id uuid,
  team_a uuid not null,
  team_b uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'in_progress', 'done', 'cancelled')),
  score_a integer check (score_a >= 0),
  score_b integer check (score_b >= 0),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (team_a <> team_b),
  foreign key (pool_id, tournament_id) references public.pools (id, tournament_id)
    on delete set null (pool_id),
  foreign key (field_id, tournament_id) references public.fields (id, tournament_id)
    on delete set null (field_id),
  foreign key (team_a, tournament_id) references public.teams (id, tournament_id),
  foreign key (team_b, tournament_id) references public.teams (id, tournament_id),
  -- one field cannot host two overlapping (non-cancelled) matches
  constraint matches_no_field_overlap exclude using gist (
    field_id with =,
    tstzrange(starts_at, ends_at) with &&
  ) where (status <> 'cancelled')
);
create index matches_tournament_idx on public.matches (tournament_id, starts_at);
create index matches_team_a_idx on public.matches (team_a);
create index matches_team_b_idx on public.matches (team_b);
