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

export function ResetPasswordPage() {
  const { user, authLoading, passwordRecovery, updatePassword } = usePortfolioContext()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)

  if (!authLoading && done && user) return <Navigate to="/" replace />
  if (!authLoading && user && !passwordRecovery && !done) return <Navigate to="/" replace />

  const canSubmit = Boolean(user && passwordRecovery)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setMessage(null)

    if (password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }

    setSubmitting(true)
    const result = await updatePassword(password)
    setSubmitting(false)

    if (result.error) {
      setError(result.error.message)
      return
    }

    setDone(true)
    setMessage('Password updated. Redirecting…')
  }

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
            Choose a new password
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            {canSubmit
              ? 'Enter a new password for your account.'
              : 'Open the reset link from your email to continue.'}
          </Typography>

          {authLoading ? (
            <Typography variant="body2" color="text.secondary">
              Checking reset link…
            </Typography>
          ) : (
            <>
              {!canSubmit && (
                <Alert severity="warning" sx={{ mb: 2 }}>
                  This reset link is missing or expired.{' '}
                  <Link component={RouterLink} to="/login">
                    Request a new one
                  </Link>
                  .
                </Alert>
              )}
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

              {canSubmit && (
                <Box component="form" onSubmit={handleSubmit}>
                  <Stack spacing={2}>
                    <TextField
                      label="New password"
                      type="password"
                      required
                      fullWidth
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      helperText="At least 8 characters"
                    />
                    <TextField
                      label="Confirm password"
                      type="password"
                      required
                      fullWidth
                      autoComplete="new-password"
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                    />
                    <Button type="submit" variant="contained" size="large" disabled={submitting}>
                      {submitting ? 'Updating…' : 'Update password'}
                    </Button>
                  </Stack>
                </Box>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </Box>
  )
}
