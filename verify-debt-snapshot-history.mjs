import assert from 'node:assert/strict'
import { selectedDebtSnapshotBalance as balance } from './utils/debtSnapshotHistory.ts'
const snapshot = JSON.stringify([
  { id: 'entry:23', balance: 34273.15 },
  { id: 'entry:156', balance: 6000 },
  { id: 'entry:157', balance: 500 },
  { id: 'card:3', balance: 4251.71 },
  { id: 'card:5', balance: 3148.85 },
  { id: 'card:9', balance: 1714.59 },
  { id: 'card:4', balance: 1436.49 },
  { id: 'card:7', balance: 426.24 },
  { id: 'card:8', balance: 135.96 },
])
const cards = [3,4,5,7,8,9].map(id => `card:${id}`)
assert.equal(balance(snapshot,cards),11113.84)
assert.equal(balance(snapshot,['card:5']),3148.85)
assert.equal(balance(snapshot,[...cards,'entry:23','entry:156','entry:157']),51886.99)
assert.equal(balance(snapshot,[...cards,'manual:1']),null)
assert.equal(balance(JSON.stringify([{id:'card:5',balance:4525.28}]),cards),null)
assert.equal(balance(JSON.stringify([{id:'card:5',balance:0}]),['card:5']),0)
assert.equal(balance(snapshot,[]),0)
assert.equal(balance('invalid',['card:5']),null)
assert.equal(balance('null',['card:5']),null)
assert.equal(balance(JSON.stringify([{id:'card:5',balance:'10'}]),['card:5']),null)
assert.equal(balance(JSON.stringify([{id:'card:5',balance:2},{id:'card:5',balance:3}]),['card:5']),null)
assert.equal(balance(snapshot,['card:5','card:5']),3148.85)
console.log('OK: mesma seleção no histórico; dívidas excluídas não entram; dados ausentes não viram zero; snapshots inválidos e saldos zerados cobertos.')
