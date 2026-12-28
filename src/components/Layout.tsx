import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  AppBar,
  Box,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Toolbar,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material'
import MenuIcon from '@mui/icons-material/Menu'
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined'
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined'
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined'
import CompareArrowsOutlinedIcon from '@mui/icons-material/CompareArrowsOutlined'
import AutoGraphOutlinedIcon from '@mui/icons-material/AutoGraphOutlined'
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined'
import SyncOutlinedIcon from '@mui/icons-material/SyncOutlined'
import AssessmentOutlinedIcon from '@mui/icons-material/AssessmentOutlined'
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined'
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined'
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined'
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined'
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined'
import EmojiEventsOutlinedIcon from '@mui/icons-material/EmojiEventsOutlined'
import LeaderboardOutlinedIcon from '@mui/icons-material/LeaderboardOutlined'
import LogoutOutlinedIcon from '@mui/icons-material/LogoutOutlined'
import { usePortfolioContext } from '../context/PortfolioContext'
import { formatPkr } from '../lib/portfolio'
import { DRAWER_WIDTH } from '../theme'

const nav = [
  { to: '/', label: 'Dashboard', icon: <DashboardOutlinedIcon /> },
  { to: '/portfolio', label: 'Holdings', icon: <AccountBalanceWalletOutlinedIcon /> },
  { to: '/scoreboard', label: 'KMI-30 scoreboard', icon: <EmojiEventsOutlinedIcon /> },
  { to: '/ranking', label: 'Company ranking', icon: <LeaderboardOutlinedIcon /> },
  { to: '/watchlist', label: 'Watchlist', icon: <VisibilityOutlinedIcon /> },
  { to: '/transactions', label: 'Transactions', icon: <ReceiptLongOutlinedIcon /> },
  { to: '/dividends', label: 'Dividends', icon: <PaymentsOutlinedIcon /> },
  { to: '/brokers', label: 'Brokers', icon: <StorefrontOutlinedIcon /> },
  { to: '/owners', label: 'Portfolio owners', icon: <GroupsOutlinedIcon /> },
  { to: '/compare', label: 'Compare', icon: <CompareArrowsOutlinedIcon /> },
  { to: '/planner', label: 'Planner', icon: <AutoGraphOutlinedIcon /> },
  { to: '/settings', label: 'Settings', icon: <SettingsOutlinedIcon /> },
  { to: '/indexes', label: 'Index data', icon: <SyncOutlinedIcon /> },
  { to: '/reports', label: 'Reports', icon: <AssessmentOutlinedIcon /> },
  { to: '/review', label: 'Review queue', icon: <FactCheckOutlinedIcon /> },
]

export function Layout() {
  const theme = useTheme()
  const isDesktop = useMediaQuery(theme.breakpoints.up('md'))
  const [mobileOpen, setMobileOpen] = useState(false)
  const { user, signOut, summary } = usePortfolioContext()
  const location = useLocation()

  const drawer = (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Toolbar sx={{ px: 2.5, gap: 1.5 }}>
        <Box
          sx={{
            width: 36,
            height: 36,
            borderRadius: 2,
            bgcolor: 'primary.main',
            color: 'primary.contrastText',
            display: 'grid',
            placeItems: 'center',
            fontWeight: 700,
            fontSize: 13,
          }}
        >
          PSX
        </Box>
        <Box>
          <Typography variant="subtitle2" lineHeight={1.2}>
            Portfolio Admin
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Enterprise console
          </Typography>
        </Box>
      </Toolbar>
      <Divider />
      <List sx={{ px: 1.25, py: 1.5, flex: 1 }}>
        {nav.map((item) => {
          const selected =
            item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to)
          return (
            <ListItemButton
              key={item.to}
              component={NavLink}
              to={item.to}
              end={item.to === '/'}
              selected={selected}
              onClick={() => setMobileOpen(false)}
              sx={{
                mb: 0.5,
                borderRadius: 2,
                '&.Mui-selected': {
                  bgcolor: 'primary.main',
                  color: 'primary.contrastText',
                  '& .MuiListItemIcon-root': { color: 'inherit' },
                  '&:hover': { bgcolor: 'primary.dark' },
                },
              }}
            >
              <ListItemIcon sx={{ minWidth: 40, color: selected ? 'inherit' : 'text.secondary' }}>
                {item.icon}
              </ListItemIcon>
              <ListItemText primary={item.label} primaryTypographyProps={{ fontSize: 14 }} />
            </ListItemButton>
          )
        })}
      </List>
      <Divider />
      <Box sx={{ p: 2 }}>
        <Typography variant="caption" color="text.secondary" display="block" noWrap>
          {user?.email}
        </Typography>
        <Typography variant="body2" fontWeight={600} sx={{ mt: 0.5 }}>
          {formatPkr(summary.totalValue)}
        </Typography>
        <ListItemButton onClick={() => signOut()} sx={{ mt: 1, borderRadius: 2, px: 1 }}>
          <ListItemIcon sx={{ minWidth: 36 }}>
            <LogoutOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary="Sign out" primaryTypographyProps={{ fontSize: 14 }} />
        </ListItemButton>
      </Box>
    </Box>
  )

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default' }}>
      <AppBar
        position="fixed"
        color="inherit"
        elevation={0}
        sx={{
          width: { md: `calc(100% - ${DRAWER_WIDTH}px)` },
          ml: { md: `${DRAWER_WIDTH}px` },
          borderBottom: '1px solid',
          borderColor: 'divider',
          bgcolor: 'background.paper',
        }}
      >
        <Toolbar>
          {!isDesktop && (
            <IconButton edge="start" onClick={() => setMobileOpen(true)} sx={{ mr: 1 }}>
              <MenuIcon />
            </IconButton>
          )}
          <Typography variant="h6" sx={{ flexGrow: 1, fontSize: 18 }}>
            {nav.find((n) =>
              n.to === '/' ? location.pathname === '/' : location.pathname.startsWith(n.to),
            )?.label ?? 'Console'}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ display: { xs: 'none', sm: 'block' } }}>
            Portfolio value {formatPkr(summary.totalValue)}
          </Typography>
        </Toolbar>
      </AppBar>

      <Box component="nav" sx={{ width: { md: DRAWER_WIDTH }, flexShrink: { md: 0 } }}>
        <Drawer
          variant="temporary"
          open={mobileOpen}
          onClose={() => setMobileOpen(false)}
          ModalProps={{ keepMounted: true }}
          sx={{
            display: { xs: 'block', md: 'none' },
            '& .MuiDrawer-paper': { width: DRAWER_WIDTH },
          }}
        >
          {drawer}
        </Drawer>
        <Drawer
          variant="permanent"
          open
          sx={{
            display: { xs: 'none', md: 'block' },
            '& .MuiDrawer-paper': { width: DRAWER_WIDTH, boxSizing: 'border-box' },
          }}
        >
          {drawer}
        </Drawer>
      </Box>

      <Box
        component="main"
        sx={{
          flexGrow: 1,
          width: { md: `calc(100% - ${DRAWER_WIDTH}px)` },
          minHeight: '100vh',
        }}
      >
        <Toolbar />
        <Box sx={{ p: { xs: 2, md: 3 }, maxWidth: 1280, mx: 'auto' }}>
          <Outlet />
        </Box>
      </Box>
    </Box>
  )
}
