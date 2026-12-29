-- =============================================================================
-- RailMates - Hardened Supabase PostgreSQL Schema, Triggers, RLS & RPC Functions
-- =============================================================================
-- How to use:
-- 1. Open your Supabase project dashboard.
-- 2. Go to SQL Editor -> New query.
-- 3. Paste this entire file and click Run.
--
-- Notes:
-- - Supported stations are strictly ADI, SBI, and BRC (easy to expand later).
-- - RailMates does NOT book vehicles, store driver data, or process payments.
-- - Destinations store name + optional latitude/longitude (ready for Leaflet + OSM).
-- - Private contact details (like emails) are NEVER exposed to other passengers.
-- - Do NOT paste your service_role key into frontend files.
-- =============================================================================

-- Required for cryptographic helpers (gen_random_uuid() is built into PostgreSQL 13+)
create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. STATIONS (Future-ready lookup table; initially ONLY ADI, SBI, BRC)
-- -----------------------------------------------------------------------------
create table if not exists public.stations (
  code text primary key check (code ~ '^[A-Z]{2,5}$'),
  name text not null check (char_length(trim(name)) between 2 and 120),
  city text not null check (char_length(trim(city)) between 2 and 80),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Seed ONLY the 3 supported stations. Safe to re-run.
insert into public.stations (code, name, city, latitude, longitude, is_active)
values
  ('ADI', 'Ahmedabad Junction', 'Ahmedabad', 23.0258, 72.6003, true),
  ('SBI', 'Sabarmati Junction', 'Ahmedabad', 23.0762, 72.5831, true),
  ('BRC', 'Vadodara Junction',  'Vadodara',  22.3106, 73.1806, true)
on conflict (code) do update
  set name = excluded.name,
      city = excluded.city,
      latitude = excluded.latitude,
      longitude = excluded.longitude,
      is_active = excluded.is_active;

alter table public.stations enable row level security;

revoke all on table public.stations from public, anon, authenticated;
grant select on table public.stations to anon, authenticated;

drop policy if exists "Stations are viewable by everyone" on public.stations;
create policy "Stations are viewable by everyone"
  on public.stations for select
  using (is_active = true);

-- -----------------------------------------------------------------------------
-- 2. PROFILES (Linked 1:1 with Supabase Auth users)
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) between 2 and 100),
  email text not null unique check (char_length(trim(email)) >= 5),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Lock down table privileges:
-- - Clients cannot read other users' profiles or emails.
-- - Clients cannot directly INSERT/DELETE profiles (handled by auth.users trigger).
-- - Clients can ONLY update full_name on their own profile (not id, email, created_at).
revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;
grant update (full_name) on table public.profiles to authenticated;

drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "Users can insert own profile" on public.profiles;
drop policy if exists "Disable direct profile inserts" on public.profiles;
create policy "Disable direct profile inserts"
  on public.profiles for insert
  with check (false);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- Automatically create a profile row whenever a new user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text;
  v_email text;
begin
  v_email := lower(trim(coalesce(new.email, '')));
  if v_email = '' then
    raise exception 'Email address is required to create a RailMates profile.';
  end if;

  v_name := trim(coalesce(new.raw_user_meta_data ->> 'full_name', split_part(v_email, '@', 1)));
  if char_length(v_name) < 2 then
    v_name := 'RailMate';
  end if;

  insert into public.profiles (id, full_name, email)
  values (new.id, left(v_name, 100), v_email)
  on conflict (id) do update
    set full_name = excluded.full_name,
        email = excluded.email;

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- -----------------------------------------------------------------------------
-- 3. JOURNEYS (Inside Train & On Platform passenger trips)
-- -----------------------------------------------------------------------------
create table if not exists public.journeys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  journey_type text not null check (journey_type in ('inside_train', 'on_platform')),
  train_number text,
  arrival_station_code text not null references public.stations (code),
  arrival_date date not null,
  arrival_time time not null,
  destination_name text not null check (char_length(trim(destination_name)) between 2 and 160),
  destination_lat double precision check (destination_lat is null or destination_lat between -90 and 90),
  destination_lng double precision check (destination_lng is null or destination_lng between -180 and 180),
  passenger_count integer not null check (passenger_count between 1 and 4),
  luggage text not null check (luggage in ('light', 'medium', 'heavy')),
  waiting_flexibility integer check (waiting_flexibility is null or waiting_flexibility in (10, 20, 30, 45, 60)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint journeys_train_number_required check (
    journey_type = 'on_platform'
    or (train_number is not null and trim(train_number) ~ '^[A-Za-z0-9-]{4,10}$')
  ),
  constraint journeys_lat_lng_paired check (
    (destination_lat is null) = (destination_lng is null)
  )
);

