import type { SvgIconComponent } from '@mui/icons-material'
import AccountBalanceOutlinedIcon from '@mui/icons-material/AccountBalanceOutlined'
import AgricultureOutlinedIcon from '@mui/icons-material/AgricultureOutlined'
import ApartmentOutlinedIcon from '@mui/icons-material/ApartmentOutlined'
import BoltOutlinedIcon from '@mui/icons-material/BoltOutlined'
import BuildOutlinedIcon from '@mui/icons-material/BuildOutlined'
import BusinessCenterOutlinedIcon from '@mui/icons-material/BusinessCenterOutlined'
import DirectionsCarOutlinedIcon from '@mui/icons-material/DirectionsCarOutlined'
import ElectricBoltOutlinedIcon from '@mui/icons-material/ElectricBoltOutlined'
import FactoryOutlinedIcon from '@mui/icons-material/FactoryOutlined'
import FlightTakeoffOutlinedIcon from '@mui/icons-material/FlightTakeoffOutlined'
import GasMeterOutlinedIcon from '@mui/icons-material/GasMeterOutlined'
import LocalHospitalOutlinedIcon from '@mui/icons-material/LocalHospitalOutlined'
import MemoryOutlinedIcon from '@mui/icons-material/MemoryOutlined'
import OilBarrelOutlinedIcon from '@mui/icons-material/OilBarrelOutlined'
import ScienceOutlinedIcon from '@mui/icons-material/ScienceOutlined'
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined'
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined'
import TireRepairOutlinedIcon from '@mui/icons-material/TireRepairOutlined'
import WidgetsOutlinedIcon from '@mui/icons-material/WidgetsOutlined'
import {
  HOLDING_FALLBACK_LOGO_SYMBOLS,
  HOLDING_LOGO_SYMBOLS,
} from './holding-logo-symbols'
import { UNASSIGNED_SECTOR } from './sectors'

const SECTOR_ICONS: Record<string, SvgIconComponent> = {
  'Commercial Banks': AccountBalanceOutlinedIcon,
  Fertilizer: AgricultureOutlinedIcon,
  'Oil & Gas Exploration': OilBarrelOutlinedIcon,
  'Oil & Gas Marketing': GasMeterOutlinedIcon,
  'Power Generation & Distribution': BoltOutlinedIcon,
  Cement: FactoryOutlinedIcon,
  'Technology & Communication': MemoryOutlinedIcon,
  'Automobile Assembler': DirectionsCarOutlinedIcon,
  'Automobile Parts & Accessories': TireRepairOutlinedIcon,
  Pharmaceuticals: LocalHospitalOutlinedIcon,
  Chemicals: ScienceOutlinedIcon,
  'Textile Composite': ShoppingBagOutlinedIcon,
  'Textile Spinning': ShoppingBagOutlinedIcon,
  'Textile Weaving': ShoppingBagOutlinedIcon,
  'Food & Personal Care': ShoppingBagOutlinedIcon,
  Insurance: BusinessCenterOutlinedIcon,
  'Inv. Banks / Inv. Cos. / Securities Cos.': BusinessCenterOutlinedIcon,
  Engineering: BuildOutlinedIcon,
  'Glass & Ceramics': WidgetsOutlinedIcon,
  'Paper & Board': WidgetsOutlinedIcon,
  'Cable & Electrical Goods': ElectricBoltOutlinedIcon,
  'Leather & Tanneries': WidgetsOutlinedIcon,
  Miscellaneous: WidgetsOutlinedIcon,
  Refinery: OilBarrelOutlinedIcon,
  'Sugar & Allied Industries': AgricultureOutlinedIcon,
  Transport: FlightTakeoffOutlinedIcon,
  'Vanaspati & Allied Industries': AgricultureOutlinedIcon,
  Woollen: ShoppingBagOutlinedIcon,
  'Real Estate Investment Trust': ApartmentOutlinedIcon,
  Modarabas: BusinessCenterOutlinedIcon,
  'Close - End Mutual Fund': BusinessCenterOutlinedIcon,
  [UNASSIGNED_SECTOR]: WidgetsOutlinedIcon,
}

const BROKER_ICONS: Record<string, SvgIconComponent> = {
  'akd pro': AccountBalanceOutlinedIcon,
  'js global': StorefrontOutlinedIcon,
  ktrade: MemoryOutlinedIcon,
}

const HOLDING_PNG_LOGOS = new Set<string>([
  'AGP',
  'AIRLINK',
  'ATRL',
  'CNERGY',
  'COLG',
  'EFERT',
  'ENGROH',
  'FABL',
  'FCCL',
  'FFC',
  'FFL',
  'HUBC',
  'ILP',
  'KEL',
  'LUCK',
  'MARI',
  'MEBL',
  'MLCF',
  'MTL',
  'NETSOL',
  'NRL',
  'OGDC',
  'PAEL',
  'PIAHCLA',
  'PSO',
  'SAZEW',
  'SLM',
  'SYS',
  ...HOLDING_FALLBACK_LOGO_SYMBOLS,
])

const HOLDING_SVG_LOGOS = new Set<string>(HOLDING_LOGO_SYMBOLS)

const BROKER_LOGOS: Record<string, string> = {
  'akd pro': '/entity-logos/brokers/akd-pro.png',
  'js global': '/entity-logos/brokers/js-global.png',
  ktrade: '/entity-logos/brokers/ktrade.png',
}

const PALETTE = [
  '#0f766e',
  '#2563eb',
  '#b45309',
  '#7c3aed',
  '#be123c',
  '#0891b2',
  '#4d7c0f',
  '#c2410c',
  '#334155',
  '#0e7490',
]

export function colorFromKey(key: string): string {
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  return PALETTE[hash % PALETTE.length]
}

export function sectorIcon(sector: string | null | undefined): SvgIconComponent {
  if (!sector) return WidgetsOutlinedIcon
  return SECTOR_ICONS[sector] ?? WidgetsOutlinedIcon
}

export function brokerIcon(name: string | null | undefined): SvgIconComponent {
  if (!name) return StorefrontOutlinedIcon
  const key = name.trim().toLowerCase()
  return BROKER_ICONS[key] ?? StorefrontOutlinedIcon
}

export function holdingLogo(symbol: string): string | undefined {
  const key = symbol.trim().toUpperCase()
  if (HOLDING_PNG_LOGOS.has(key)) return `/entity-logos/holdings/${key}.png`
  if (HOLDING_SVG_LOGOS.has(key)) return `/entity-logos/holdings/${key}.svg`
  return undefined
}

export function brokerLogo(name: string | null | undefined): string | undefined {
  if (!name) return undefined
  return BROKER_LOGOS[name.trim().toLowerCase()]
}

export function holdingInitials(symbol: string): string {
  const clean = symbol.replace(/[^A-Z0-9]/gi, '')
  return (clean.slice(0, 2) || '?').toUpperCase()
}
