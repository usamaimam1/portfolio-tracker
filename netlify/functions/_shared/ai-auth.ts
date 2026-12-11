import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'
import type { HandlerEvent } from '@netlify/functions'

export const aiCorsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, x-cron-secret',
  'Content-Type': 'application/json',
}

export function jsonResponse(statusCode: number, body: unknown) {
  return {
    statusCode,
    headers: aiCorsHeaders,
    body: JSON.stringify(body),
  }
}

export function getSupabaseEnv() {
  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY
  if (!supabaseUrl || !serviceKey || !anonKey) {
    throw new Error('Missing Supabase environment variables on Netlify.')
  }
  return { supabaseUrl, serviceKey, anonKey }
}

export async function requireUser(
  event: HandlerEvent,
): Promise<{ user: User; supabase: SupabaseClient; service: SupabaseClient }> {
  const { supabaseUrl, serviceKey, anonKey } = getSupabaseEnv()
  const authHeader = event.headers.authorization ?? event.headers.Authorization
  if (!authHeader?.startsWith('Bearer ')) {
    throw Object.assign(new Error('Unauthorized — sign in and try again.'), { statusCode: 401 })
  }

  const supabaseUser = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  })
  const {
    data: { user },
    error,
  } = await supabaseUser.auth.getUser()
  if (error || !user) {
    throw Object.assign(new Error(error?.message ?? 'Unauthorized'), { statusCode: 401 })
  }

  return {
    user,
    supabase: supabaseUser,
    service: createClient(supabaseUrl, serviceKey),
  }
}

export function isCron(event: HandlerEvent) {
  const cronSecret = process.env.CRON_SECRET
  const cronHeader = event.headers['x-cron-secret'] ?? event.headers['X-Cron-Secret']
  return Boolean(cronSecret && cronHeader === cronSecret)
}
