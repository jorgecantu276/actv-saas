import { createClient } from '@supabase/supabase-js'
import { timedFetch } from '../performance'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

export const supabase = createClient(supabaseUrl, supabaseAnonKey, { global: { fetch: timedFetch } })
