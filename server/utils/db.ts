import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'

let db: Database.Database | undefined

function hasColumn(
  database: Database.Database,
  table: string,
  column: string,
) {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all() as {
    name: string
  }[]
  return columns.some((item) => item.name === column)
}

function addMonthsAnchored(date: string, months: number) {
  const [yearRaw, monthRaw, dayRaw] = date.split('-').map(Number)
  const total = yearRaw! * 12 + monthRaw! - 1 + months
  const year = Math.floor(total / 12)
  const month = (total % 12) + 1
  const day = Math.min(dayRaw!, new Date(year, month, 0).getDate())
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function migrateExpandedSeries(database: Database.Database) {
  const migrationKey = 'entries_parent_series_v2'
  const done = database
    .prepare('SELECT 1 FROM app_migrations WHERE key = ?')
    .get(migrationKey)

  if (done) return

  type LegacyRow = {
    id: number
    type: 'income' | 'expense'
    accountId: number
    categoryId: number | null
    description: string
    amount: number
    statementName: string | null
    notes: string | null
    recurrence: 'installment' | 'fixed'
    date: string
    endDate: string | null
    installmentCount: number | null
    installmentIndex: number | null
    groupId: string
    status: 'pending' | 'received' | 'paid'
    createdAt: string
  }

  const migrate = database.transaction(() => {
    const groupIds = database
      .prepare(
        `SELECT group_id AS groupId
         FROM entries
         WHERE group_id IS NOT NULL
           AND recurrence IN ('installment', 'fixed')
         GROUP BY group_id`,
      )
      .all() as { groupId: string }[]

    const selectRows = database.prepare(
      `SELECT
         id,
         type,
         account_id AS accountId,
         category_id AS categoryId,
         description,
         amount,
         statement_name AS statementName,
         notes,
         recurrence,
         date,
         end_date AS endDate,
         installment_count AS installmentCount,
         installment_index AS installmentIndex,
         group_id AS groupId,
         status,
         created_at AS createdAt
       FROM entries
       WHERE group_id = ?
       ORDER BY date ASC, id ASC`,
    )

    const insertException = database.prepare(
      `INSERT OR REPLACE INTO entry_occurrence_exceptions (
         entry_id, occurrence_month, action, due_date, amount,
         description, category_id, statement_name, notes, created_at
       ) VALUES (?, ?, 'edit', ?, ?, ?, ?, ?, ?, ?)`,
    )

    const insertPayment = database.prepare(
      `INSERT OR REPLACE INTO entry_occurrence_payments (
         entry_id, occurrence_month, state, payment_date, created_at, updated_at
       ) VALUES (?, ?, 'paid', ?, ?, ?)`,
    )

    for (const { groupId } of groupIds) {
      const rows = selectRows.all(groupId) as LegacyRow[]
      const parent = rows[0]
      if (!parent) continue

      const count =
        parent.recurrence === 'installment'
          ? parent.installmentCount ?? rows.length
          : null
      const endDate =
        parent.recurrence === 'installment'
          ? addMonthsAnchored(parent.date, Math.max((count ?? 1) - 1, 0))
          : parent.endDate ??
            (rows.length > 1 ? rows.at(-1)?.date ?? null : null)

      database
        .prepare(
          `UPDATE entries
           SET date = ?,
               end_date = ?,
               installment_count = ?,
               installment_index = NULL,
               payment_state = 'auto',
               payment_date = NULL
           WHERE id = ?`,
        )
        .run(parent.date, endDate, count, parent.id)

      for (const row of rows.slice(1)) {
        const month = row.date.slice(0, 7)
        const expectedDate = addMonthsAnchored(
          parent.date,
          Math.max((row.installmentIndex ?? rows.indexOf(row) + 1) - 1, 0),
        )

        if (
          row.amount !== parent.amount ||
          row.description !== parent.description ||
          row.categoryId !== parent.categoryId ||
          row.statementName !== parent.statementName ||
          row.notes !== parent.notes ||
          row.date !== expectedDate
        ) {
          insertException.run(
            parent.id,
            month,
            row.date,
            row.amount,
            row.description,
            row.categoryId,
            row.statementName,
            row.notes,
            row.createdAt,
          )
        }

        if (
          (row.status === 'paid' || row.status === 'received') &&
          row.date > todayLocal()
        ) {
          insertPayment.run(
            parent.id,
            month,
            row.createdAt,
            row.createdAt,
            row.createdAt,
          )
        }
      }

      if (rows.length > 1) {
        const ids = rows.slice(1).map((row) => row.id)
        const placeholders = ids.map(() => '?').join(', ')
        database
          .prepare(`DELETE FROM entries WHERE id IN (${placeholders})`)
          .run(...ids)
      }
    }

    database
      .prepare(
        `UPDATE entries
         SET payment_state = 'paid',
             payment_date = created_at
         WHERE recurrence = 'single'
           AND status IN ('paid', 'received')
           AND date > ?`,
      )
      .run(todayLocal())

    database
      .prepare(
        'INSERT INTO app_migrations (key, applied_at) VALUES (?, ?)',
      )
      .run(migrationKey, todayLocal())
  })

  migrate()
}

function migrateEntriesForCards(database: Database.Database) {
  const columns = database.prepare('PRAGMA table_info(entries)').all() as {
    name: string
    notnull: number
  }[]
  const accountColumn = columns.find((column) => column.name === 'account_id')
  const supportsCards =
    columns.some((column) => column.name === 'card_id') &&
    accountColumn?.notnull === 0

  if (supportsCards) return

  database.pragma('foreign_keys = OFF')
  try {
    database.transaction(() => {
      database.exec(`
        CREATE TABLE entries_card_v1 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          type TEXT NOT NULL CHECK (type IN ('income', 'expense', 'transfer')),
          account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
          card_id INTEGER REFERENCES cards(id) ON DELETE CASCADE,
          category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
          description TEXT NOT NULL,
          amount REAL NOT NULL,
          statement_name TEXT,
          notes TEXT,
          recurrence TEXT NOT NULL CHECK (recurrence IN ('single', 'installment', 'fixed')),
          date TEXT NOT NULL,
          end_date TEXT,
          installment_count INTEGER,
          installment_index INTEGER,
          group_id TEXT,
          status TEXT NOT NULL CHECK (status IN ('pending', 'received', 'paid')),
          created_at TEXT NOT NULL,
          payment_state TEXT NOT NULL DEFAULT 'auto',
          payment_date TEXT,
          month_end INTEGER NOT NULL DEFAULT 0,
          CHECK (
            (account_id IS NOT NULL AND card_id IS NULL) OR
            (account_id IS NULL AND card_id IS NOT NULL)
          )
        );

        INSERT INTO entries_card_v1 (
          id, type, account_id, card_id, category_id, description, amount,
          statement_name, notes, recurrence, date, end_date,
          installment_count, installment_index, group_id, status, created_at,
          payment_state, payment_date, month_end
        )
        SELECT
          id, type, account_id, NULL, category_id, description, amount,
          statement_name, notes, recurrence, date, end_date,
          installment_count, installment_index, group_id, status, created_at,
          payment_state, payment_date, month_end
        FROM entries;

        DROP TABLE entries;
        ALTER TABLE entries_card_v1 RENAME TO entries;

        CREATE INDEX idx_entries_account_date
          ON entries (account_id, date);
        CREATE INDEX idx_entries_card_date
          ON entries (card_id, date);
      `)
    })()
  } finally {
    database.pragma('foreign_keys = ON')
  }
}

function migrateEntryDestinationAccount(database: Database.Database) {
  const columns = database.prepare('PRAGMA table_info(entries)').all() as {
    name: string
  }[]
  if (columns.some((column) => column.name === 'destination_account_id')) {
    return
  }

  database.exec(`
    ALTER TABLE entries
      ADD COLUMN destination_account_id INTEGER
      REFERENCES accounts(id) ON DELETE CASCADE;
    CREATE INDEX IF NOT EXISTS idx_entries_destination_date
      ON entries (destination_account_id, date);
  `)
}

function migrate(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS app_migrations (
      key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS supercategories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      color TEXT NOT NULL,
      icon TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL COLLATE NOCASE,
      type TEXT NOT NULL CHECK (type IN ('expense', 'income', 'transfer')),
      color TEXT NOT NULL,
      icon TEXT NOT NULL,
      supercategory_id INTEGER REFERENCES supercategories(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      UNIQUE (name, type)
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_key TEXT NOT NULL,
      bank_name TEXT NOT NULL,
      name TEXT NOT NULL COLLATE NOCASE,
      initial_balance REAL NOT NULL DEFAULT 0,
      color TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (bank_name, name)
    );

    -- Cartões de crédito (sem compras/fatura nesta fase).
    -- closing_day = dia da virada; o próprio dia já abre o novo ciclo.
    -- due_day = dia de VENCIMENTO do boleto.
    CREATE TABLE IF NOT EXISTS cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL COLLATE NOCASE,
      bank_key TEXT NOT NULL,
      bank_name TEXT NOT NULL,
      color TEXT NOT NULL,
      last_four TEXT,
      credit_limit REAL NOT NULL DEFAULT 0,
      closing_day INTEGER NOT NULL CHECK (closing_day BETWEEN 1 AND 31),
      due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE (bank_name, name)
    );

    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK (type IN ('income', 'expense', 'transfer')),
      account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
      destination_account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
      card_id INTEGER REFERENCES cards(id) ON DELETE CASCADE,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      statement_name TEXT,
      notes TEXT,
      recurrence TEXT NOT NULL CHECK (recurrence IN ('single', 'installment', 'fixed')),
      date TEXT NOT NULL,
      end_date TEXT,
      installment_count INTEGER,
      installment_index INTEGER,
      group_id TEXT,
      status TEXT NOT NULL CHECK (status IN ('pending', 'received', 'paid')),
      created_at TEXT NOT NULL,
      CHECK (
        (account_id IS NOT NULL AND card_id IS NULL) OR
        (account_id IS NULL AND card_id IS NOT NULL)
      )
    );

    CREATE INDEX IF NOT EXISTS idx_entries_account_date
      ON entries (account_id, date);
  `)

  if (!hasColumn(database, 'entries', 'payment_state')) {
    database.exec(
      `ALTER TABLE entries
       ADD COLUMN payment_state TEXT NOT NULL DEFAULT 'auto'`,
    )
  }

  if (!hasColumn(database, 'entries', 'payment_date')) {
    database.exec('ALTER TABLE entries ADD COLUMN payment_date TEXT')
  }

  if (!hasColumn(database, 'entries', 'month_end')) {
    database.exec(
      'ALTER TABLE entries ADD COLUMN month_end INTEGER NOT NULL DEFAULT 0',
    )
  }

  if (!hasColumn(database, 'entries', 'track_as_debt')) {
    database.exec(
      'ALTER TABLE entries ADD COLUMN track_as_debt INTEGER NOT NULL DEFAULT 0',
    )
    database.exec(`
      UPDATE entries
      SET track_as_debt = 1
      WHERE type = 'expense'
        AND card_id IS NULL
        AND (
          lower(description) LIKE '%dívida%'
          OR lower(description) LIKE '%divida%'
          OR lower(description) LIKE '%empréstimo%'
          OR lower(description) LIKE '%emprestimo%'
          OR lower(description) LIKE '%financiamento%'
          OR lower(description) LIKE '%consórcio%'
          OR lower(description) LIKE '%consorcio%'
          OR category_id IN (
            SELECT id FROM categories
            WHERE lower(name) LIKE '%dívida%'
               OR lower(name) LIKE '%divida%'
               OR lower(name) LIKE '%empréstimo%'
               OR lower(name) LIKE '%emprestimo%'
               OR lower(name) LIKE '%financiamento%'
               OR lower(name) LIKE '%consórcio%'
               OR lower(name) LIKE '%consorcio%'
          )
        )
    `)
  }

  database.exec(`
    CREATE TABLE IF NOT EXISTS entry_occurrence_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      occurrence_month TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('paid', 'unpaid')),
      payment_date TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (entry_id, occurrence_month)
    );

    CREATE TABLE IF NOT EXISTS entry_occurrence_exceptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      occurrence_month TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('edit', 'exclude')),
      due_date TEXT,
      amount REAL,
      description TEXT,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      statement_name TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (entry_id, occurrence_month)
    );

    CREATE INDEX IF NOT EXISTS idx_occurrence_payments_entry_month
      ON entry_occurrence_payments (entry_id, occurrence_month);

    CREATE INDEX IF NOT EXISTS idx_occurrence_exceptions_entry_month
      ON entry_occurrence_exceptions (entry_id, occurrence_month);
  `)

  if (
    !hasColumn(
      database,
      'entry_occurrence_exceptions',
      'exclude_from_totals',
    )
  ) {
    database.exec(
      'ALTER TABLE entry_occurrence_exceptions ADD COLUMN exclude_from_totals INTEGER',
    )
  }

  migrateEntriesForCards(database)
  if (!hasColumn(database, 'entries', 'exclude_from_totals')) {
    database.exec(
      'ALTER TABLE entries ADD COLUMN exclude_from_totals INTEGER NOT NULL DEFAULT 0',
    )
  }
  database.exec(
    'CREATE INDEX IF NOT EXISTS idx_entries_card_date ON entries (card_id, date)',
  )
  migrateEntryDestinationAccount(database)
  migrateExpandedSeries(database)
  migrateCardInvoiceAdjustments(database)
  migrateCardInvoiceRewards(database)
  migrateCardInvoiceCredits(database)
  migrateCardRewardPrograms(database)
  migrateCardInvoicePayments(database)
  if (!hasColumn(database, 'cards', 'logo_variant')) {
    database.exec("ALTER TABLE cards ADD COLUMN logo_variant TEXT NOT NULL DEFAULT 'orange' CHECK (logo_variant IN ('orange', 'blue'))")
  }
  migrateCardRewardAccruals(database)
  migrateCardRewardAdjustments(database)
  migrateSpendingLimits(database)
  migrateProjectionSnapshots(database)
  migrateCashFlowSnapshots(database)
  migrateProjectionScenarios(database)
  migrateCategorizationRules(database)
  migrateDebtTracking(database)
  migrateAssets(database)
  migrateFinancialSecurity(database)
}

function migrateFinancialSecurity(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS financial_security_assets (
      asset_id INTEGER PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS financial_security_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      monthly_cost_override REAL CHECK (monthly_cost_override > 0),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS financial_security_income_sources (
      entry_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS financial_security_accounts (
      account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `)
  if (!hasColumn(database, 'financial_security_settings', 'cost_mode')) {
    database.exec(
      `ALTER TABLE financial_security_settings
       ADD COLUMN cost_mode TEXT NOT NULL DEFAULT 'historical'
       CHECK (cost_mode IN ('historical', 'projected'))`,
    )
  }
}

