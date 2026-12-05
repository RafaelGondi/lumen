<script setup lang="ts">
import {
  ArrowLeft,
  ChevronDown,
  Coins,
  CreditCard,
  PieChart,
  Plus,
  Search,
  SlidersHorizontal,
  Undo2,
  Wallet,
} from '@lucide/vue'
import type { Card } from '~/types/card'
import type { CardExpenseSaveResult } from '~/types/cardExpense'
import type {
  CardInvoiceDetail,
  CardInvoiceSpendGroup,
} from '~/types/cardInvoice'
import type { EntrySeriesScope } from '~/types/entry'
import type { SpendingGuardReport } from '~/types/spendingGuard'
import { transacaoFaturaMonth } from '~/utils/cardInvoiceCycle'
import { formatDateBr, roundMoney } from '~/utils/dateMoney'
import {
  defaultSortDir,
  entrySortOptions,
  groupEntriesByCategory,
  groupEntriesBySupercategory,
  sortEntries,
  type EntrySortKey,
} from '~/utils/sortEntries'

const MONTH_NAMES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
]

const route = useRoute()
const cardId = computed(() => Number(route.params.id))
const now = new Date()
const selectedYear = ref(now.getFullYear())
const selectedMonth = ref(now.getMonth() + 1)
const invoiceMonthInitialized = ref(false)
const searchQuery = ref('')
type EntryTypeFilter =
  | 'all'
  | CardInvoiceDetail['entries'][number]['recurrence']
const entryTypeFilter = ref<EntryTypeFilter>('all')
type CardEntrySortKey = EntrySortKey | 'supercategory'
const sortBy = ref<CardEntrySortKey>('date')
const sortDir = ref<'asc' | 'desc'>(defaultCardSortDir('date'))
const expandedCategoryKeys = ref<string[]>([])
const invoiceSectionRef = ref<HTMLElement | null>(null)
const expenseDrawerOpen = ref(false)
const adjustmentDrawerOpen = ref(false)
const rewardDrawerOpen = ref(false)
const creditDrawerOpen = ref(false)
const paymentDrawerOpen = ref(false)
const deleteDialogOpen = ref(false)
const pendingDeleteExpense = ref<CardInvoiceDetail['entries'][number] | null>(
  null,
)
const creditDeleteDialogOpen = ref(false)
const pendingDeleteCredit = ref<InvoiceCredit | null>(null)
const removingCredit = ref(false)
const editingExpense = ref<CardInvoiceDetail['entries'][number] | null>(null)
const duplicatingExpense = ref<CardInvoiceDetail['entries'][number] | null>(
  null,
)
const spendingImpact = ref<{
  report: SpendingGuardReport
  purchase: CardExpenseSaveResult
} | null>(null)
const spendGroupBy = ref<CardInvoiceSpendGroup>('category')

const spendGroupOptions = [
  { value: 'category' as const, label: 'Categoria' },
  { value: 'supercategory' as const, label: 'Supercategoria' },
  { value: 'recurrence' as const, label: 'Tipo' },
]

const entryTypeOptions = [
  { value: 'all' as const, label: 'Tudo' },
  { value: 'single' as const, label: 'Avulsa' },
  { value: 'installment' as const, label: 'Parcelada' },
  { value: 'fixed' as const, label: 'Fixa' },
]

const cardEntrySortOptions: { value: CardEntrySortKey; label: string }[] = [
  ...entrySortOptions,
  { value: 'supercategory', label: 'Supercategoria' },
]

function defaultCardSortDir(key: CardEntrySortKey) {
  return key === 'supercategory' ? 'asc' : defaultSortDir(key)
}

function isGroupedSortKey(
  key: CardEntrySortKey,
): key is 'category' | 'supercategory' {
  return key === 'category' || key === 'supercategory'
}

function todayIsoLocal() {
  const today = new Date()
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
}

function formatMoney(value: number) {
  return value.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  })
}

function rewardValuePerThousand(points: number, credit: number) {
  return points > 0 ? roundMoney((credit / points) * 1000) : 0
}

function setMonthKey(key: string) {
  const [year, month] = key.split('-').map(Number)
  if (!year || !month) return
  selectedYear.value = year
  selectedMonth.value = month
}

function selectProjectionMonth(key: string) {
  setMonthKey(key)
  nextTick(() => {
    invoiceSectionRef.value?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    })
  })
}

function currentInvoiceMonthKey(closingDay: number) {
  return transacaoFaturaMonth(todayIsoLocal(), closingDay)
}

const monthKey = computed(
  () =>
    `${selectedYear.value}-${String(selectedMonth.value).padStart(2, '0')}`,
)

const monthLabel = computed(
  () => `${MONTH_NAMES[selectedMonth.value - 1]} de ${selectedYear.value}`,
)

const {
  data: card,
  pending: cardPending,
  error: cardError,
  refresh: refreshCard,
} = await useFetch<Card>(() => `/api/cards/${cardId.value}`, {
  watch: [cardId],
})

const isCurrentMonth = computed(() => {
  if (!card.value) return false
  return monthKey.value === currentInvoiceMonthKey(card.value.closingDay)
})

watch(
  card,
  (value) => {
    if (!value || invoiceMonthInitialized.value) return
    const queryMonth = route.query.month
    if (typeof queryMonth === 'string' && /^\d{4}-\d{2}$/.test(queryMonth)) {
      setMonthKey(queryMonth)
    } else {
      setMonthKey(currentInvoiceMonthKey(value.closingDay))
    }
    invoiceMonthInitialized.value = true
  },
  { immediate: true },
)

watch(cardId, () => {
  invoiceMonthInitialized.value = false
})

const {
  data: invoice,
  pending: invoicePending,
  refresh: refreshInvoice,
} = await useFetch<CardInvoiceDetail>(
  () => `/api/cards/${cardId.value}/invoice?month=${monthKey.value}`,
  {
    watch: [cardId, monthKey],
    default: () => null,
  },
)