create index if not exists idx_journeys_user_id on public.journeys (user_id);
create index if not exists idx_journeys_station_date on public.journeys (arrival_station_code, arrival_date);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public, anon, authenticated;

drop trigger if exists trg_journeys_updated_at on public.journeys;
create trigger trg_journeys_updated_at
  before update on public.journeys
  for each row execute function public.set_updated_at();

alter table public.journeys enable row level security;

revoke all on table public.journeys from public, anon, authenticated;
grant select, insert, update, delete on table public.journeys to authenticated;

drop policy if exists "Users can view own journeys" on public.journeys;
create policy "Users can view own journeys"
  on public.journeys for select
  using (auth.uid() = user_id);

drop policy if exists "Users can create own journeys" on public.journeys;
create policy "Users can create own journeys"
  on public.journeys for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own journeys" on public.journeys;
create policy "Users can update own journeys"
  on public.journeys for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own journeys" on public.journeys;
create policy "Users can delete own journeys"
  on public.journeys for delete
  using (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 4. GROUPS (Small ride-sharing coordination groups)
-- -----------------------------------------------------------------------------
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  journey_id uuid references public.journeys (id) on delete set null,
  arrival_station_code text not null references public.stations (code),
  arrival_date date not null,
  arrival_time time not null,
  destination_name text not null check (char_length(trim(destination_name)) between 2 and 160),
  destination_lat double precision check (destination_lat is null or destination_lat between -90 and 90),
  destination_lng double precision check (destination_lng is null or destination_lng between -180 and 180),
  meeting_point text not null check (char_length(trim(meeting_point)) between 2 and 120),
  custom_meeting_point text check (custom_meeting_point is null or char_length(trim(custom_meeting_point)) between 2 and 160),
  luggage_level text not null default 'medium' check (luggage_level in ('light', 'medium', 'heavy')),
  waiting_flexibility integer check (waiting_flexibility is null or waiting_flexibility in (10, 20, 30, 45, 60)),
  note text check (note is null or char_length(note) <= 240),
  max_capacity integer not null default 4 check (max_capacity between 2 and 6),
  status text not null default 'open' check (status in ('open', 'full', 'closed')),
  created_at timestamptz not null default now(),
  constraint groups_custom_meeting_required check (
    (meeting_point = 'Other' and custom_meeting_point is not null and char_length(trim(custom_meeting_point)) between 2 and 160)
    or (meeting_point <> 'Other' and custom_meeting_point is null)
  ),
  constraint groups_lat_lng_paired check (
    (destination_lat is null) = (destination_lng is null)
  )
);

create index if not exists idx_groups_station_date_status
  on public.groups (arrival_station_code, arrival_date, status);

-- -----------------------------------------------------------------------------
-- 5. GROUP MEMBERS
-- -----------------------------------------------------------------------------
create table if not exists public.group_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  journey_id uuid references public.journeys (id) on delete set null,
  passenger_count integer not null check (passenger_count between 1 and 4),
  joined_at timestamptz not null default now(),
  constraint group_members_unique_member unique (group_id, user_id)
);

create index if not exists idx_group_members_group_id on public.group_members (group_id);
create index if not exists idx_group_members_user_id on public.group_members (user_id);

-- -----------------------------------------------------------------------------
-- 6. GROUP MESSAGES (Private coordination chat, ONLY for group members)
-- -----------------------------------------------------------------------------
create table if not exists public.group_messages (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  message text not null check (char_length(trim(message)) between 1 and 500),
  created_at timestamptz not null default now()
);

create index if not exists idx_group_messages_group_created
  on public.group_messages (group_id, created_at);

-- -----------------------------------------------------------------------------
-- 7. MEMBERSHIP HELPER (Strictly scoped to auth.uid() — no caller user_id!)
-- -----------------------------------------------------------------------------
-- Drop old policies first so dropping any legacy 2-arg is_group_member(uuid, uuid) succeeds cleanly.
drop policy if exists "Members and creators can view groups" on public.groups;
drop policy if exists "Only group members can view member list" on public.group_members;
drop policy if exists "Only group members can read messages" on public.group_messages;
drop policy if exists "Only group members can post messages" on public.group_messages;
drop policy if exists "Authors can delete own messages" on public.group_messages;
drop policy if exists "Disable message updates" on public.group_messages;

-- Remove any legacy overload that accepted a caller-supplied p_user_id
drop function if exists public.is_group_member(uuid, uuid);