function migrateAssets(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL
        CHECK (type IN ('fgts', 'investment', 'reserve', 'property', 'vehicle', 'other')),
      name TEXT NOT NULL,
      current_balance REAL NOT NULL CHECK (current_balance >= 0),
      monthly_contribution REAL NOT NULL DEFAULT 0 CHECK (monthly_contribution >= 0),
      annual_yield_rate REAL NOT NULL DEFAULT 0
        CHECK (annual_yield_rate >= 0 AND annual_yield_rate <= 1000),
      balance_date TEXT NOT NULL,
      notes TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_assets_active_type
      ON assets (active, type, name);

    CREATE TABLE IF NOT EXISTS asset_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN (
        'contribution', 'yield', 'withdrawal',
        'adjustment_credit', 'adjustment_debit', 'balance_confirmation'
      )),
      amount REAL NOT NULL CHECK (amount >= 0),
      movement_date TEXT NOT NULL,
      scheduled_date TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_asset_movements_asset_date
      ON asset_movements (asset_id, movement_date, id);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_movements_schedule_override
      ON asset_movements (asset_id, kind, scheduled_date)
      WHERE scheduled_date IS NOT NULL;
  `)
}

function migrateDebtTracking(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS debt_sources (
      entry_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS debt_card_sources (
      card_id INTEGER PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS debt_snapshots (
      month TEXT PRIMARY KEY,
      total REAL NOT NULL,
      breakdown_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS manual_debts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      creditor TEXT,
      current_balance REAL NOT NULL CHECK (current_balance >= 0),
      start_date TEXT NOT NULL,
      target_date TEXT,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      notes TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS manual_debt_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      debt_id INTEGER NOT NULL REFERENCES manual_debts(id) ON DELETE CASCADE,
      amount REAL NOT NULL CHECK (amount > 0),
      payment_date TEXT NOT NULL,
      account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
      entry_id INTEGER REFERENCES entries(id) ON DELETE SET NULL,
      notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_manual_debt_payments_debt_date
      ON manual_debt_payments (debt_id, payment_date);
  `)

  // Preserva a seleção feita na primeira versão do relatório. Depois dessa
  // migração, desmarcar no formulário também desativa a fonte correspondente.
  database.exec(`
    UPDATE entries
    SET track_as_debt = 1
    WHERE track_as_debt = 0
      AND id IN (
        SELECT entry_id FROM debt_sources WHERE enabled = 1
      )
  `)
}