const projectionTotal = computed(() =>
  roundMoney(
    (invoice.value?.projection ?? []).reduce(
      (sum, item) => sum + item.amount,
      0,
    ),
  ),
)

/**
 * Última parcela de compras parceladas nesta fatura.
 * Não filtra por occurrenceMonth: o ciclo da fatura atravessa dois meses do
 * calendário, então a ocorrência quase nunca cai no mês da competência. A API
 * já devolve apenas lançamentos desta fatura.
 */
const lastInstallments = computed(() =>
  (invoice.value?.entries ?? []).filter(
    (entry) =>
      entry.recurrence === 'installment' &&
      entry.installmentIndex !== null &&
      entry.installmentCount !== null &&
      entry.installmentIndex === entry.installmentCount,
  ),
)

const activeSpendGroups = computed(() => {
  if (spendGroupBy.value === 'supercategory') {
    return invoice.value?.supercategories ?? []
  }
  if (spendGroupBy.value === 'recurrence') {
    return invoice.value?.recurrences ?? []
  }
  return invoice.value?.categories ?? []
})

const activeSpendOthersLabel = computed(() => {
  if (spendGroupBy.value === 'supercategory') return 'supercategorias'
  if (spendGroupBy.value === 'recurrence') return 'tipos'
  return 'categorias'
})

const filteredBase = computed(() => {
  const entries = (invoice.value?.entries ?? []).filter(
    (entry) =>
      entryTypeFilter.value === 'all' ||
      entry.recurrence === entryTypeFilter.value,
  )
  const term = searchQuery.value.trim().toLowerCase()
  if (!term) return entries

  return entries.filter((entry) => {
    const amount = entry.amount.toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
    return (
      entry.description.toLowerCase().includes(term) ||
      (entry.categoryName?.toLowerCase().includes(term) ?? false) ||
      (entry.supercategoryName?.toLowerCase().includes(term) ?? false) ||
      (entry.notes?.toLowerCase().includes(term) ?? false) ||
      amount.includes(term)
    )
  })
})

const filteredRewards = computed(() => {
  if (entryTypeFilter.value !== 'all') return []
  const rewards = invoice.value?.rewards ?? []
  const term = searchQuery.value.trim().toLowerCase()
  if (!term) return rewards

  return rewards.filter((reward) => {
    const amount = reward.creditAmount.toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
    const points = reward.pointsUsed.toLocaleString('pt-BR')
    return (
      'cashback crédito resgate pontos'.includes(term) ||
      reward.program.toLowerCase().includes(term) ||
      (reward.notes?.toLowerCase().includes(term) ?? false) ||
      amount.includes(term) ||
      points.includes(term)
    )
  })
})

const filteredCredits = computed(() => {
  if (entryTypeFilter.value !== 'all') return []
  const credits = invoice.value?.credits ?? []
  const term = searchQuery.value.trim().toLowerCase()
  if (!term) return credits

  return credits.filter((credit) => {
    const amount = credit.creditAmount.toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
    return (
      'estorno devolução crédito'.includes(term) ||
      credit.description.toLowerCase().includes(term) ||
      (credit.notes?.toLowerCase().includes(term) ?? false) ||
      amount.includes(term)
    )
  })
})

const visibleItemCount = computed(
  () =>
    filteredEntries.value.length +
    filteredRewards.value.length +
    filteredCredits.value.length,
)

const filteredRewardsTotal = computed(() =>
  roundMoney(
    filteredRewards.value.reduce(
      (total, reward) => total + reward.creditAmount,
      0,
    ),
  ),
)

const filteredCreditsTotal = computed(() =>
  roundMoney(
    filteredCredits.value.reduce(
      (total, credit) => total + credit.creditAmount,
      0,
    ),
  ),
)

const categoryGroups = computed(() =>
  sortBy.value === 'supercategory'
    ? groupEntriesBySupercategory(filteredBase.value)
    : groupEntriesByCategory(filteredBase.value),
)

const showCategoryGroups = computed(
  () => isGroupedSortKey(sortBy.value),
)

const filteredEntries = computed(() => {
  const sortKey: EntrySortKey = isGroupedSortKey(sortBy.value)
    ? 'date'
    : sortBy.value
  return sortEntries(
    filteredBase.value,
    sortKey,
    isGroupedSortKey(sortBy.value) ? 'desc' : sortDir.value,
  )
})

type InvoiceEntry = CardInvoiceDetail['entries'][number]
type InvoiceReward = CardInvoiceDetail['rewards'][number]
type InvoiceCredit = CardInvoiceDetail['credits'][number]
type DateGroupItem =
  | { key: string; kind: 'expense'; entry: InvoiceEntry }
  | { key: string; kind: 'reward'; reward: InvoiceReward }
  | { key: string; kind: 'credit'; credit: InvoiceCredit }

type InvoiceListItem = DateGroupItem

type DateEntryGroup = {
  key: string
  label: string
  weekday: string
  total: number
  items: DateGroupItem[]
}

function entryPurchaseDate(entry: InvoiceEntry) {
  return entry.purchaseDate || entry.date
}

function formatDateGroup(isoDate: string) {
  const date = new Date(`${isoDate}T12:00:00`)
  if (Number.isNaN(date.getTime())) {
    return { label: formatDateBr(isoDate), weekday: '' }
  }

  return {
    label: new Intl.DateTimeFormat('pt-BR', {
      day: 'numeric',
      month: 'long',
    }).format(date),
    weekday: new Intl.DateTimeFormat('pt-BR', {
      weekday: 'long',
    }).format(date).replace(/^./, (letter) => letter.toUpperCase()),
  }
}

