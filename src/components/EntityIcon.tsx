import { Avatar, Box, Stack, Typography } from '@mui/material'
import type { ReactNode } from 'react'
import {
  brokerIcon,
  brokerLogo,
  colorFromKey,
  holdingInitials,
  holdingLogo,
  sectorIcon,
} from '../lib/entity-icons'

type Size = 'small' | 'medium'

const sizeMap = {
  small: { box: 28, font: 11, icon: 16 },
  medium: { box: 36, font: 13, icon: 18 },
} as const

function IconBadge({
  color,
  size = 'small',
  imageSrc,
  imageAlt,
  children,
}: {
  color: string
  size?: Size
  imageSrc?: string
  imageAlt?: string
  children: ReactNode
}) {
  const dims = sizeMap[size]
  return (
    <Avatar
      variant="rounded"
      src={imageSrc}
      alt={imageAlt}
      sx={{
        width: dims.box,
        height: dims.box,
        flexShrink: 0,
        bgcolor: imageSrc ? '#fff' : `${color}18`,
        color,
        fontSize: dims.font,
        fontWeight: 700,
        borderRadius: 1.5,
        border: `1px solid ${color}33`,
        '& .MuiAvatar-img': {
          width: '78%',
          height: '78%',
          objectFit: 'contain',
        },
        '& .MuiSvgIcon-root': { fontSize: dims.icon },
      }}
    >
      {children}
    </Avatar>
  )
}

export function HoldingIcon({
  symbol,
  size = 'small',
}: {
  symbol: string
  size?: Size
}) {
  return (
    <IconBadge
      color={colorFromKey(symbol)}
      size={size}
      imageSrc={holdingLogo(symbol)}
      imageAlt={`${symbol} logo`}
    >
      {holdingInitials(symbol)}
    </IconBadge>
  )
}

export function SectorIcon({
  sector,
  size = 'small',
}: {
  sector: string | null | undefined
  size?: Size
}) {
  const Icon = sectorIcon(sector)
  const key = sector || 'Unassigned'
  return (
    <IconBadge color={colorFromKey(key)} size={size}>
      <Icon />
    </IconBadge>
  )
}

export function BrokerIcon({
  name,
  size = 'small',
}: {
  name: string | null | undefined
  size?: Size
}) {
  const Icon = brokerIcon(name)
  const key = name || 'Broker'
  return (
    <IconBadge
      color={colorFromKey(key)}
      size={size}
      imageSrc={brokerLogo(name)}
      imageAlt={name ? `${name} logo` : undefined}
    >
      <Icon />
    </IconBadge>
  )
}

export function EntityLabel({
  icon,
  primary,
  secondary,
  primaryVariant = 'body1',
  noWrap = true,
}: {
  icon: ReactNode
  primary: ReactNode
  secondary?: ReactNode
  primaryVariant?: 'body1' | 'body2' | 'subtitle1' | 'h6'
  noWrap?: boolean
}) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
      {icon}
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant={primaryVariant} fontWeight={600} noWrap={noWrap}>
          {primary}
        </Typography>
        {secondary != null && secondary !== '' && (
          <Typography
            variant="caption"
            color="text.secondary"
            display="block"
            noWrap={noWrap}
          >
            {secondary}
          </Typography>
        )}
      </Box>
    </Stack>
  )
}