function migrateProjectionScenarios(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS projection_scenarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projection_scenario_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scenario_id INTEGER NOT NULL
        REFERENCES projection_scenarios(id) ON DELETE CASCADE,
      change_type TEXT NOT NULL
        CHECK (change_type IN ('income', 'expense', 'reduction', 'installment')),
      amount REAL NOT NULL CHECK (amount > 0),
      start_month TEXT NOT NULL,
      day INTEGER NOT NULL DEFAULT 1 CHECK (day BETWEEN 1 AND 28),
      duration_months INTEGER CHECK (duration_months IS NULL OR duration_months > 0)
    );

    CREATE INDEX IF NOT EXISTS idx_projection_scenario_items_scenario
      ON projection_scenario_items (scenario_id, id);
  `)
}

function migrateCategorizationRules(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS categorization_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_field TEXT NOT NULL
        CHECK (match_field IN ('description', 'statement_name', 'either')),
      match_operator TEXT NOT NULL
        CHECK (match_operator IN ('contains', 'starts_with', 'equals')),
      pattern TEXT NOT NULL,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      active INTEGER NOT NULL DEFAULT 1,
      match_count INTEGER NOT NULL DEFAULT 0,
      last_matched_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_categorization_rules_active_category
      ON categorization_rules (active, category_id);
  `)
}