const dateGroups = computed<DateEntryGroup[]>(() => {
  const groups = new Map<string, DateEntryGroup>()

  for (const entry of filteredEntries.value) {
    const key = entryPurchaseDate(entry)
    const current = groups.get(key)
    if (current) {
      current.items.push({ key: `expense:${entry.id}`, kind: 'expense', entry })
      current.total = roundMoney(current.total + entry.amount)
      continue
    }

    const formatted = formatDateGroup(key)
    groups.set(key, {
      key,
      ...formatted,
      total: roundMoney(entry.amount),
      items: [{ key: `expense:${entry.id}`, kind: 'expense', entry }],
    })
  }

  for (const reward of filteredRewards.value) {
    const key = reward.creditedAt
    const current = groups.get(key)
    if (current) {
      current.items.push({ key: `reward:${reward.id}`, kind: 'reward', reward })
      current.total = roundMoney(current.total - reward.creditAmount)
      continue
    }

    const formatted = formatDateGroup(key)
    groups.set(key, {
      key,
      ...formatted,
      total: roundMoney(-reward.creditAmount),
      items: [{ key: `reward:${reward.id}`, kind: 'reward', reward }],
    })
  }

  for (const credit of filteredCredits.value) {
    const key = credit.creditedAt
    const current = groups.get(key)
    if (current) {
      current.items.push({ key: `credit:${credit.id}`, kind: 'credit', credit })
      current.total = roundMoney(current.total - credit.creditAmount)
      continue
    }

    const formatted = formatDateGroup(key)
    groups.set(key, {
      key,
      ...formatted,
      total: roundMoney(-credit.creditAmount),
      items: [{ key: `credit:${credit.id}`, kind: 'credit', credit }],
    })
  }

  return [...groups.values()].sort((a, b) =>
    sortDir.value === 'asc' ? a.key.localeCompare(b.key) : b.key.localeCompare(a.key),
  )
})

const sortedListItems = computed<InvoiceListItem[]>(() => {
  const items: InvoiceListItem[] = [
    ...filteredEntries.value.map((entry) => ({
      key: `expense:${entry.id}`,
      kind: 'expense' as const,
      entry,
    })),
    ...filteredRewards.value.map((reward) => ({
      key: `reward:${reward.id}`,
      kind: 'reward' as const,
      reward,
    })),
    ...filteredCredits.value.map((credit) => ({
      key: `credit:${credit.id}`,
      kind: 'credit' as const,
      credit,
    })),
  ]
  const factor = sortDir.value === 'asc' ? 1 : -1

  return items.sort((left, right) => {
    const leftName = left.kind === 'expense'
      ? left.entry.description
      : left.kind === 'reward'
        ? 'Crédito com pontos'
        : left.credit.description
    const rightName = right.kind === 'expense'
      ? right.entry.description
      : right.kind === 'reward'
        ? 'Crédito com pontos'
        : right.credit.description
    const leftAmount = left.kind === 'expense'
      ? left.entry.amount
      : left.kind === 'reward'
        ? left.reward.creditAmount
        : left.credit.creditAmount
    const rightAmount = right.kind === 'expense'
      ? right.entry.amount
      : right.kind === 'reward'
        ? right.reward.creditAmount
        : right.credit.creditAmount
    const leftDate = left.kind === 'expense'
      ? entryPurchaseDate(left.entry)
      : left.kind === 'reward'
        ? left.reward.creditedAt
        : left.credit.creditedAt
    const rightDate = right.kind === 'expense'
      ? entryPurchaseDate(right.entry)
      : right.kind === 'reward'
        ? right.reward.creditedAt
        : right.credit.creditedAt

    const primary =
      sortBy.value === 'amount'
        ? leftAmount - rightAmount
        : leftName.localeCompare(rightName, 'pt-BR', { sensitivity: 'base' })
    if (primary !== 0) return primary * factor
    return rightDate.localeCompare(leftDate)
  })
})

watch(sortBy, (key) => {
  sortDir.value = defaultCardSortDir(key)
  if (isGroupedSortKey(key)) {
    const first = categoryGroups.value[0]
    expandedCategoryKeys.value = first ? [first.key] : []
  }
})

function isCategoryExpanded(key: string) {
  return expandedCategoryKeys.value.includes(key)
}

function toggleCategory(key: string) {
  if (isCategoryExpanded(key)) {
    expandedCategoryKeys.value = expandedCategoryKeys.value.filter(
      (item) => item !== key,
    )
    return
  }
  expandedCategoryKeys.value = [...expandedCategoryKeys.value, key]
}

function shiftMonth(delta: number) {
  const date = new Date(selectedYear.value, selectedMonth.value - 1 + delta, 1)
  selectedYear.value = date.getFullYear()
  selectedMonth.value = date.getMonth() + 1
}

function goToCurrentMonth() {
  if (!card.value) return
  setMonthKey(currentInvoiceMonthKey(card.value.closingDay))
}

function selectMonth({ year, month }: { year: number; month: number }) {
  setMonthKey(`${year}-${String(month).padStart(2, '0')}`)
}

async function onExpenseSaved(result: CardExpenseSaveResult) {
  if (result.invoiceMonth) setMonthKey(result.invoiceMonth)
  await Promise.all([refreshInvoice(), refreshCard()])

  if (
    result.isEditing ||
    result.purchaseDate.slice(0, 7) !== todayIsoLocal().slice(0, 7)
  ) {
    return
  }

  try {
    const report = await $fetch<SpendingGuardReport>('/api/spending-guard')
    spendingImpact.value = { report, purchase: result }
  } catch {
    // O lançamento já foi salvo; uma falha no resumo não deve afetar o fluxo.
    spendingImpact.value = null
  }
}

function statusTone(status: CardInvoiceDetail['status']) {
  if (status === 'open') return 'warning'
  if (status === 'overdue') return 'negative'
  if (status === 'paid') return 'positive'
  return 'neutral'
}

function openExpenseDrawer(
  expense: CardInvoiceDetail['entries'][number] | null,
) {
  duplicatingExpense.value = null
  editingExpense.value = expense
  expenseDrawerOpen.value = true
}

