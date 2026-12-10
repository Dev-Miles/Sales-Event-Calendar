-- Run this whole file once in Supabase: SQL Editor -> New query -> Run
create type user_role as enum ('admin','sales','banquet','restaurant','viewer');

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  name text, role user_role not null default 'viewer');

create table bookings (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('banquet','resto')),
  event_date date not null, start_time time not null, end_time time not null,
  company text not null, event_name text, event_type text not null,
  sales_in_charge text, pax int not null check (pax > 0),
  venues text[] not null check (cardinality(venues) > 0 and
    venues <@ array['Mezz 1','Mezz 2','Smart Boardroom','Amarillo Dining']),
  status text not null default 'tentative'
    check (status in ('tentative','confirmed','seated','completed','cancelled','noshow')),
  contact text, table_no text, staff text, special_requests text, setup text, remarks text,
  created_by uuid default auth.uid(), created_at timestamptz default now(), updated_at timestamptz default now(),
  check (end_time > start_time));
create index on bookings (event_date);

create table resources (
  id uuid primary key default gen_random_uuid(),
  name text not null, capacity_pax int not null, enabled boolean default true, venues text[] not null);
insert into resources (name, capacity_pax, venues)
  values ('Kitchen capacity', 150, array['Mezz 1','Mezz 2','Smart Boardroom','Amarillo Dining']);

create table activity_log (
  id bigserial primary key, booking_id uuid, user_id uuid default auth.uid(),
  action text, details jsonb, at timestamptz default now());

-- Double-booking protection (runs on the server, race-safe)
create function prevent_overlap() returns trigger language plpgsql as $$
begin
  if new.kind = 'banquet' and new.status in ('tentative','confirmed') then
    perform pg_advisory_xact_lock(hashtext(new.event_date::text));
    if exists (select 1 from bookings o
      where o.id <> new.id and o.kind = 'banquet' and o.status = 'confirmed'
        and o.event_date = new.event_date and o.venues && new.venues
        and o.start_time < new.end_time and new.start_time < o.end_time) then
      raise exception 'VENUE_CONFLICT: a confirmed booking already overlaps this venue and time';
    end if;
  end if;
  new.updated_at = now();
  return new;
end $$;
create trigger t_overlap before insert or update on bookings
  for each row execute function prevent_overlap();

create function log_change() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into activity_log (booking_id, action, details) values (
    coalesce(new.id, old.id), tg_op,
    case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end);
  return coalesce(new, old);
end $$;
create trigger t_log after insert or update or delete on bookings
  for each row execute function log_change();

-- New sign-ups start as read-only viewers; an admin promotes them.
create function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, name) values (new.id, coalesce(new.raw_user_meta_data->>'name', new.email));
  return new;
end $$;
create trigger on_signup after insert on auth.users for each row execute function handle_new_user();

-- Role-based security (enforced by the database, not just the UI)
create function my_role() returns user_role language sql stable security definer set search_path = public as
  $$ select role from profiles where id = auth.uid() $$;
create function can_edit(k text) returns boolean language sql stable as
  $$ select my_role() = 'admin'
       or (my_role() in ('sales','banquet') and k = 'banquet')
       or (my_role() = 'restaurant' and k = 'resto') $$;

alter table profiles enable row level security;
alter table bookings enable row level security;
alter table resources enable row level security;
alter table activity_log enable row level security;

create policy "read" on bookings for select to authenticated using (true);
create policy "insert" on bookings for insert to authenticated with check (can_edit(kind));
create policy "update" on bookings for update to authenticated using (can_edit(kind)) with check (can_edit(kind));
create policy "delete" on bookings for delete to authenticated using (can_edit(kind));
create policy "read" on profiles for select to authenticated using (true);
create policy "admin update" on profiles for update to authenticated using (my_role() = 'admin');
create policy "read" on resources for select to authenticated using (true);
create policy "admin all" on resources for all to authenticated using (my_role() = 'admin') with check (my_role() = 'admin');
create policy "read" on activity_log for select to authenticated using (true);

-- Live updates so other users see changes immediately
alter publication supabase_realtime add table bookings;

-- Shared settings and resource rules
create table if not exists app_settings (
  id text primary key default 'default',
  kitchen_capacity_pax int not null default 150,
  shared_venues text[] not null default array['Amarillo Dining'],
  updated_at timestamptz default now()
);
insert into app_settings (id) values ('default') on conflict (id) do nothing;

alter table app_settings enable row level security;
drop policy if exists "settings read" on app_settings;
create policy "settings read" on app_settings for select to authenticated using (true);
drop policy if exists "settings admin" on app_settings;
create policy "settings admin" on app_settings for all to authenticated using (my_role() = 'admin') with check (my_role() = 'admin');

-- Cross-module protection: Amarillo Dining is shared with restaurant reservations.
create or replace function prevent_overlap() returns trigger language plpgsql as $$
begin
  if new.status in ('tentative','confirmed','seated') then
    perform pg_advisory_xact_lock(hashtext(new.event_date::text));
    if exists (
      select 1 from bookings o
      where o.id <> new.id
        and o.status in ('confirmed','seated')
        and o.event_date = new.event_date
        and o.venues && new.venues
        and o.start_time < new.end_time
        and new.start_time < o.end_time
        and (
          (o.kind = 'banquet' and new.kind = 'banquet')
          or 'Amarillo Dining' = any(o.venues)
          or 'Amarillo Dining' = any(new.venues)
        )
    ) then
      raise exception 'VENUE_CONFLICT: a confirmed or seated booking already overlaps this venue and time';
    end if;
  end if;
  new.updated_at = now();
  return new;
end $$;