function migrateProjectionSnapshots(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS projection_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('auto', 'manual')),
      snapshot_month TEXT NOT NULL,
      horizon_months INTEGER NOT NULL,
      points_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_projection_snapshots_month
      ON projection_snapshots (snapshot_month DESC, created_at DESC);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_projection_snapshots_auto_month
      ON projection_snapshots (snapshot_month)
      WHERE kind = 'auto';
  `)
}

function migrateCashFlowSnapshots(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS cash_flow_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot_month TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('scheduled', 'recovery')),
      points_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cash_flow_snapshots_month
      ON cash_flow_snapshots (snapshot_month DESC);
  `)
}

function migrateSpendingLimits(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS spending_limit_global (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN ('fixed', 'percentage')),
      value REAL NOT NULL CHECK (value > 0),
      effective_from TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS spending_limits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL CHECK (scope IN ('category', 'supercategory')),
      reference_id INTEGER NOT NULL,
      month TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount > 0),
      recurring INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE (scope, reference_id, month)
    );

    CREATE INDEX IF NOT EXISTS idx_spending_limits_scope_month
      ON spending_limits (scope, month);
  `)

  const hasDefault = database
    .prepare('SELECT 1 FROM spending_limit_global LIMIT 1')
    .get()

  if (!hasDefault) {
    database
      .prepare(
        `INSERT INTO spending_limit_global (kind, value, effective_from, created_at)
         VALUES ('percentage', 25, '2020-01', ?)`,
      )
      .run(todayLocal())
  }

  database.exec(`
    UPDATE categories
    SET supercategory_id = (
      SELECT s.id
      FROM supercategories s
      WHERE lower(trim(s.name)) = lower(trim(categories.name))
      LIMIT 1
    )
    WHERE type = 'expense'
      AND supercategory_id IS NULL
      AND EXISTS (
        SELECT 1
        FROM supercategories s
        WHERE lower(trim(s.name)) = lower(trim(categories.name))
      );
  `)
}

function migrateCardInvoiceAdjustments(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS card_invoice_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      invoice_month TEXT NOT NULL,
      amount REAL NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (card_id, invoice_month)
    );

    CREATE INDEX IF NOT EXISTS idx_card_invoice_adj_card_month
      ON card_invoice_adjustments (card_id, invoice_month);
  `)
}