function openDuplicateDrawer(
  expense: CardInvoiceDetail['entries'][number],
) {
  editingExpense.value = null
  duplicatingExpense.value = expense
  expenseDrawerOpen.value = true
}

watch(expenseDrawerOpen, (value) => {
  if (!value) {
    editingExpense.value = null
    duplicatingExpense.value = null
  }
})

function removeExpense(expense: CardInvoiceDetail['entries'][number]) {
  pendingDeleteExpense.value = expense
  deleteDialogOpen.value = true
}

async function confirmDeleteExpense(scope: EntrySeriesScope) {
  const expense = pendingDeleteExpense.value
  pendingDeleteExpense.value = null
  if (!expense) return
  await $fetch(
    `/api/cards/${cardId.value}/expenses/${expense.parentId}?scope=${scope}&occurrenceMonth=${expense.occurrenceMonth}`,
    { method: 'DELETE' },
  )
  await refreshInvoice()
}

function removeCredit(credit: InvoiceCredit) {
  pendingDeleteCredit.value = credit
  creditDeleteDialogOpen.value = true
}

async function confirmCreditRemoval() {
  if (!pendingDeleteCredit.value) return
  removingCredit.value = true
  try {
    await $fetch(
      `/api/cards/${cardId.value}/invoice/credits/${pendingDeleteCredit.value.id}`,
      { method: 'DELETE' },
    )
    creditDeleteDialogOpen.value = false
    pendingDeleteCredit.value = null
    await Promise.all([refreshInvoice(), refreshCard()])
  } finally {
    removingCredit.value = false
  }
}

function cancelDeleteExpense() {
  pendingDeleteExpense.value = null
}

const deleteDialogDescription = computed(() => {
  const expense = pendingDeleteExpense.value
  if (!expense) return 'Escolha o alcance da exclusão.'
  if (expense.recurrence === 'single') {
    return `Excluir "${expense.description}"?`
  }
  return `Excluir "${expense.description}". Escolha o alcance:`
})

const deleteShowsScope = computed(
  () => pendingDeleteExpense.value?.recurrence !== 'single',
)

async function onPaymentSaved() {
  await Promise.all([refreshInvoice(), refreshCard()])
}

async function onInvoiceCreditSaved() {
  await Promise.all([refreshInvoice(), refreshCard()])
}
</script>

