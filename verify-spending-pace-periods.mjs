import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { roundMoney } from './utils/dateMoney.ts'
import { resolveSpendingPaceMonth } from './utils/spendingPacePeriod.ts'

assert.equal(resolveSpendingPaceMonth('2026-11','2026-12'),'2026-11')
assert.equal(resolveSpendingPaceMonth('2025-12','2026-12'),'2025-12')
for (const invalid of [undefined, null, [], ['2026-11'], '2026-13', '2026-00', 'bad', '2027-01']) {
  assert.equal(resolveSpendingPaceMonth(invalid,'2026-12'),'2026-12')
}

const RealDate = Date
class FixedDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : ['2026-12-08T12:00:00'])) }
}
const calls=[]
function calendar(_db, month, scope, categories, supercategories) {
  calls.push({month,scope,categories,supercategories})
  const [year, m]=month.split('-').map(Number)
  const n=new RealDate(year,m,0).getDate()
  const days=Array.from({length:n},(_,index)=>({date:`${month}-${String(index+1).padStart(2,'0')}`,total:index===n-1?100:1,items:[]}))
  return {days,monthTotal:days.reduce((s,d)=>s+d.total,0)}
}
const source=readFileSync('server/utils/spendingPace.ts','utf8').replace(/^import[\s\S]*?from ['"][^'"]+['"]\r?\n/gm,'')
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
const exports={}
new Function('exports','Date','roundMoney','buildSpendingCalendar','createError',code)(exports,FixedDate,roundMoney,calendar,(value)=>Object.assign(new Error(value.statusMessage),value))
const build=exports.buildSpendingPaceReport
const november=build(null,'2026-11',[29],[3])
assert.equal(november.cutoffDay,30)
assert.equal(november.currentTotal,129)
assert.equal(november.previousComparableTotal,130,'October day 31 must be included')
assert.equal(november.projectedTotal,november.currentTotal)
assert.equal(november.days[30].currentDaily,null)
assert.equal(november.days[30].previousDaily,100)
assert.deepEqual(calls.slice(-2).map(c=>[c.scope,c.categories,c.supercategories]),[['purchased',[29],[3]],['purchased',[29],[3]]])
const december=build(null,'2026-12')
assert.equal(december.isCurrentMonth,true)
assert.equal(december.cutoffDay,8)
assert.equal(december.currentTotal,8)
assert.equal(december.previousComparableTotal,8)
assert.equal(december.projectedTotal,31)
assert.equal(december.days[8].currentDaily,null)
const january=build(null,'2026-01')
assert.equal(january.previousMonth,'2025-12')
assert.equal(january.previousComparableTotal,130)
const leap=build(null,'2024-02')
assert.equal(leap.daysInMonth,29)
assert.equal(leap.currentTotal,128)
assert.equal(leap.previousComparableTotal,130)
assert.equal(build(null,'2027-01').cutoffDay,0)
assert.throws(()=>build(null,'2026-13'),/Mês inválido/)
console.log('OK: navegação histórica, query inválida/futura, virada de ano, fevereiro bissexto, meses completos 30/31 dias, filtros e corte do mês atual.')