function migrateCardInvoiceRewards(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS card_invoice_rewards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      invoice_month TEXT NOT NULL,
      program TEXT NOT NULL,
      points_used INTEGER NOT NULL CHECK (points_used > 0),
      credit_amount REAL NOT NULL CHECK (credit_amount > 0),
      credited_at TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_card_invoice_rewards_card_month
      ON card_invoice_rewards (card_id, invoice_month, credited_at, id);
  `)
}

function migrateCardInvoiceCredits(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS card_invoice_credits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      invoice_month TEXT NOT NULL,
      description TEXT NOT NULL,
      credit_amount REAL NOT NULL CHECK (credit_amount > 0),
      credited_at TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_card_invoice_credits_card_month
      ON card_invoice_credits (card_id, invoice_month, credited_at, id);
  `)
}

function migrateCardRewardPrograms(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS card_reward_programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL UNIQUE REFERENCES cards(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      points_balance INTEGER NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
      value_per_thousand REAL NOT NULL CHECK (value_per_thousand > 0),
      earning_basis TEXT NOT NULL DEFAULT 'brl'
        CHECK (earning_basis IN ('brl', 'usd')),
      points_per_unit REAL NOT NULL DEFAULT 1 CHECK (points_per_unit > 0),
      projection_currency_rate REAL
        CHECK (projection_currency_rate IS NULL OR projection_currency_rate > 0),
      default_destination TEXT NOT NULL
        CHECK (default_destination IN ('invoice', 'account')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS card_reward_redemptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      program_id INTEGER NOT NULL
        REFERENCES card_reward_programs(id) ON DELETE CASCADE,
      destination TEXT NOT NULL CHECK (destination IN ('invoice', 'account')),
      invoice_month TEXT,
      invoice_reward_id INTEGER
        REFERENCES card_invoice_rewards(id) ON DELETE SET NULL,
      account_id INTEGER REFERENCES accounts(id) ON DELETE RESTRICT,
      entry_id INTEGER REFERENCES entries(id) ON DELETE SET NULL,
      points_used INTEGER NOT NULL CHECK (points_used > 0),
      cash_amount REAL NOT NULL CHECK (cash_amount > 0),
      redeemed_at TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      CHECK (
        (destination = 'invoice' AND invoice_month IS NOT NULL
          AND invoice_reward_id IS NOT NULL AND account_id IS NULL
          AND entry_id IS NULL)
        OR
        (destination = 'account' AND invoice_month IS NULL
          AND invoice_reward_id IS NULL AND account_id IS NOT NULL
          AND entry_id IS NOT NULL)
      )
    );

    CREATE INDEX IF NOT EXISTS idx_card_reward_redemptions_program_date
      ON card_reward_redemptions (program_id, redeemed_at DESC, id DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_card_reward_redemptions_invoice_reward
      ON card_reward_redemptions (invoice_reward_id)
      WHERE invoice_reward_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_card_reward_redemptions_entry
      ON card_reward_redemptions (entry_id)
      WHERE entry_id IS NOT NULL;
  `)

  if (!hasColumn(database, 'card_reward_programs', 'earning_basis')) {
    database.exec(
      "ALTER TABLE card_reward_programs ADD COLUMN earning_basis TEXT NOT NULL DEFAULT 'brl'",
    )
  }

  if (!hasColumn(database, 'card_reward_programs', 'points_per_unit')) {
    database.exec(
      'ALTER TABLE card_reward_programs ADD COLUMN points_per_unit REAL NOT NULL DEFAULT 1',
    )
  }
  if (!hasColumn(database, 'card_reward_programs', 'projection_currency_rate')) {
    database.exec(
      'ALTER TABLE card_reward_programs ADD COLUMN projection_currency_rate REAL',
    )
  }
}

function migrateCardInvoicePayments(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS card_invoice_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      invoice_month TEXT NOT NULL,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      entry_id INTEGER NOT NULL REFERENCES entries(id),
      entries_subtotal REAL NOT NULL,
      adjustment REAL NOT NULL DEFAULT 0,
      total_paid REAL NOT NULL,
      payment_date TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (card_id, invoice_month)
    );

    CREATE INDEX IF NOT EXISTS idx_card_invoice_pay_card_month
      ON card_invoice_payments (card_id, invoice_month);
  `)
}

function migrateCardRewardAccruals(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS card_reward_accruals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      program_id INTEGER NOT NULL
        REFERENCES card_reward_programs(id) ON DELETE CASCADE,
      payment_id INTEGER NOT NULL
        REFERENCES card_invoice_payments(id) ON DELETE CASCADE,
      invoice_month TEXT NOT NULL,
      eligible_amount REAL NOT NULL CHECK (eligible_amount >= 0),
      earning_basis TEXT NOT NULL CHECK (earning_basis IN ('brl', 'usd')),
      points_per_unit REAL NOT NULL CHECK (points_per_unit > 0),
      currency_rate REAL CHECK (currency_rate IS NULL OR currency_rate > 0),
      points_earned INTEGER NOT NULL CHECK (points_earned > 0),
      created_at TEXT NOT NULL,
      UNIQUE (program_id, invoice_month),
      UNIQUE (payment_id)
    );

    CREATE INDEX IF NOT EXISTS idx_card_reward_accruals_program_month
      ON card_reward_accruals (program_id, invoice_month DESC, id DESC);
  `)
}

function migrateCardRewardAdjustments(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS card_reward_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      program_id INTEGER NOT NULL
        REFERENCES card_reward_programs(id) ON DELETE CASCADE,
      points_delta INTEGER NOT NULL CHECK (points_delta <> 0),
      adjusted_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_card_reward_adjustments_program_date
      ON card_reward_adjustments (program_id, adjusted_at DESC, id DESC);
  `)
}

export function useDb() {
  if (!db) {
    // Arquivo persistente fora do .output; sobrescreva com LUMEN_DB_PATH se necessário.
    const file =
      process.env.LUMEN_DB_PATH ?? join(process.cwd(), '.data', 'lumen.sqlite3')

    mkdirSync(dirname(file), { recursive: true })

    db = new Database(file)
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    migrate(db)
    seedCategoriesIfEmpty(db)
    seedAccountsIfEmpty(db)
  }

  return db
}

/** Data local no formato YYYY-MM-DD (sem UTC). */
export function todayLocal(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')

  return `${now.getFullYear()}-${month}-${day}`
}

export function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  )
}