<template>
  <div>
    <div v-if="cardError" class="card-missing">
      <UiEmptyState
        title="Cartão não encontrado"
        description="Esse cartão pode ter sido removido."
      >
        <template #action>
          <NuxtLink to="/cartoes">
            <UiButton variant="secondary">
              <template #leading><ArrowLeft /></template>
              Voltar aos cartões
            </UiButton>
          </NuxtLink>
        </template>
      </UiEmptyState>
    </div>

    <div v-else-if="cardPending || !card" class="card-detail-page">
      <UiSkeleton width="14rem" height="1rem" />
      <UiSkeleton width="20rem" height="2rem" />
      <UiSkeleton height="10rem" radius="md" />
      <UiSkeleton height="8rem" radius="md" />
    </div>

    <div v-else class="card-detail-page">
      <PageHeading
        eyebrow="Financeiro / Cartões"
        :title="card.name"
        :description="`${card.bankName} · Vence dia ${card.dueDay} · Fechamento dia ${card.closingDay}`"
      >
        <template #actions>
          <UiButton variant="secondary" @click="navigateTo('/cartoes')">
            <template #leading><ArrowLeft /></template>
            Cartões
          </UiButton>
          <UiButton @click="openExpenseDrawer(null)">
            <template #leading><Plus /></template>
            Nova despesa
          </UiButton>
        </template>
      </PageHeading>

      <DashboardSpendingImpactNotice
        v-if="spendingImpact"
        :report="spendingImpact.report"
        :purchase="spendingImpact.purchase"
        @close="spendingImpact = null"
      />

      <section
        class="card-face"
        :style="{
          background: `linear-gradient(135deg, ${card.color} 0%, ${card.color}d6 100%)`,
        }"
        aria-label="Resumo do cartão"
      >
        <div class="card-face__top">
          <div>
            <p>{{ card.bankName }}</p>
            <strong>{{ card.name }}</strong>
            <span v-if="card.lastFour">•••• {{ card.lastFour }}</span>
          </div>
          <AccountsBankMark
            :name="card.bankName"
            :color="card.color"
            :bank-key="card.bankKey"
            :logo-variant="card.logoVariant"
          />
        </div>
        <div class="card-face__bottom">
          <div>
            <p>Limite</p>
            <strong><UiMoney :value="card.creditLimit" /></strong>
          </div>
          <div class="card-face__closing">
            <p>Fechamento</p>
            <strong>Dia {{ card.closingDay }}</strong>
          </div>
        </div>
      </section>

      <div class="card-insights">
        <UiCard>
          <p class="card-insights__label">Quitação estimada</p>
          <p class="card-insights__value">
            {{ invoice?.estimatedPayoffLabel ?? 'Sem previsão' }}
          </p>
          <p class="card-insights__hint">Mês da última fatura</p>
        </UiCard>
        <UiCard>
          <p class="card-insights__label">Faturas residuais a partir de</p>
          <p class="card-insights__value">
            {{ invoice?.residualInvoicesFrom ?? '—' }}
          </p>
          <p class="card-insights__hint">≤ 15% da média ou &lt; R$ 150</p>
        </UiCard>
      </div>

      <UiCard class="card-projection">
        <CardsInvoiceProjectionChart
          :items="invoice?.projection ?? []"
          :total="projectionTotal"
          :active-month="monthKey"
          @select="selectProjectionMonth"
        />
      </UiCard>

      <div ref="invoiceSectionRef" class="card-invoice-anchor">
        <div class="card-month-nav">
          <UiMonthSwitcher
            :label="monthLabel"
            :year="selectedYear"
            :month="selectedMonth"
            :can-go-previous="true"
            :can-go-next="true"
            :is-current="isCurrentMonth"
            @previous="shiftMonth(-1)"
            @next="shiftMonth(1)"
            @current="goToCurrentMonth"
            @select="selectMonth"
          />
        </div>

        <UiCard v-if="invoicePending && !invoice" class="card-invoice">
          <UiSkeleton width="8rem" height="0.9rem" />
          <UiSkeleton
            width="10rem"
            height="2rem"
            class="card-detail-page__gap"
          />
          <UiSkeleton
            height="0.4rem"
            radius="sm"
            class="card-detail-page__gap"
          />
        </UiCard>

        <UiCard v-else-if="invoice" class="card-invoice">
        <div class="card-invoice__top">
          <div>
            <p class="card-invoice__label">Fatura de {{ invoice.monthLabel }}</p>
            <p class="card-invoice__total">
              <UiMoney :value="invoice.total" />
            </p>
            <div
              v-if="
                invoice.adjustment !== 0 ||
                invoice.rewardsTotal > 0 ||
                invoice.creditsTotal > 0
              "
              class="card-invoice__adjustment"
            >
              <div
                v-if="invoice.adjustment !== 0"
                class="card-invoice__adjustment-row"
              >
                <span>Calculado</span>
                <strong>
                  <UiMoney :value="invoice.entriesSubtotal" />
                </strong>
              </div>
              <div
                v-if="invoice.rewardsTotal > 0"
                class="card-invoice__adjustment-row"
              >
                <span>Créditos com pontos</span>
                <strong class="is-credit">
                  − <UiMoney :value="invoice.rewardsTotal" />
                </strong>
              </div>
              <div
                v-for="reward in invoice.rewards"
                :key="reward.id"
                class="card-invoice__reward-meta"
              >
                <span>{{ reward.program }}</span>
                <span>
                  {{ reward.pointsUsed.toLocaleString('pt-BR') }} pontos ·
                  {{ formatMoney(reward.creditAmount) }} ·
                  {{ formatMoney(rewardValuePerThousand(reward.pointsUsed, reward.creditAmount)) }}/mil ·
                  {{ formatDateBr(reward.creditedAt) }}
                </span>
              </div>
              <div
                v-if="invoice.creditsTotal > 0"
                class="card-invoice__adjustment-row"
              >
                <span>Estornos</span>
                <strong class="is-credit">
                  − <UiMoney :value="invoice.creditsTotal" />
                </strong>
              </div>
              <div
                v-if="invoice.adjustment !== 0"
                class="card-invoice__adjustment-row"
              >
                <span>Ajuste</span>
                <strong
                  :class="{
                    'is-credit': invoice.adjustment < 0,
                    'is-debit': invoice.adjustment > 0,
                  }"
                >
                  {{ invoice.adjustment > 0 ? '+' : '−' }}
                  <UiMoney :value="Math.abs(invoice.adjustment)" />
                </strong>
              </div>
            </div>
            <p
              v-if="invoice.payment"
              class="card-invoice__payment-meta"
            >
              Paga em {{ formatDateBr(invoice.payment.paymentDate) }}
              · {{ invoice.payment.accountName }}
            </p>
            <span
              class="card-invoice__status"
              :class="`card-invoice__status--${statusTone(invoice.status)}`"
            >
              {{ invoice.statusLabel }}
            </span>
          </div>
          <div class="card-invoice__dates">
            <p>Fechamento: dia {{ invoice.closingDay }}</p>
            <p>Vencimento: dia {{ invoice.dueDay }}</p>
          </div>
        </div>

        <div class="card-invoice__limit">
          <div class="card-invoice__limit-row">
            <span>Limite comprometido</span>
            <strong>
              <UiMoney :value="invoice.usedAmount" />
              /
              <UiMoney :value="invoice.creditLimit" />
              • {{ invoice.usedPercent }}%
            </strong>
          </div>
          <div class="card-invoice__bar" aria-hidden="true">
            <span :style="{ width: `${invoice.usedPercent}%` }" />
          </div>
          <p>
            Disponível:
            <UiMoney :value="invoice.availableAmount" />
          </p>
        </div>

        <div class="card-invoice__actions">
          <UiButton
            variant="secondary"
            @click="rewardDrawerOpen = true"
          >
            <template #leading><Coins /></template>
            Pontos
          </UiButton>
          <UiButton
            v-if="invoice.status !== 'paid'"
            variant="secondary"
            @click="creditDrawerOpen = true"
          >
            <template #leading><Undo2 /></template>
            Estorno
          </UiButton>
          <UiButton
            v-if="invoice.status !== 'paid'"
            variant="secondary"
            @click="adjustmentDrawerOpen = true"
          >
            <template #leading><SlidersHorizontal /></template>
            Ajuste
          </UiButton>
          <UiButton
            v-if="invoice.status !== 'paid' && invoice.total > 0"
            @click="paymentDrawerOpen = true"
          >
            <template #leading><Wallet /></template>
            Pagar fatura
          </UiButton>
        </div>
      </UiCard>
      </div>

      <CardsLastInstallmentsBanner
        v-if="lastInstallments.length"
        :items="lastInstallments"
      />

      <UiCard class="card-categories">
        <div class="card-categories__heading">
          <div>
            <h2>Composição dos gastos</h2>
            <p>{{ invoice?.monthLabel ?? monthLabel }}</p>
          </div>
          <UiSegmentedControl
            v-model="spendGroupBy"
            :options="spendGroupOptions"
            aria-label="Agrupar gastos"
          />
        </div>

        <CardsInvoiceSpendDonut
          v-if="activeSpendGroups.length"
          :items="activeSpendGroups"
          :others-label="activeSpendOthersLabel"
        />

        <UiEmptyState
          v-else
          title="Sem gastos neste mês"
          description="Quando houver compras nesta competência, o resumo por categoria aparece aqui."
        >
          <template #icon><PieChart /></template>
        </UiEmptyState>
      </UiCard>

      <UiCard class="card-entries" padding="none">
        <div class="card-entries__header">
          <div>
            <h2>Lançamentos</h2>
            <p>
              {{ visibleItemCount }}
              {{ visibleItemCount === 1 ? 'item' : 'itens' }}
            </p>
          </div>
          <div class="card-entries__controls">
            <UiSegmentedControl
              v-model="entryTypeFilter"
              :options="entryTypeOptions"
              aria-label="Filtrar lançamentos por tipo"
            />
            <UiSegmentedControl
              v-model="sortBy"
              :options="cardEntrySortOptions"
              aria-label="Ordenar lançamentos"
            />
          </div>
        </div>

        <div class="card-entries__search">
          <Search aria-hidden="true" />
          <input
            v-model="searchQuery"
            type="search"
            placeholder="Buscar por descrição ou valor..."
            aria-label="Buscar lançamentos"
          />
        </div>

        <div
          v-if="dateGroups.length && sortBy === 'date'"
          class="card-date-groups"
        >
          <section
            v-for="group in dateGroups"
            :key="group.key"
            class="card-date-group"
          >
            <header class="card-date-group__header">
              <div class="card-date-group__date">
                <strong>{{ group.label }}</strong>
                <span>
                  <template v-if="group.weekday">{{ group.weekday }} · </template>
                  {{ group.items.length }}
                  {{ group.items.length === 1 ? 'lançamento' : 'lançamentos' }}
                  · <UiMoney :value="group.total" />
                </span>
              </div>
            </header>
            <div class="card-date-group__body">
              <template v-for="item in group.items" :key="item.key">
                <CardsCardInvoiceEntryRow
                  v-if="item.kind === 'expense'"
                  :entry="item.entry"
                  @duplicate="openDuplicateDrawer(item.entry)"
                  @edit="openExpenseDrawer(item.entry)"
                  @remove="removeExpense(item.entry)"
                />
                <CardsCardInvoiceRewardRow
                  v-else-if="item.kind === 'reward'"
                  :reward="item.reward"
                  @manage="rewardDrawerOpen = true"
                />
                <CardsCardInvoiceCreditRow
                  v-else
                  :credit="item.credit"
                  :readonly="invoice?.status === 'paid'"
                  @remove="removeCredit(item.credit)"
                />
              </template>
            </div>
          </section>
        </div>

        <div v-else-if="visibleItemCount && showCategoryGroups" class="card-entry-groups">
          <section
            v-if="filteredRewards.length || filteredCredits.length"
            class="card-entry-group"
          >
            <div class="card-entry-group__header card-entry-group__header--static">
              <span class="card-entry-group__icon" aria-hidden="true">
                <span class="card-entry-group__reward-icon"><Coins /></span>
              </span>
              <span class="card-entry-group__meta">
                <strong>Créditos na fatura</strong>
                <span>
                  {{ filteredRewards.length + filteredCredits.length }}
                  {{ filteredRewards.length + filteredCredits.length === 1 ? 'item' : 'itens' }}
                </span>
              </span>
              <strong class="card-entry-group__total is-credit">
                − <UiMoney :value="filteredRewardsTotal + filteredCreditsTotal" />
              </strong>
            </div>
            <div class="card-entry-group__body">
              <CardsCardInvoiceRewardRow
                v-for="reward in filteredRewards"
                :key="reward.id"
                :reward="reward"
                @manage="rewardDrawerOpen = true"
              />
              <CardsCardInvoiceCreditRow
                v-for="credit in filteredCredits"
                :key="credit.id"
                :credit="credit"
                :readonly="invoice?.status === 'paid'"
                @remove="removeCredit(credit)"
              />
            </div>
          </section>
          <section
            v-for="group in categoryGroups"
            :key="group.key"
            class="card-entry-group"
          >
            <button
              type="button"
              class="card-entry-group__header"
              :aria-expanded="isCategoryExpanded(group.key)"
              @click="toggleCategory(group.key)"
            >
              <span class="card-entry-group__icon" aria-hidden="true">
                <CategoriesCategoryIconChip
                  v-if="group.categoryIcon && group.categoryColor"
                  :icon="group.categoryIcon"
                  :color="group.categoryColor"
                />
                <span v-else class="card-entry-group__fallback">?</span>
              </span>
              <span class="card-entry-group__meta">
                <strong>{{ group.name }}</strong>
                <span>
                  {{ group.entries.length }}
                  {{ group.entries.length === 1 ? 'item' : 'itens' }}
                </span>
              </span>
              <strong class="card-entry-group__total">
                <UiMoney :value="group.total" />
              </strong>
              <ChevronDown
                class="card-entry-group__chevron"
                :class="{
                  'card-entry-group__chevron--open': isCategoryExpanded(
                    group.key,
                  ),
                }"
                aria-hidden="true"
              />
            </button>
            <div
              v-show="isCategoryExpanded(group.key)"
              class="card-entry-group__body"
            >
              <CardsCardInvoiceEntryRow
                v-for="entry in group.entries"
                :key="entry.id"
                :entry="entry"
                compact
                @duplicate="openDuplicateDrawer(entry)"
                @edit="openExpenseDrawer(entry)"
                @remove="removeExpense(entry)"
              />
            </div>
          </section>
        </div>

        <UiList v-else-if="sortedListItems.length">
          <UiListItem
            v-for="item in sortedListItems"
            :key="item.key"
            class="card-entry-wrap"
          >
            <CardsCardInvoiceEntryRow
              v-if="item.kind === 'expense'"
              :entry="item.entry"
              @duplicate="openDuplicateDrawer(item.entry)"
              @edit="openExpenseDrawer(item.entry)"
              @remove="removeExpense(item.entry)"
            />
            <CardsCardInvoiceRewardRow
              v-else-if="item.kind === 'reward'"
              :reward="item.reward"
              @manage="rewardDrawerOpen = true"
            />
            <CardsCardInvoiceCreditRow
              v-else
              :credit="item.credit"
              :readonly="invoice?.status === 'paid'"
              @remove="removeCredit(item.credit)"
            />
          </UiListItem>
        </UiList>

        <UiEmptyState
          v-else
          title="Nenhum lançamento neste mês"
          description="Adicione uma despesa ou troque o mês para consultar outra fatura."
        >
          <template #icon><CreditCard /></template>
          <template #action>
            <UiButton @click="openExpenseDrawer(null)">
              <template #leading><Plus /></template>
              Nova despesa
            </UiButton>
          </template>
        </UiEmptyState>
      </UiCard>

      <CardsCardExpenseFormDrawer
        v-model:open="expenseDrawerOpen"
        :card="card"
        :expense="editingExpense"
        :duplicate-from="duplicatingExpense"
        @saved="onExpenseSaved"
      />
      <CardsCardInvoiceAdjustmentDrawer
        v-if="invoice"
        v-model:open="adjustmentDrawerOpen"
        :card="card"
        :invoice="invoice"
        @saved="refreshInvoice"
      />
      <CardsCardInvoiceCreditDrawer
        v-if="invoice"
        v-model:open="creditDrawerOpen"
        :card="card"
        :invoice="invoice"
        @saved="onInvoiceCreditSaved"
      />
      <CardsCardRewardProgramDrawer
        v-if="invoice"
        v-model:open="rewardDrawerOpen"
        :card="card"
        :invoice="invoice"
        @saved="refreshInvoice"
      />
      <CardsCardInvoicePaymentDrawer
        v-if="invoice"
        v-model:open="paymentDrawerOpen"
        :card="card"
        :invoice="invoice"
        @saved="onPaymentSaved"
      />
      <UiSeriesScopeDialog
        v-model:open="deleteDialogOpen"
        title="Excluir despesa"
        :description="deleteDialogDescription"
        :show-scope-options="deleteShowsScope"
        confirm-label="Excluir"
        @confirm="confirmDeleteExpense"
        @cancel="cancelDeleteExpense"
      />
      <UiConfirmDialog
        v-model:open="creditDeleteDialogOpen"
        title="Remover estorno"
        :description="`Remover o estorno ${pendingDeleteCredit?.description ?? ''} desta fatura?`"
        confirm-label="Remover estorno"
        :busy="removingCredit"
        @confirm="confirmCreditRemoval"
        @cancel="pendingDeleteCredit = null"
      />
    </div>
  </div>
