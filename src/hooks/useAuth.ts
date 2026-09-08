import { useEffect, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'

function recoveryRedirectTo() {
  return `${window.location.origin}/reset-password`
}

export function useAuth() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [passwordRecovery, setPasswordRecovery] = useState(false)

  useEffect(() => {
    if (window.location.hash.includes('type=recovery')) {
      setPasswordRecovery(true)
    }

    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null)
      setLoading(false)
    })

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null)
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true)
      if (event === 'SIGNED_OUT') setPasswordRecovery(false)
      setLoading(false)
    })

    return () => listener.subscription.unsubscribe()
  }, [])

  const signIn = (email: string, password: string) =>
    supabase.auth.signInWithPassword({ email, password })

  const signUp = (email: string, password: string) =>
    supabase.auth.signUp({ email, password })

  const signOut = async () => {
    setPasswordRecovery(false)
    return supabase.auth.signOut()
  }

  const requestPasswordReset = (email: string) =>
    supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: recoveryRedirectTo(),
    })

  const updatePassword = async (password: string) => {
    const result = await supabase.auth.updateUser({ password })
    if (!result.error) setPasswordRecovery(false)
    return result
  }

  return {
    user,
    loading,
    passwordRecovery,
    signIn,
    signUp,
    signOut,
    requestPasswordReset,
    updatePassword,
  }
}
