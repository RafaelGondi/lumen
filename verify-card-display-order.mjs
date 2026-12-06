import assert from 'node:assert/strict'
import { sortCardsForDisplay } from './utils/cardDisplayOrder.ts'

const cards = [
  { name: 'Amazon', bankKey: 'bradesco' },
  { name: 'Inter Platinum', bankKey: 'inter' },
  { name: 'Uniclass Platinum+', bankKey: 'itau' },
  { name: 'Visa Infinity', bankKey: 'bradesco' },
  { name: 'Meli Visa', bankKey: 'mercadopago' },
  { name: 'Visa Infinite', bankKey: 'itau' },
]
const before = JSON.stringify(cards)
assert.deepEqual(sortCardsForDisplay(cards).map(c => c.name), [
  'Visa Infinite', 'Visa Infinity', 'Meli Visa', 'Amazon',
  'Inter Platinum', 'Uniclass Platinum+',
])
assert.equal(JSON.stringify(cards), before)
assert.deepEqual(sortCardsForDisplay([]), [])
assert.equal(sortCardsForDisplay(cards.filter(c => c.bankKey !== 'itau'))[0].name, 'Visa Infinity')
console.log('OK: ordem solicitada, demais cartões preservados e lista original intacta.')