</template>

<style scoped>
.card-detail-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.card-detail-page__gap {
  margin-top: var(--space-3);
}

.card-missing {
  margin-top: var(--space-8);
}

.card-face {
  display: flex;
  min-height: 10rem;
  padding: var(--space-6);
  flex-direction: column;
  justify-content: space-between;
  border-radius: var(--radius-lg);
  color: white;
}

.card-face__top,
.card-face__bottom {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
}

.card-face__top p,
.card-face__bottom p {
  font-size: var(--text-xs);
  opacity: 0.85;
}

.card-face__top strong {
  display: block;
  margin-top: var(--space-1);
  font-size: var(--text-lg);
  font-weight: var(--weight-semibold);
}

.card-face__top span {
  display: block;
  margin-top: var(--space-2);
  font-size: var(--text-sm);
  letter-spacing: 0.08em;
  opacity: 0.9;
}

.card-face__bottom strong {
  display: block;
  margin-top: 0.2rem;
  font-size: var(--text-md);
  font-weight: var(--weight-semibold);
}

.card-face__closing {
  text-align: right;
}

.card-insights {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-4);
}

.card-insights__label {
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.card-insights__value {
  margin-top: var(--space-2);
  color: var(--color-ink);
  font-size: var(--text-lg);
  font-weight: var(--weight-semibold);
}

.card-insights__hint {
  margin-top: var(--space-2);
  color: var(--color-ink-muted);
  font-size: var(--text-2xs);
}

.card-projection__heading h2,
.card-categories__heading h2,
.card-entries__header h2 {
  color: var(--color-ink);
  font-size: var(--text-md);
  font-weight: var(--weight-semibold);
}

.card-categories__heading p,
.card-entries__header p {
  margin-top: var(--space-1);
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.card-month-nav {
  display: flex;
  justify-content: flex-start;
}

.card-invoice-anchor {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  scroll-margin-top: var(--space-6);
}

.card-invoice__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
}

.card-invoice__label {
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.card-invoice__total {
  margin-top: var(--space-2);
  color: var(--color-ink);
  font-size: clamp(1.5rem, 2vw, var(--text-2xl));
  font-weight: var(--weight-semibold);
  letter-spacing: -0.02em;
}

.card-invoice__status {
  display: inline-flex;
  margin-top: var(--space-3);
  padding: 0.3rem 0.55rem;
  border-radius: var(--radius-round);
  font-size: var(--text-2xs);
  font-weight: var(--weight-semibold);
}

.card-invoice__status--warning {
  background: var(--color-warning-soft);
  color: var(--color-warning);
}

.card-invoice__status--positive {
  background: var(--color-positive-soft);
  color: var(--color-positive-ink);
}

.card-invoice__status--negative {
  background: var(--color-negative-soft);
  color: var(--color-negative-ink);
}

.card-invoice__status--neutral {
  background: var(--color-surface-subtle);
  color: var(--color-ink-secondary);
}

.card-invoice__dates {
  color: var(--color-ink-secondary);
  font-size: var(--text-xs);
  text-align: right;
}

.card-invoice__dates p + p {
  margin-top: var(--space-1);
}

.card-invoice__limit {
  margin-top: var(--space-5);
  padding-top: var(--space-4);
  border-top: 1px solid var(--color-border);
}

.card-invoice__limit-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  color: var(--color-ink-secondary);
  font-size: var(--text-xs);
}

.card-invoice__limit-row strong {
  color: var(--color-ink);
  font-weight: var(--weight-semibold);
  font-variant-numeric: tabular-nums;
}

.card-invoice__bar {
  overflow: hidden;
  height: 0.4rem;
  margin: var(--space-3) 0 var(--space-2);
  border-radius: var(--radius-round);
  background: var(--color-border);
}

.card-invoice__bar span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--color-positive);
}

