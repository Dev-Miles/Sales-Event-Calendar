import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/rest\/v1\/?$/, '').trim()
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()

if (!supabaseUrl || supabaseUrl.includes('YOUR-PROJECT')) {
  throw new Error('NEXT_PUBLIC_SUPABASE_URL is required. Set it in .env.local.')
}

if (!supabaseAnonKey || supabaseAnonKey.includes('YOUR-ANON')) {
  throw new Error('NEXT_PUBLIC_SUPABASE_ANON_KEY is required. Set it in .env.local.')
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey)
