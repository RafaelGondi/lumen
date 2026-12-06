import type { Card } from '~/types/card'

type CardIdentity = Pick<Card, 'name' | 'bankKey'>

function priority(card: CardIdentity) {
  const name = card.name.trim().toLocaleLowerCase('pt-BR')
  if (card.bankKey === 'itau' && /^visa infinit[ey]$/.test(name)) return 0
  if (card.bankKey === 'bradesco' && /^visa infinit[ey]$/.test(name)) return 1
  if (card.bankKey === 'mercadopago' && name === 'meli visa') return 2
  if (card.bankKey === 'bradesco' && name === 'amazon') return 3
  if (card.bankKey === 'inter' && name === 'inter platinum') return 4
  if (card.bankKey === 'itau' && name.includes('platinum+')) return 5
  return 6
}

/** Preferência de exibição; não modifica a lista original nem dados financeiros. */
export function sortCardsForDisplay<T extends CardIdentity>(cards: readonly T[]): T[] {
  return [...cards].sort((a, b) =>
    priority(a) - priority(b) || a.name.localeCompare(b.name, 'pt-BR'),
  )
}