-- Helper: checks whether the CURRENT authenticated user belongs to p_group_id.
-- Always uses auth.uid() internally so users can NEVER probe other users' memberships.
create or replace function public.is_group_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.group_members gm
      where gm.group_id = p_group_id
        and gm.user_id = auth.uid()
    );
$$;

revoke all on function public.is_group_member(uuid) from public, anon;
grant execute on function public.is_group_member(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. ROW LEVEL SECURITY & PRIVILEGES FOR GROUPS, MEMBERS & MESSAGES
-- -----------------------------------------------------------------------------

-- GROUPS
alter table public.groups enable row level security;

-- All mutations MUST go through atomic SECURITY DEFINER RPCs (no direct client writes).
revoke all on table public.groups from public, anon, authenticated;
grant select on table public.groups to authenticated;

-- Only creators and current members can directly read full group rows.
-- Non-members discover safe summaries via search_matching_groups() and get_group_overview().
create policy "Members and creators can view groups"
  on public.groups for select
  using (auth.uid() = creator_id or public.is_group_member(id));

drop policy if exists "Disable direct group inserts" on public.groups;
create policy "Disable direct group inserts"
  on public.groups for insert
  with check (false);

drop policy if exists "Only creators can update groups" on public.groups;
drop policy if exists "Disable direct group updates" on public.groups;
create policy "Disable direct group updates"
  on public.groups for update
  using (false)
  with check (false);

drop policy if exists "Only creators can delete groups" on public.groups;
drop policy if exists "Disable direct group deletes" on public.groups;
create policy "Disable direct group deletes"
  on public.groups for delete
  using (false);

-- GROUP MEMBERS
alter table public.group_members enable row level security;

-- All joins/leaves MUST go through atomic RPCs so locks, capacity, and status stay consistent.
revoke all on table public.group_members from public, anon, authenticated;
grant select on table public.group_members to authenticated;

create policy "Only group members can view member list"
  on public.group_members for select
  using (public.is_group_member(group_id));

drop policy if exists "Disable direct member inserts" on public.group_members;
create policy "Disable direct member inserts"
  on public.group_members for insert
  with check (false);

drop policy if exists "Disable direct member updates" on public.group_members;
create policy "Disable direct member updates"
  on public.group_members for update
  using (false)
  with check (false);

drop policy if exists "Disable direct member deletes" on public.group_members;
create policy "Disable direct member deletes"
  on public.group_members for delete
  using (false);

-- GROUP MESSAGES
alter table public.group_messages enable row level security;

revoke all on table public.group_messages from public, anon, authenticated;
grant select, insert, delete on table public.group_messages to authenticated;

create policy "Only group members can read messages"
  on public.group_messages for select
  using (public.is_group_member(group_id));

create policy "Only group members can post messages"
  on public.group_messages for insert
  with check (
    auth.uid() = user_id
    and public.is_group_member(group_id)
  );

create policy "Disable message updates"
  on public.group_messages for update
  using (false)
  with check (false);

create policy "Authors can delete own messages"
  on public.group_messages for delete
  using (
    auth.uid() = user_id
    and public.is_group_member(group_id)
  );

-- -----------------------------------------------------------------------------
-- 9. DEFENSE-IN-DEPTH CAPACITY & STATUS TRIGGERS
-- -----------------------------------------------------------------------------

-- Prevent reducing groups.max_capacity below currently occupied seats (even via privileged queries)
create or replace function public.enforce_group_max_capacity_floor()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_used integer;
begin
  if new.max_capacity < old.max_capacity then
    select coalesce(sum(passenger_count), 0) into v_used
    from public.group_members
    where group_id = new.id;

    if new.max_capacity < v_used then
      raise exception 'Cannot reduce max_capacity (%) below currently filled seats (%).',
        new.max_capacity, v_used;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_group_max_capacity_floor() from public, anon, authenticated;

drop trigger if exists trg_enforce_group_max_capacity_floor on public.groups;
create trigger trg_enforce_group_max_capacity_floor
  before update of max_capacity on public.groups
  for each row execute function public.enforce_group_max_capacity_floor();

-- Enforce max_capacity and non-closed status on every member insert/update
create or replace function public.enforce_group_capacity()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_max integer;
  v_status text;
  v_used integer;
begin
  select max_capacity, status into v_max, v_status
  from public.groups
  where id = new.group_id
  for update;

  if v_max is null then
    raise exception 'Group not found.';
  end if;

  if v_status = 'closed' then
    raise exception 'This group is closed and no longer accepting passengers.';
  end if;

  select coalesce(sum(passenger_count), 0) into v_used
  from public.group_members
  where group_id = new.group_id
    and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid);

  if v_used + new.passenger_count > v_max then
    raise exception 'Not enough seats available in this group.';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_group_capacity() from public, anon, authenticated;

