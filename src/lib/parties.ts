import type { Broker, PartySummaryRow, PortfolioOwner, Transaction } from '../types'
import { normalizeSymbol, userTransactionFees } from './portfolio'

export function brokerName(brokers: Broker[], id: string | null | undefined): string {
  if (!id) return 'Unassigned'
  return brokers.find((b) => b.id === id)?.name ?? 'Unknown broker'
}

export function ownerName(owners: PortfolioOwner[], id: string | null | undefined): string {
  if (!id) return 'Unassigned'
  return owners.find((o) => o.id === id)?.name ?? 'Unknown owner'
}

export function summarizeByParty(
  txs: Transaction[],
  partyKey: 'broker_id' | 'portfolio_owner_id',
  nameOf: (id: string | null) => string,
): PartySummaryRow[] {
  const map = new Map<string, PartySummaryRow>()

  for (const tx of txs) {
    const id = tx[partyKey] ?? null
    const key = id ?? '__none__'
    const row =
      map.get(key) ??
      ({
        id,
        name: nameOf(id),
        buyQty: 0,
        sellQty: 0,
        netQty: 0,
        buyValue: 0,
        sellValue: 0,
        tradeCount: 0,
      } satisfies PartySummaryRow)

    const qty = Number(tx.quantity)
    const value = qty * Number(tx.price_per_share) + userTransactionFees(tx)
    if (tx.type === 'buy') {
      row.buyQty += qty
      row.buyValue += value
    } else {
      row.sellQty += qty
      row.sellValue += value
    }
    row.tradeCount += 1
    row.netQty = row.buyQty - row.sellQty
    map.set(key, row)
  }

  return [...map.values()].sort((a, b) => b.buyValue + b.sellValue - (a.buyValue + a.sellValue))
}

export function transactionsForSymbol(transactions: Transaction[], symbol: string): Transaction[] {
  const key = normalizeSymbol(symbol)
  return transactions
    .filter((tx) => normalizeSymbol(tx.symbol) === key)
    .sort((a, b) => {
      const d = b.trade_date.localeCompare(a.trade_date)
      if (d !== 0) return d
      return b.created_at.localeCompare(a.created_at)
    })
}
