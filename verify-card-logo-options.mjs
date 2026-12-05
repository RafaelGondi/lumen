import assert from 'node:assert/strict'

const base = process.env.LUMEN_CARD_TEST_BASE_URL
if (!base) throw new Error('Informe LUMEN_CARD_TEST_BASE_URL de uma instância com base de teste.')
async function api(path, method = 'GET', body) {
  const response = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`)
  return response.json()
}
const payload = {
  name: `Teste logo ${Date.now()}`, bankKey: 'itau', bankName: 'Itaú',
  color: '#111111', lastFour: null, creditLimit: 1000,
  closingDay: 25, dueDay: 1, active: true,
}
let id
try {
  const before = await api('/api/cards')
  const created = await api('/api/cards', 'POST', payload)
  id = created.id
  assert.equal((await api(`/api/cards/${id}`)).logoVariant, 'orange')
  await api(`/api/cards/${id}`, 'PUT', { ...payload, logoVariant: 'blue' })
  assert.equal((await api(`/api/cards/${id}`)).logoVariant, 'blue')
  assert.equal((await api('/api/cards')).find(c => c.id === id).logoVariant, 'blue')
  // Clientes anteriores que não mandam o campo não apagam a seleção.
  await api(`/api/cards/${id}`, 'PUT', payload)
  assert.equal((await api(`/api/cards/${id}`)).logoVariant, 'blue')
  await api(`/api/cards/${id}`, 'PUT', { ...payload, logoVariant: 'orange' })
  assert.equal((await api(`/api/cards/${id}`)).logoVariant, 'orange')
  const after = await api('/api/cards')
  for (const card of before) assert.deepEqual(after.find(c => c.id === card.id), card)
  console.log('OK: padrão laranja, azul persistido, listagem, edição, compatibilidade e cartões existentes intactos.')
} finally {
  if (id) await api(`/api/cards/${id}`, 'DELETE')
}