drop trigger if exists trg_enforce_group_capacity on public.group_members;
create trigger trg_enforce_group_capacity
  before insert or update on public.group_members
  for each row execute function public.enforce_group_capacity();

-- Keep groups.status synced with filled seat count (row-locked for concurrency safety)
create or replace function public.sync_group_status()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_group_id uuid;
  v_max integer;
  v_used integer;
  v_status text;
begin
  v_group_id := coalesce(new.group_id, old.group_id);

  select max_capacity, status into v_max, v_status
  from public.groups
  where id = v_group_id
  for update;

  if v_max is null or v_status = 'closed' then
    return coalesce(new, old);
  end if;

  select coalesce(sum(passenger_count), 0) into v_used
  from public.group_members
  where group_id = v_group_id;

  update public.groups
  set status = case when v_used >= v_max then 'full' else 'open' end
  where id = v_group_id;

  return coalesce(new, old);
end;
$$;

revoke all on function public.sync_group_status() from public, anon, authenticated;

drop trigger if exists trg_sync_group_status on public.group_members;
create trigger trg_sync_group_status
  after insert or update or delete on public.group_members
  for each row execute function public.sync_group_status();

-- -----------------------------------------------------------------------------
-- 10. HELPER MATH FUNCTION (Haversine distance in km for optional lat/lng)
-- -----------------------------------------------------------------------------
create or replace function public.haversine_km(
  lat1 double precision,
  lon1 double precision,
  lat2 double precision,
  lon2 double precision
)
returns double precision
language sql
immutable
set search_path = public, pg_temp
as $$
  select case
    when lat1 is null or lon1 is null or lat2 is null or lon2 is null then null
    else 6371.0 * 2.0 * asin(
      sqrt(
        greatest(
          0.0,
          least(
            1.0,
            power(sin(radians(lat2 - lat1) / 2.0), 2)
            + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lon2 - lon1) / 2.0), 2)
          )
        )
      )
    )
  end;
$$;

revoke all on function public.haversine_km(double precision, double precision, double precision, double precision) from public, anon;
grant execute on function public.haversine_km(double precision, double precision, double precision, double precision) to authenticated;

-- -----------------------------------------------------------------------------
-- 11. SECURE ATOMIC RPC FUNCTIONS
-- -----------------------------------------------------------------------------