.card-invoice__limit > p {
  color: var(--color-ink-muted);
  font-size: var(--text-2xs);
}

.card-invoice__adjustment {
  display: flex;
  width: fit-content;
  max-width: 100%;
  margin: var(--space-3) 0;
  padding: var(--space-3) var(--space-4);
  flex-direction: column;
  gap: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-subtle);
}

.card-invoice__adjustment-row {
  display: flex;
  min-width: 11rem;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-4);
}

.card-invoice__adjustment-row span {
  color: var(--color-ink-secondary);
  font-size: var(--text-sm);
}

.card-invoice__adjustment-row strong {
  color: var(--color-ink);
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.card-invoice__adjustment-row strong.is-credit {
  color: var(--color-positive-ink);
}

.card-invoice__adjustment-row strong.is-debit {
  color: var(--color-negative-ink);
}

.card-invoice__reward-meta {
  display: flex;
  padding-top: var(--space-2);
  justify-content: space-between;
  gap: var(--space-4);
  border-top: 1px solid var(--color-border);
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.card-invoice__reward-meta span:last-child {
  text-align: right;
}

.card-invoice__payment-meta {
  margin: var(--space-2) 0;
  color: var(--color-ink-secondary);
  font-size: var(--text-xs);
}

.card-invoice__actions {
  display: flex;
  margin-top: var(--space-4);
  flex-wrap: wrap;
  gap: var(--space-2);
}

.card-categories {
  overflow: visible;
}

.card-categories :deep(.ak-card__body) {
  overflow: visible;
}

.card-categories__heading {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
  margin-bottom: var(--space-4);
}

.card-entries__header,
.card-entries__search {
  padding: var(--space-5) var(--space-5) 0;
}

.card-entries__header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
}

.card-entries__controls {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}


.card-entries__search {
  display: flex;
  margin-top: var(--space-4);
  padding-bottom: var(--space-4);
  align-items: center;
  gap: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.card-entries__search svg {
  width: 1rem;
  height: 1rem;
  color: var(--color-ink-muted);
  flex-shrink: 0;
}

.card-entries__search input {
  width: 100%;
  min-height: 2.25rem;
  border: 0;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-sm);
}

.card-entries__search input:focus {
  outline: none;
}

.card-entry-wrap :deep(.card-entry) {
  border-bottom: 0;
}

.card-entry-wrap + .card-entry-wrap {
  border-top: 1px solid var(--color-border);
}

.card-date-group + .card-date-group {
  margin-top: var(--space-4);
  border-top: 1px solid var(--color-border);
}

.card-date-group__header {
  padding: var(--space-3) var(--space-5) var(--space-2);
  background: var(--color-surface);
}

.card-date-group__date {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 0.1rem;
}

.card-date-group__date strong {
  color: var(--color-ink);
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  line-height: 1.3;
}

.card-date-group__date span {
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}

.card-date-group__body :deep(.card-entry:last-child) {
  border-bottom: 0;
}

.card-entry-groups {
  border-top: 1px solid var(--color-border);
}

.card-entry-group + .card-entry-group {
  border-top: 1px solid var(--color-border);
}

.card-entry-group__header {
  display: flex;
  width: 100%;
  padding: var(--space-4) var(--space-5);
  align-items: center;
  gap: var(--space-3);
  border: 0;
  background: var(--color-surface);
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color var(--transition-fast);
}

.card-entry-group__header:hover {
  background: var(--color-surface-subtle);
}

.card-entry-group__header--static {
  cursor: default;
}

.card-entry-group__header--static:hover {
  background: var(--color-surface);
}

.card-entry-group__icon {
  display: grid;
  flex-shrink: 0;
  place-items: center;
}

.card-entry-group__fallback {
  display: grid;
  width: 2.25rem;
  height: 2.25rem;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-subtle);
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
}

