
-- =====================================================
-- AMARILLO + BANQUET BOOKING SYSTEM
-- SUPABASE SETUP - RE-RUN SAFE VERSION
-- =====================================================

-- 1. USER ROLE ENUM (FIXED)
DO $$
BEGIN
  CREATE TYPE public.user_role AS ENUM (
    'admin','sales','banquet','restaurant','viewer'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;


-- 2. PROFILES
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT,
  role public.user_role NOT NULL DEFAULT 'viewer'
);


-- 3. BOOKINGS
CREATE TABLE IF NOT EXISTS public.bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('banquet','resto')),
  event_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  company TEXT NOT NULL,
  event_name TEXT,
  event_type TEXT NOT NULL,
  sales_in_charge TEXT,
  pax INT NOT NULL CHECK (pax > 0),
  venues TEXT[] NOT NULL CHECK (
    cardinality(venues) > 0
    AND venues <@ ARRAY[
      'Mezz 1','Mezz 2','Smart Boardroom','Amarillo Dining'
    ]::TEXT[]
  ),
  status TEXT NOT NULL DEFAULT 'tentative'
    CHECK (status IN (
      'tentative','confirmed','seated',
      'completed','cancelled','noshow'
    )),
  contact TEXT,
  table_no TEXT,
  staff TEXT,
  special_requests TEXT,
  setup TEXT,
  remarks TEXT,
  created_by UUID DEFAULT auth.uid(),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_bookings_event_date
ON public.bookings(event_date);


-- 4. RESOURCES
CREATE TABLE IF NOT EXISTS public.resources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  capacity_pax INT NOT NULL,
  enabled BOOLEAN DEFAULT TRUE,
  venues TEXT[] NOT NULL
);

INSERT INTO public.resources (name, capacity_pax, venues)
SELECT
  'Kitchen capacity',
  150,
  ARRAY['Mezz 1','Mezz 2','Smart Boardroom','Amarillo Dining']
WHERE NOT EXISTS (
  SELECT 1 FROM public.resources
  WHERE name = 'Kitchen capacity'
);


-- 5. ACTIVITY LOG
CREATE TABLE IF NOT EXISTS public.activity_log (
  id BIGSERIAL PRIMARY KEY,
  booking_id UUID,
  user_id UUID DEFAULT auth.uid(),
  action TEXT,
  details JSONB,
  at TIMESTAMPTZ DEFAULT now()
);


-- 6. APP SETTINGS
CREATE TABLE IF NOT EXISTS public.app_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  kitchen_capacity_pax INT NOT NULL DEFAULT 150,
  shared_venues TEXT[] NOT NULL DEFAULT ARRAY['Amarillo Dining'],
  updated_at TIMESTAMPTZ DEFAULT now()
);

