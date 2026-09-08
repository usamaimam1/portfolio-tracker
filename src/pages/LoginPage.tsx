import { useState } from 'react'
import { Link as RouterLink, Navigate } from 'react-router-dom'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Link,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { usePortfolioContext } from '../context/PortfolioContext'

export function LoginPage() {
  const { user, authLoading, passwordRecovery, signIn, signUp, requestPasswordReset } =
    usePortfolioContext()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState<'signin' | 'signup' | 'forgot'>('signin')
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  if (!authLoading && passwordRecovery) return <Navigate to="/reset-password" replace />
  if (!authLoading && user) return <Navigate to="/" replace />

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setError(null)
    setMessage(null)

    if (mode === 'forgot') {
      const result = await requestPasswordReset(email)
      setSubmitting(false)
      if (result.error) {
        setError(result.error.message)
        return
      }
      setMessage('Check your email for a password reset link.')
      return
    }

    const result =
      mode === 'signin' ? await signIn(email, password) : await signUp(email, password)
    setSubmitting(false)
    if (result.error) {
      setError(result.error.message)
      return
    }
    if (mode === 'signup') setMessage('Check your email to confirm, then sign in.')
  }

  const title =
    mode === 'forgot' ? 'Reset password' : mode === 'signin' ? 'Sign in' : 'Create account'
  const subtitle =
    mode === 'forgot'
      ? 'We’ll email you a link to choose a new password.'
      : 'Enterprise console for holdings, brokers, and owners.'

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        bgcolor: 'background.default',
        p: 2,
      }}
    >
      <Card sx={{ width: '100%', maxWidth: 420 }}>
        <CardContent sx={{ p: 3 }}>
          <Typography variant="overline" color="primary">
            PSX Portfolio Admin
          </Typography>
          <Typography variant="h5" sx={{ mb: 0.5 }}>
            {title}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            {subtitle}
          </Typography>

          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}
          {message && (
            <Alert severity="success" sx={{ mb: 2 }}>
              {message}
            </Alert>
          )}

          <Box component="form" onSubmit={handleSubmit}>
            <Stack spacing={2}>
              <TextField
                label="Email"
                type="email"
                required
                fullWidth
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              {mode !== 'forgot' && (
                <TextField
                  label="Password"
                  type="password"
                  required
                  fullWidth
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}
              <Button type="submit" variant="contained" size="large" disabled={submitting}>
                {submitting
                  ? 'Please wait…'
                  : mode === 'forgot'
                    ? 'Send reset link'
                    : mode === 'signin'
                      ? 'Sign in'
                      : 'Sign up'}
              </Button>

              {mode === 'signin' && (
                <Button type="button" onClick={() => setMode('forgot')}>
                  Forgot password?
                </Button>
              )}
              {mode === 'forgot' ? (
                <Button type="button" onClick={() => setMode('signin')}>
                  Back to sign in
                </Button>
              ) : (
                <Button
                  type="button"
                  onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')}
                >
                  {mode === 'signin' ? 'Need an account? Sign up' : 'Have an account? Sign in'}
                </Button>
              )}
            </Stack>
          </Box>

          {mode === 'forgot' && (
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 2 }}>
              After you open the email link, you’ll set a new password on this site. Add{' '}
              <Link component={RouterLink} to="/reset-password">
                /reset-password
              </Link>{' '}
              to your Supabase Auth redirect URLs if needed.
            </Typography>
          )}
        </CardContent>
      </Card>
    </Box>
  )
}