-- 11a. Create a group and add the creator as its first member atomically
create or replace function public.create_group_atomic(
  p_journey_id uuid,
  p_meeting_point text,
  p_custom_meeting_point text default null,
  p_max_capacity integer default 4,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_journey public.journeys%rowtype;
  v_group_id uuid;
  v_meeting text := trim(coalesce(p_meeting_point, ''));
  v_custom text := nullif(trim(coalesce(p_custom_meeting_point, '')), '');
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  select * into v_journey
  from public.journeys
  where id = p_journey_id
    and user_id = v_uid;

  if v_journey.id is null then
    raise exception 'Journey not found or access denied.';
  end if;

  if char_length(v_meeting) < 2 or char_length(v_meeting) > 120 then
    raise exception 'Please select a valid meeting point.';
  end if;

  if v_meeting = 'Other' then
    if v_custom is null or char_length(v_custom) < 2 or char_length(v_custom) > 160 then
      raise exception 'Please enter a custom meeting point (2 to 160 characters).';
    end if;
  else
    v_custom := null;
  end if;

  if p_max_capacity < greatest(2, v_journey.passenger_count) or p_max_capacity > 6 then
    raise exception 'Group capacity must be between % and 6 passengers.', greatest(2, v_journey.passenger_count);
  end if;

  if v_note is not null and char_length(v_note) > 240 then
    raise exception 'Group note must be 240 characters or fewer.';
  end if;

  insert into public.groups (
    creator_id,
    journey_id,
    arrival_station_code,
    arrival_date,
    arrival_time,
    destination_name,
    destination_lat,
    destination_lng,
    meeting_point,
    custom_meeting_point,
    luggage_level,
    waiting_flexibility,
    note,
    max_capacity,
    status
  ) values (
    v_uid,
    v_journey.id,
    v_journey.arrival_station_code,
    v_journey.arrival_date,
    v_journey.arrival_time,
    v_journey.destination_name,
    v_journey.destination_lat,
    v_journey.destination_lng,
    v_meeting,
    v_custom,
    v_journey.luggage,
    v_journey.waiting_flexibility,
    v_note,
    p_max_capacity,
    case when v_journey.passenger_count >= p_max_capacity then 'full' else 'open' end
  )
  returning id into v_group_id;

  insert into public.group_members (group_id, user_id, journey_id, passenger_count)
  values (v_group_id, v_uid, v_journey.id, v_journey.passenger_count);

  return v_group_id;
end;
$$;

-- 11b. Creator-only edit of SAFE coordination fields only
-- Never allows changing arrival station, destination, date/time, creator_id, journey_id, or max_capacity.
create or replace function public.update_group_details_atomic(
  p_group_id uuid,
  p_meeting_point text default null,
  p_custom_meeting_point text default null,
  p_note text default null,
  p_status text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_group public.groups%rowtype;
  v_meeting text;
  v_custom text;
  v_note text;
  v_status text;
  v_used integer;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  -- Lock the group row so edits cannot race with delete/leave/ownership transfer
  select * into v_group
  from public.groups
  where id = p_group_id
  for update;

  if v_group.id is null then
    raise exception 'Group not found.';
  end if;

  if v_group.creator_id <> v_uid then
    raise exception 'Only the group creator can update this group.';
  end if;

  if p_meeting_point is not null then
    v_meeting := trim(p_meeting_point);
    if char_length(v_meeting) < 2 or char_length(v_meeting) > 120 then
      raise exception 'Please select a valid meeting point.';
    end if;

    if v_meeting = 'Other' then
      v_custom := nullif(trim(coalesce(p_custom_meeting_point, '')), '');
      if v_custom is null or char_length(v_custom) < 2 or char_length(v_custom) > 160 then
        raise exception 'Please enter a custom meeting point (2 to 160 characters).';
      end if;
    else
      v_custom := null;
    end if;
  else
    v_meeting := v_group.meeting_point;
    if v_group.meeting_point = 'Other' and p_custom_meeting_point is not null then
      v_custom := nullif(trim(p_custom_meeting_point), '');
      if v_custom is null or char_length(v_custom) < 2 or char_length(v_custom) > 160 then
        raise exception 'Please enter a custom meeting point (2 to 160 characters).';
      end if;
    else
      v_custom := v_group.custom_meeting_point;
    end if;
  end if;

  if p_note is not null then
    v_note := nullif(trim(p_note), '');
    if v_note is not null and char_length(v_note) > 240 then
      raise exception 'Group note must be 240 characters or fewer.';
    end if;
  else
    v_note := v_group.note;
  end if;

  -- Status can only be closed or reopened accurately based on real filled seat count
  v_status := v_group.status;
  if p_status is not null then
    if p_status = 'closed' then
      v_status := 'closed';
    elsif p_status = 'open' then
      select coalesce(sum(passenger_count), 0) into v_used
      from public.group_members
      where group_id = p_group_id;

      v_status := case when v_used >= v_group.max_capacity then 'full' else 'open' end;
    else
      raise exception 'Status can only be set to ''open'' or ''closed''.';
    end if;
  end if;

  update public.groups
  set meeting_point = v_meeting,
      custom_meeting_point = v_custom,
      note = v_note,
      status = v_status
  where id = p_group_id;

  return jsonb_build_object(
    'updated', true,
    'group_id', p_group_id,
    'meeting_point', v_meeting,
    'custom_meeting_point', v_custom,
    'note', v_note,
    'status', v_status
  );
end;
$$;

-- 11c. Join a group atomically (enforces same station, compatible date, no duplicates, capacity lock)
create or replace function public.join_group_atomic(
  p_group_id uuid,
  p_journey_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_group public.groups%rowtype;
  v_journey public.journeys%rowtype;
  v_used integer;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  select * into v_journey
  from public.journeys
  where id = p_journey_id
    and user_id = v_uid;

  if v_journey.id is null then
    raise exception 'Journey not found or access denied.';
  end if;

  -- Lock the group row so concurrent joins cannot exceed max_capacity
  select * into v_group
  from public.groups
  where id = p_group_id
  for update;

  if v_group.id is null then
    raise exception 'Group not found.';
  end if;

  if v_group.status = 'closed' then
    raise exception 'This group is closed and no longer accepting passengers.';
  end if;

  if v_group.status = 'full' then
    raise exception 'This group is already full.';
  end if;

  if v_group.arrival_station_code <> v_journey.arrival_station_code then
    raise exception 'You can only join groups arriving at the same railway station.';
  end if;

  if abs(v_group.arrival_date - v_journey.arrival_date) > 1 then
    raise exception 'Your journey arrival date does not match this group.';
  end if;

  if exists (
    select 1 from public.group_members
    where group_id = p_group_id and user_id = v_uid
  ) then
    raise exception 'You are already a member of this group.';
  end if;

  select coalesce(sum(passenger_count), 0) into v_used
  from public.group_members
  where group_id = p_group_id;

  if v_used + v_journey.passenger_count > v_group.max_capacity then
    raise exception 'Not enough seats left (% available, you need %).',
      greatest(0, v_group.max_capacity - v_used),
      v_journey.passenger_count;
  end if;

  insert into public.group_members (group_id, user_id, journey_id, passenger_count)
  values (p_group_id, v_uid, v_journey.id, v_journey.passenger_count);

  return jsonb_build_object(
    'joined', true,
    'group_id', p_group_id,
    'filled_seats', v_used + v_journey.passenger_count,
    'max_capacity', v_group.max_capacity
  );
end;
$$;

-- 11d. Leave a group atomically
-- If the creator leaves and other members remain, ownership transfers deterministically to the earliest member.
-- If the creator is the sole remaining member, the empty group is removed.
create or replace function public.leave_group_atomic(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_group public.groups%rowtype;
  v_next_creator uuid;
  v_remaining integer;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  select * into v_group
  from public.groups
  where id = p_group_id
  for update;

  if v_group.id is null then
    raise exception 'Group not found.';
  end if;

  if not exists (
    select 1 from public.group_members
    where group_id = p_group_id and user_id = v_uid
  ) then
    raise exception 'You are not a member of this group.';
  end if;

  delete from public.group_members
  where group_id = p_group_id and user_id = v_uid;

  select count(*) into v_remaining
  from public.group_members
  where group_id = p_group_id;

  if v_remaining = 0 then
    delete from public.groups where id = p_group_id;
    return jsonb_build_object('left', true, 'group_deleted', true);
  end if;

  if v_group.creator_id = v_uid then
    select user_id into v_next_creator
    from public.group_members
    where group_id = p_group_id
    order by joined_at asc, id asc
    limit 1;

    update public.groups
    set creator_id = v_next_creator
    where id = p_group_id;
  end if;

  return jsonb_build_object('left', true, 'group_deleted', false);
end;
$$;

-- 11e. Creator-only group deletion (row-locked to prevent race conditions with leave/ownership transfer)
create or replace function public.delete_group_atomic(p_group_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_creator uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  -- Lock the group row before verifying ownership and deleting
  select creator_id into v_creator
  from public.groups
  where id = p_group_id
  for update;

  if v_creator is null then
    raise exception 'Group not found.';
  end if;

  if v_creator <> v_uid then
    raise exception 'Only the group creator can delete this group.';
  end if;

  delete from public.groups where id = p_group_id;
  return true;
end;
$$;

-- 11f. Find genuinely matching groups for a user's journey
-- Strict rules:
-- - Same arrival station (mandatory!)
-- - Cross-midnight compatible arrival date/time window (+-90 min, or flexibility + 60 min)
-- - Same/nearby destination (exact normalized match, literal substring via strpos(), or <= 5 km Haversine)
-- - Never exposes emails, creator_id, full member roster, or private chat messages
create or replace function public.search_matching_groups(p_journey_id uuid)
returns table (
  group_id uuid,
  arrival_station_code text,
  arrival_date date,
  arrival_time time,
  destination_name text,
  destination_lat double precision,
  destination_lng double precision,
  meeting_point text,
  custom_meeting_point text,
  luggage_level text,
  waiting_flexibility integer,
  max_capacity integer,
  filled_seats integer,
  available_seats integer,
  member_count integer,
  status text,
  creator_first_name text,
  is_member boolean,
  is_creator boolean,
  time_diff_minutes integer,
  distance_km double precision,
  destination_match_type text,
  fits_party boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_j public.journeys%rowtype;
  v_j_dest text;
  v_j_ts timestamp;
  v_window_min integer;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  select * into v_j
  from public.journeys
  where id = p_journey_id
    and user_id = v_uid;

  if v_j.id is null then
    raise exception 'Journey not found or access denied.';
  end if;

  v_j_dest := lower(regexp_replace(trim(v_j.destination_name), '\s+', ' ', 'g'));
  v_j_ts := v_j.arrival_date + v_j.arrival_time;
  v_window_min := greatest(90, coalesce(v_j.waiting_flexibility, 0) + 60);

  return query
  with group_stats as (
    select
      g.*,
      coalesce((select sum(gm.passenger_count) from public.group_members gm where gm.group_id = g.id), 0)::integer as used_seats,
      coalesce((select count(*) from public.group_members gm where gm.group_id = g.id), 0)::integer as members_total,
      exists (select 1 from public.group_members gm where gm.group_id = g.id and gm.user_id = v_uid) as user_is_member,
      split_part(coalesce(p.full_name, 'RailMate'), ' ', 1) as creator_name_first,
      public.haversine_km(v_j.destination_lat, v_j.destination_lng, g.destination_lat, g.destination_lng) as dist_km,
      abs(extract(epoch from ((g.arrival_date + g.arrival_time) - v_j_ts)) / 60.0)::integer as diff_min,
      lower(regexp_replace(trim(g.destination_name), '\s+', ' ', 'g')) as g_dest_norm
    from public.groups g
    left join public.profiles p on p.id = g.creator_id
    where g.arrival_station_code = v_j.arrival_station_code
      and g.status <> 'closed'
      and g.arrival_date between (v_j.arrival_date - 1) and (v_j.arrival_date + 1)
  )
  select
    gs.id,
    gs.arrival_station_code,
    gs.arrival_date,
    gs.arrival_time,
    gs.destination_name,
    gs.destination_lat,
    gs.destination_lng,
    gs.meeting_point,
    gs.custom_meeting_point,
    gs.luggage_level,
    gs.waiting_flexibility,
    gs.max_capacity,
    gs.used_seats,
    greatest(0, gs.max_capacity - gs.used_seats)::integer,
    gs.members_total,
    gs.status,
    gs.creator_name_first,
    gs.user_is_member,
    (gs.creator_id = v_uid),
    gs.diff_min,
    case when gs.dist_km is not null then round(gs.dist_km::numeric, 1)::double precision else null end,
    case
      when gs.g_dest_norm = v_j_dest then 'exact'
      when gs.dist_km is not null and gs.dist_km <= 5.0 then 'nearby'
      when char_length(v_j_dest) >= 3 and char_length(gs.g_dest_norm) >= 3
           and (strpos(gs.g_dest_norm, v_j_dest) > 0 or strpos(v_j_dest, gs.g_dest_norm) > 0) then 'same_area'
      else 'none'
    end,
    ((gs.max_capacity - gs.used_seats) >= v_j.passenger_count)
  from group_stats gs
  where gs.diff_min <= v_window_min
    and (
      gs.g_dest_norm = v_j_dest
      or (gs.dist_km is not null and gs.dist_km <= 5.0)
      or (char_length(v_j_dest) >= 3 and char_length(gs.g_dest_norm) >= 3
          and (strpos(gs.g_dest_norm, v_j_dest) > 0 or strpos(v_j_dest, gs.g_dest_norm) > 0))
    )
    and (
      gs.user_is_member
      or (gs.status = 'open' and (gs.max_capacity - gs.used_seats) >= v_j.passenger_count)
    )
  order by
    gs.user_is_member desc,
    case
      when gs.g_dest_norm = v_j_dest then 0
      when gs.dist_km is not null and gs.dist_km <= 2.0 then 1
      when char_length(v_j_dest) >= 3 and char_length(gs.g_dest_norm) >= 3
           and (strpos(gs.g_dest_norm, v_j_dest) > 0 or strpos(v_j_dest, gs.g_dest_norm) > 0) then 2
      else 3
    end asc,
    gs.diff_min asc,
    gs.created_at desc;
end;
$$;

-- 11g. Safe group details view (hides member identities, user_ids & note from non-members)
create or replace function public.get_group_overview(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_g public.groups%rowtype;
  v_used integer;
  v_member_count integer;
  v_is_member boolean;
  v_is_creator boolean;
  v_creator_first text;
  v_members jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  select * into v_g from public.groups where id = p_group_id;
  if v_g.id is null then
    raise exception 'Group not found.';
  end if;

  select coalesce(sum(passenger_count), 0), count(*)
  into v_used, v_member_count
  from public.group_members
  where group_id = p_group_id;

  v_is_member := public.is_group_member(p_group_id);
  v_is_creator := (v_g.creator_id = v_uid);

  select split_part(coalesce(full_name, 'RailMate'), ' ', 1)
  into v_creator_first
  from public.profiles
  where id = v_g.creator_id;

  -- Only current group members can see the member roster (and STILL no email addresses!)
  if v_is_member then
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'user_id', gm.user_id,
        'display_name', p.full_name,
        'passenger_count', gm.passenger_count,
        'joined_at', gm.joined_at,
        'is_creator', (gm.user_id = v_g.creator_id),
        'is_me', (gm.user_id = v_uid)
      ) order by gm.joined_at asc, gm.id asc
    ), '[]'::jsonb)
    into v_members
    from public.group_members gm
    join public.profiles p on p.id = gm.user_id
    where gm.group_id = p_group_id;
  end if;

  return jsonb_build_object(
    'id', v_g.id,
    'arrival_station_code', v_g.arrival_station_code,
    'arrival_date', v_g.arrival_date,
    'arrival_time', v_g.arrival_time,
    'destination_name', v_g.destination_name,
    'destination_lat', v_g.destination_lat,
    'destination_lng', v_g.destination_lng,
    'meeting_point', v_g.meeting_point,
    'custom_meeting_point', v_g.custom_meeting_point,
    'luggage_level', v_g.luggage_level,
    'waiting_flexibility', v_g.waiting_flexibility,
    'note', case when v_is_member then v_g.note else null end,
    'max_capacity', v_g.max_capacity,
    'filled_seats', v_used,
    'available_seats', greatest(0, v_g.max_capacity - v_used),
    'member_count', v_member_count,
    'status', v_g.status,
    'created_at', v_g.created_at,
    'creator_first_name', coalesce(v_creator_first, 'RailMate'),
    'is_member', v_is_member,
    'is_creator', v_is_creator,
    'members', v_members
  );
end;
$$;

-- 11h. Private group chat messages with sender first names (members only!)
create or replace function public.get_group_messages_with_names(p_group_id uuid)
returns table (
  id uuid,
  group_id uuid,
  user_id uuid,
  sender_name text,
  message text,
  created_at timestamptz,
  is_me boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  if not public.is_group_member(p_group_id) then
    raise exception 'Only group members can view group messages.';
  end if;

  return query
  select
    m.id,
    m.group_id,
    m.user_id,
    split_part(coalesce(p.full_name, 'RailMate'), ' ', 1),
    m.message,
    m.created_at,
    (m.user_id = v_uid)
  from public.group_messages m
  left join public.profiles p on p.id = m.user_id
  where m.group_id = p_group_id
  order by m.created_at asc, m.id asc;
end;
$$;

-- 11i. Current user's active groups (for dashboard)
create or replace function public.get_user_active_groups()
returns table (
  group_id uuid,
  arrival_station_code text,
  arrival_date date,
  arrival_time time,
  destination_name text,
  meeting_point text,
  custom_meeting_point text,
  max_capacity integer,
  filled_seats integer,
  available_seats integer,
  member_count integer,
  status text,
  is_creator boolean,
  my_passenger_count integer,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    g.id,
    g.arrival_station_code,
    g.arrival_date,
    g.arrival_time,
    g.destination_name,
    g.meeting_point,
    g.custom_meeting_point,
    g.max_capacity,
    coalesce((select sum(gm2.passenger_count) from public.group_members gm2 where gm2.group_id = g.id), 0)::integer,
    greatest(0, g.max_capacity - coalesce((select sum(gm2.passenger_count) from public.group_members gm2 where gm2.group_id = g.id), 0))::integer,
    coalesce((select count(*) from public.group_members gm2 where gm2.group_id = g.id), 0)::integer,
    g.status,
    (g.creator_id = auth.uid()),
    gm.passenger_count,
    g.created_at
  from public.group_members gm
  join public.groups g on g.id = gm.group_id
  where auth.uid() is not null
    and gm.user_id = auth.uid()
  order by g.arrival_date asc, g.arrival_time asc;
$$;

-- Lock down execute permissions so ONLY signed-in users can call RPCs (never public or anon)
revoke all on function public.create_group_atomic(uuid, text, text, integer, text) from public, anon;
grant execute on function public.create_group_atomic(uuid, text, text, integer, text) to authenticated;

revoke all on function public.update_group_details_atomic(uuid, text, text, text, text) from public, anon;
grant execute on function public.update_group_details_atomic(uuid, text, text, text, text) to authenticated;

revoke all on function public.join_group_atomic(uuid, uuid) from public, anon;
grant execute on function public.join_group_atomic(uuid, uuid) to authenticated;

revoke all on function public.leave_group_atomic(uuid) from public, anon;
grant execute on function public.leave_group_atomic(uuid) to authenticated;

revoke all on function public.delete_group_atomic(uuid) from public, anon;
grant execute on function public.delete_group_atomic(uuid) to authenticated;

revoke all on function public.search_matching_groups(uuid) from public, anon;
grant execute on function public.search_matching_groups(uuid) to authenticated;

revoke all on function public.get_group_overview(uuid) from public, anon;
grant execute on function public.get_group_overview(uuid) to authenticated;

revoke all on function public.get_group_messages_with_names(uuid) from public, anon;
grant execute on function public.get_group_messages_with_names(uuid) to authenticated;

revoke all on function public.get_user_active_groups() from public, anon;
grant execute on function public.get_user_active_groups() to authenticated;
