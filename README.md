# Sales Event Calendar & Venue Booking – deployment guide

## 1. Create the database (Supabase, free tier)
1. Sign up at supabase.com → **New project** (choose a region near you, e.g. Singapore). Save the database password.
2. Open **SQL Editor → New query**, paste all of `supabase/schema.sql`, click **Run**.
3. Open **Project Settings → API** and copy the **Project URL** and the **anon public key**.
4. **Authentication → Users → Add user**: create accounts for your staff (email + password).
5. If an account was created before the profile trigger was installed, run the current `supabase/schema.sql` again to backfill its missing profile. Then make yourself administrator (SQL Editor):
   `update profiles set role = 'admin' where id = (select id from auth.users where email = 'you@hotel.com');`
   Other roles: `sales`, `banquet`, `restaurant`, `viewer` (new or repaired profiles default to viewer). The app can repair a missing profile for the signed-in user after the updated schema is installed, but it never grants booking permissions automatically.
6. Optional: **Authentication → Providers → Email** – turn off "Allow new users to sign up" so only invited staff can join.

## 2. Run it on your computer (needs Node.js 20+)
```
cp .env.example .env.local     # paste your Supabase URL and anon key
npm install
npm run dev                    # http://localhost:3000
```

## 3. Put it online (Vercel)
1. Upload this folder to a private GitHub repository.
2. At vercel.com → **Add New Project** → import the repository.
3. Under **Environment Variables** add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
4. Click **Deploy**. You get an HTTPS link; every push to GitHub redeploys automatically.
5. Custom domain: Vercel → Settings → Domains (e.g. `events.yourhotel.com`).
6. In Supabase → Authentication → URL Configuration, set Site URL to your live address.

## 4. Before real use
- Test two browsers booking the same venue and time: the second must be rejected.
- Enable Supabase backups (Project Settings → Database) and keep the anon key public, the service-role key secret.
- Guest names and phone numbers are personal data: confirm access rules with your IT or data-privacy officer.

## Application modules
The app now includes the sales calendar (day, week, month, and year views), venue availability timelines, daily operations, booking management, dashboard charts, Excel (.xlsx) reports, role/settings management, shared-resource rules, restaurant reservations, live Supabase updates, activity logs, login, conflict warnings, confirmation, and server-side double-booking protection.
