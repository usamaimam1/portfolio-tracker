import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { CssBaseline, ThemeProvider } from '@mui/material'
import { Layout } from './components/Layout'
import { PortfolioProvider, usePortfolioContext } from './context/PortfolioContext'
import { ComparePage } from './pages/ComparePage'
import { DashboardPage } from './pages/DashboardPage'
import { IndexesPage } from './pages/IndexesPage'
import { LoginPage } from './pages/LoginPage'
import { ResetPasswordPage } from './pages/ResetPasswordPage'
import { PlannerPage } from './pages/PlannerPage'
import { AskPage } from './pages/AskPage'
import { PortfolioPage } from './pages/PortfolioPage'
import { SettingsPage } from './pages/SettingsPage'
import { ReportsPage } from './pages/ReportsPage'
import { ReviewPage } from './pages/ReviewPage'
import { HoldingDetailPage } from './pages/HoldingDetailPage'
import { TransactionsPage } from './pages/TransactionsPage'
import { BrokersPage } from './pages/BrokersPage'
import { OwnersPage } from './pages/OwnersPage'
import { WatchlistPage } from './pages/WatchlistPage'
import { DividendsPage } from './pages/DividendsPage'
import { RankingPage } from './pages/RankingPage'
import { ScoreboardPage } from './pages/ScoreboardPage'
import { Box, CircularProgress } from '@mui/material'
import { appTheme } from './theme'

function ProtectedRoutes() {
  const { user, authLoading, passwordRecovery } = usePortfolioContext()

  if (authLoading) {
    return (
      <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <CircularProgress />
      </Box>
    )
  }

  if (!user) return <Navigate to="/login" replace />
  if (passwordRecovery) return <Navigate to="/reset-password" replace />

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<DashboardPage />} />
        <Route path="portfolio" element={<PortfolioPage />} />
        <Route path="portfolio/:symbol" element={<HoldingDetailPage />} />
        <Route path="watchlist" element={<WatchlistPage />} />
        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="dividends" element={<DividendsPage />} />
        <Route path="brokers" element={<BrokersPage />} />
        <Route path="owners" element={<OwnersPage />} />
        <Route path="scoreboard" element={<ScoreboardPage />} />
        <Route path="ranking" element={<RankingPage />} />
        <Route path="compare" element={<ComparePage />} />
        <Route path="planner" element={<PlannerPage />} />
        <Route path="ask" element={<AskPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="indexes" element={<IndexesPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="review" element={<ReviewPage />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <ThemeProvider theme={appTheme}>
      <CssBaseline />
      <BrowserRouter>
        <PortfolioProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/*" element={<ProtectedRoutes />} />
          </Routes>
        </PortfolioProvider>
      </BrowserRouter>
    </ThemeProvider>
  )
}