INSERT INTO public.app_settings (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;


-- 7. DOUBLE BOOKING PROTECTION
-- Checks banquet and restaurant shared venue conflicts.
CREATE OR REPLACE FUNCTION public.prevent_overlap()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN

  IF NEW.status IN ('tentative','confirmed','seated') THEN

    PERFORM pg_advisory_xact_lock(
      hashtext(NEW.event_date::TEXT)
    );

    IF EXISTS (
      SELECT 1
      FROM public.bookings o
      WHERE o.id <> NEW.id
        AND o.status IN ('tentative','confirmed','seated')
        AND o.event_date = NEW.event_date
        AND o.venues && NEW.venues
        AND o.start_time < NEW.end_time
        AND NEW.start_time < o.end_time
        AND (
          (o.kind = 'banquet' AND NEW.kind = 'banquet')
          OR 'Amarillo Dining' = ANY(o.venues)
          OR 'Amarillo Dining' = ANY(NEW.venues)
        )
    ) THEN

      RAISE EXCEPTION
        'VENUE_CONFLICT: A confirmed or seated booking already overlaps this venue and time';

    END IF;

  END IF;

  NEW.updated_at = now();

  RETURN NEW;

END;
$$;

DROP TRIGGER IF EXISTS t_overlap ON public.bookings;

CREATE TRIGGER t_overlap
BEFORE INSERT OR UPDATE ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.prevent_overlap();


-- 8. ACTIVITY LOG FUNCTION
CREATE OR REPLACE FUNCTION public.log_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN

  INSERT INTO public.activity_log (
    booking_id, action, details
  )
  VALUES (
    CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END,
    TG_OP,
    CASE
      WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD)
      ELSE to_jsonb(NEW)
    END
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;

END;
$$;

DROP TRIGGER IF EXISTS t_log ON public.bookings;

CREATE TRIGGER t_log
AFTER INSERT OR UPDATE OR DELETE ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.log_change();


-- 9. AUTOMATIC USER PROFILE CREATION
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN

  INSERT INTO public.profiles (id, name)
  VALUES (
    NEW.id,
    COALESCE(
      NEW.raw_user_meta_data ->> 'name',
      NEW.email
    )
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;

END;
$$;

DROP TRIGGER IF EXISTS on_signup ON auth.users;

CREATE TRIGGER on_signup
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_new_user();

-- Backfill profiles for accounts created before the sign-up trigger existed.
INSERT INTO public.profiles (id, name)
SELECT
  id,
  COALESCE(NULLIF(raw_user_meta_data ->> 'name', ''), email)
FROM auth.users
ON CONFLICT (id) DO NOTHING;

-- Repair a missing profile for the authenticated user without allowing role selection.
CREATE OR REPLACE FUNCTION public.ensure_my_profile()
RETURNS SETOF public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  requesting_user UUID := auth.uid();
  profile_row public.profiles;
BEGIN
  IF requesting_user IS NULL THEN
    RAISE EXCEPTION 'Authentication is required to create a staff profile.';
  END IF;

  INSERT INTO public.profiles (id, name)
  SELECT
    id,
    COALESCE(NULLIF(raw_user_meta_data ->> 'name', ''), email)
  FROM auth.users
  WHERE id = requesting_user
  ON CONFLICT (id) DO NOTHING;

  SELECT * INTO profile_row
  FROM public.profiles
  WHERE id = requesting_user;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Could not create the authenticated user profile.';
  END IF;

  RETURN NEXT profile_row;
  RETURN;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_my_profile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_my_profile() TO authenticated;


-- 10. USER ROLE FUNCTION
CREATE OR REPLACE FUNCTION public.my_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role
  FROM public.profiles
  WHERE id = auth.uid()
$$;


-- 11. PERMISSION FUNCTION
CREATE OR REPLACE FUNCTION public.can_edit(k TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT
    public.my_role() = 'admin'
    OR (
      public.my_role() IN ('sales','banquet')
      AND k = 'banquet'
    )
    OR (
      public.my_role() = 'restaurant'
      AND k = 'resto'
    )
$$;


-- 12. ENABLE ROW LEVEL SECURITY
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;


-- 13. REMOVE OLD POLICIES
DROP POLICY IF EXISTS "read" ON public.bookings;
DROP POLICY IF EXISTS "insert" ON public.bookings;
DROP POLICY IF EXISTS "update" ON public.bookings;
DROP POLICY IF EXISTS "delete" ON public.bookings;

DROP POLICY IF EXISTS "read" ON public.profiles;
DROP POLICY IF EXISTS "admin update" ON public.profiles;

DROP POLICY IF EXISTS "read" ON public.resources;
DROP POLICY IF EXISTS "admin all" ON public.resources;

DROP POLICY IF EXISTS "read" ON public.activity_log;

DROP POLICY IF EXISTS "settings read" ON public.app_settings;
DROP POLICY IF EXISTS "settings admin" ON public.app_settings;


-- 14. BOOKINGS POLICIES
CREATE POLICY "read"
ON public.bookings FOR SELECT
TO authenticated
USING (true);

CREATE POLICY "insert"
ON public.bookings FOR INSERT
TO authenticated
WITH CHECK (public.can_edit(kind));

CREATE POLICY "update"
ON public.bookings FOR UPDATE
TO authenticated
USING (public.can_edit(kind))
WITH CHECK (public.can_edit(kind));

CREATE POLICY "delete"
ON public.bookings FOR DELETE
TO authenticated
USING (public.can_edit(kind));


-- 15. PROFILES POLICIES
CREATE POLICY "read"
ON public.profiles FOR SELECT
TO authenticated
USING (true);

CREATE POLICY "admin update"
ON public.profiles FOR UPDATE
TO authenticated
USING (public.my_role() = 'admin')
WITH CHECK (public.my_role() = 'admin');


-- 16. RESOURCES POLICIES
CREATE POLICY "read"
ON public.resources FOR SELECT
TO authenticated
USING (true);

CREATE POLICY "admin all"
ON public.resources FOR ALL
TO authenticated
USING (public.my_role() = 'admin')
WITH CHECK (public.my_role() = 'admin');


-- 17. ACTIVITY LOG POLICY
CREATE POLICY "read"
ON public.activity_log FOR SELECT
TO authenticated
USING (true);


-- 18. APP SETTINGS POLICIES
CREATE POLICY "settings read"
ON public.app_settings FOR SELECT
TO authenticated
USING (true);

CREATE POLICY "settings admin"
ON public.app_settings FOR ALL
TO authenticated
USING (public.my_role() = 'admin')
WITH CHECK (public.my_role() = 'admin');


-- 19. REALTIME (NO DUPLICATE TABLE ERROR)
DO $$
BEGIN

  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'bookings'
  ) THEN

    ALTER PUBLICATION supabase_realtime
    ADD TABLE public.bookings;

  END IF;

END $$;


-- =====================================================
-- SETUP COMPLETE
-- =====================================================