.card-entry-group__reward-icon {
  display: grid;
  width: 2.25rem;
  height: 2.25rem;
  place-items: center;
  border-radius: var(--radius-sm);
  background: var(--color-positive);
  color: white;
}

.card-entry-group__reward-icon svg {
  width: 1rem;
  height: 1rem;
}

.card-entry-group__meta {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 0.15rem;
}

.card-entry-group__meta strong {
  color: var(--color-ink);
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
}

.card-entry-group__meta span {
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.card-entry-group__total {
  color: var(--color-ink);
  font-size: var(--text-md);
  font-weight: var(--weight-semibold);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.card-entry-group__total.is-credit {
  color: var(--color-positive-ink);
}

.card-entry-group__chevron {
  width: 1rem;
  height: 1rem;
  flex-shrink: 0;
  color: var(--color-ink-muted);
  transition: transform var(--transition-fast);
}

.card-entry-group__chevron--open {
  transform: rotate(180deg);
}

.card-entry-group__body {
  border-top: 1px solid var(--color-border);
  background: var(--color-surface-subtle);
}

.card-entry-group__body :deep(.card-entry:last-child) {
  border-bottom: 0;
}

@media (max-width: 860px) {
  .card-insights {
    grid-template-columns: 1fr;
  }

  .card-invoice__top {
    flex-direction: column;
  }

  .card-invoice__dates {
    text-align: left;
  }

  .card-entry-group__body :deep(.card-entry--compact) {
    padding-left: var(--space-5);
  }

  .card-month-nav {
    width: 100%;
  }

  .card-month-nav :deep(.month-switcher) {
    width: 100%;
  }

  .card-entry-group__header {
    gap: var(--space-2);
  }

  .card-entry-group__total {
    font-size: var(--text-md);
  }
}
</style>
