import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  insertHoldingsData,
  resetHoldingsData,
  type AlertConditionSeed,
  type NotificationSeed,
  type StockSeed,
  type TradeSeed,
} from '../fixtures/db'

// 仕様: 要件 docs/requirements/price-alerts.md の「条件を決める画面」（基準42〜基準46）と「条件を足すダイアログ」（基準48・基準49・基準51〜基準53）、
//   判定の基準のうち E2E のもの（基準25: 同じ条件を足す）、通知のリストの「条件を決める」のリンク（基準35・基準41 の PR③ の部分）の E2E。
// テスト計画: プラン docs/plans/price-alerts/plan.md 5.1 の PR③ の E2E の行（price-alerts.spec.ts）。
// 画面の文言と構造: プラン 4.6「画面」・4.8 の PR③
//   - /alerts: 左上に「← 通知」のリンク（/notifications）、見出し「条件を決める」、見出しと同じ行の右に「条件を足す」のボタン、説明文。
//     条件のリストは <ul role="list">（aria-labelledby で名前は「条件を決める」）。1件が1つの <li>で、1行目に対象、2行目に条件の文、右に「削除」のボタン。
//   - 削除の確認は alertdialog（名前は「この条件を削除しますか？」）。「キャンセル」「削除する」。失敗は「削除できませんでした」。
//   - 条件を足すダイアログは <dialog>（名前は「条件を足す」）。欄: select「種類」、fieldset「対象」の radio「全銘柄」「銘柄を選ぶ」と select「銘柄」、
//     fieldset「向き」の radio、text の input「値」。ボタンは「キャンセル」「足す」。注記は role="status" の箱（対象の下）と種類の下。
// 実行の前提: 前の機能の E2E と同じ（zero_e2e、API は利用者A で起動、beforeEach でデータを入れ替える、順に実行、America/Los_Angeles）。
//   条件は、画面から足す基準（基準25・基準51・基準52）以外は insertHoldingsData の alertConditions で直接入れる（足した日の既定は 2026-11-01）。
//   分割に合わせた値（基準43）は、実際の今日（2026-11-18 より後）までの分割で割るので、分割の日を 2026-11-10 にして実行する日に左右されないようにする。
// mock は境界の外側（ブラウザから見たネットワーク = page.route）にだけ使う。

// 1件失敗しても後続を止めずに、順に実行する（同じ DB を使うため）。
test.describe.configure({ mode: 'default' })

// 前の機能の E2E と同じく、UTC より遅いタイムゾーンで実行する。
test.use({ timezoneId: 'America/Los_Angeles' })

test.beforeEach(async () => {
  await resetHoldingsData()
})

const ALERTS_PATH = '/alerts'
const NOTIFICATIONS_PATH = '/notifications'
const ALERT_CONDITIONS_API = '/api/alert-conditions'
const NOTIFICATIONS_API = '/api/notifications'

// ---- 画面の文言（要件38〜要件51） ----
const BACK_LINK = '← 通知'
const TITLE = '条件を決める'
const ADD_BUTTON = '条件を足す'
const DESCRIPTION = '終値が保存されたとき（毎日 18:00 の取得・今すぐ更新・価格の CSV の登録）に、条件に当てはまる銘柄があれば通知のリストに並べます。'
const EMPTY_TITLE = '条件はまだありません。'
const EMPTY_HINT = '「条件を足す」から決めてください。'
const FETCH_ERROR = '条件を取得できませんでした。時間をおいて開き直してください。'
const NOT_HELD_NOTE = '保有していないので判定しません'
const DELETE_MESSAGE = 'この条件を削除しますか？'
const DELETE_NOTE = 'この条件で出た通知は、通知のリストに残ります。'
const DELETE_ERROR = '削除できませんでした'
const DUPLICATE_ERROR = '同じ条件がすでにあります'
const SUBMIT_ERROR = '足せませんでした'
const EMPTY_VALUE_ERROR = '値を入れてください'
const PERCENT_DOWN_ERROR = '0.1 から 99.9 までの数を、小数第1位まで入れてください'
const ALL_NOTE = '全銘柄にすると、あとで買った銘柄にも効きます'
const AMOUNT_NOTE = '金額と価格は銘柄ごとに桁と通貨が違うので、1つの銘柄だけに決めます'
const NO_HELD_NOTE = '保有している銘柄がありません'
const PEAK_NOTE = '最高値は、今の保有が始まった日からの終値の最高値です'
const NOTIFICATIONS_FETCH_ERROR = '通知を取得できませんでした。時間をおいて開き直してください。'
const KIND_PRICE = '決めた価格（1つの銘柄だけ）'
const KIND_PNL = '含み損益の金額（1つの銘柄だけ）'

// ---- テストデータ（要件定義の成功基準の銘柄マスタ） ----
const BUY_DATE = '2026-01-10'
const TOYOTA_100: TradeSeed = { code: '7203', side: 'buy', quantity: 100, price: '2500.0', tradeDate: BUY_DATE }
const SONY_100: TradeSeed = { code: '6758', side: 'buy', quantity: 100, price: '3000.0', tradeDate: BUY_DATE }
const APPLE_10: TradeSeed = { code: 'AAPL', side: 'buy', quantity: 10, price: '150.00', tradeDate: BUY_DATE }
const APPLE: StockSeed = { code: 'AAPL', name: 'Apple', currency: 'USD' }
/** Aは 6758・7203・AAPL を保有している（基準48〜基準53 の前提）。 */
const HOLD_THREE = { stocks: [APPLE], trades: [TOYOTA_100, SONY_100, APPLE_10] }

const COST_ALL_20: AlertConditionSeed = { kind: 'cost', scope: 'all', direction: 'down', threshold: '20' }

// ---- 画面の要素 ----
function alertList(page: Page): Locator {
  return page.getByRole('list', { name: TITLE, exact: true })
}

function alertRows(page: Page): Locator {
  return alertList(page).getByRole('listitem')
}

function title(page: Page): Locator {
  return page.getByRole('heading', { name: TITLE, exact: true })
}

function addTrigger(page: Page): Locator {
  return page.getByRole('button', { name: ADD_BUTTON, exact: true })
}

function addDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: ADD_BUTTON, exact: true })
}

function deleteDialog(page: Page): Locator {
  return page.getByRole('alertdialog', { name: DELETE_MESSAGE, exact: true })
}

function kindSelect(dialog: Locator): Locator {
  return dialog.getByRole('combobox', { name: '種類', exact: true })
}

function stockSelect(dialog: Locator): Locator {
  return dialog.getByRole('combobox', { name: '銘柄', exact: true })
}

function valueInput(dialog: Locator): Locator {
  return dialog.getByRole('textbox', { name: '値', exact: true })
}

function radio(dialog: Locator, name: string): Locator {
  return dialog.getByRole('radio', { name, exact: true })
}

function submitButton(dialog: Locator): Locator {
  return dialog.getByRole('button', { name: '足す', exact: true })
}

/** 条件を足す POST の要求の数を数え始める（足されていないことの確かめ）。 */
function countAddRequests(page: Page): () => number {
  let count = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith(ALERT_CONDITIONS_API)) count += 1
  })
  return () => count
}

/** 行（<li>）の文字が、parts を順に含むこと（対象 → 条件の文 → 注記 → 削除）。 */
async function expectRowParts(row: Locator, ...parts: string[]): Promise<void> {
  const escaped = parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  await expect(row).toHaveText(new RegExp(escaped.join('.*')))
}

/** /alerts を開いて、「条件を足す」を押し、ダイアログを返す。 */
async function openAddDialog(page: Page): Promise<Locator> {
  await page.goto(ALERTS_PATH)
  await addTrigger(page).click()
  const dialog = addDialog(page)
  await expect(dialog).toBeVisible()
  return dialog
}

// =====================================================================================================================
// 条件を決める画面（要件38〜要件44）
// =====================================================================================================================

test('基準42: 「← 通知」・見出し・「条件を足す」・説明文があり、5件が 全銘柄の2件 → 7203 → 9984（保有していない。注記つき）→ AAPL の順に、対象・条件の文・「削除」で並ぶ', async ({ page }) => {
  // Given: Aが 7203・6758・AAPL を保有（9984 は保有していない）。次の順に足した条件（id の順）。
  await insertHoldingsData({
    ...HOLD_THREE,
    alertConditions: [
      { kind: 'pnl', scope: 'stock', stockCode: 'AAPL', direction: 'gain', threshold: '300' },
      COST_ALL_20,
      { kind: 'price', scope: 'stock', stockCode: '7203', direction: 'above', threshold: '3000' },
      { kind: 'prev', scope: 'all', direction: 'either', threshold: '2.5' },
      { kind: 'price', scope: 'stock', stockCode: '9984', direction: 'above', threshold: '8000' },
    ],
  })

  await page.goto(ALERTS_PATH)

  await expect(page.getByRole('link', { name: BACK_LINK, exact: true })).toHaveAttribute('href', NOTIFICATIONS_PATH)
  await expect(title(page)).toBeVisible()
  await expect(addTrigger(page)).toBeVisible()
  await expect(page.getByText(DESCRIPTION, { exact: true })).toBeVisible()
  const rows = alertRows(page)
  await expect(rows).toHaveCount(5)
  await expectRowParts(rows.nth(0), '全銘柄', '取得価格から 20% 以上 下がったら', '削除')
  await expectRowParts(rows.nth(1), '全銘柄', '前の取引日から 2.5% 以上 動いたら（上がっても下がっても）', '削除')
  await expectRowParts(rows.nth(2), '7203 トヨタ自動車', '3,000円 以上になったら', '削除')
  await expectRowParts(rows.nth(3), '9984 ソフトバンクグループ', '8,000円 以上になったら', NOT_HELD_NOTE, '削除')
  await expectRowParts(rows.nth(4), 'AAPL Apple', '含み益が 300.00ドル 以上になったら', '削除')
  // 注記は9984の行だけ。
  for (const index of [0, 1, 2, 4]) {
    await expect(rows.nth(index)).not.toContainText(NOT_HELD_NOTE)
  }
  // 各行の「削除」は名前が「削除」。
  await expect(rows.nth(0).getByRole('button', { name: '削除', exact: true })).toBeVisible()
})

test('基準43: 7203 の決めた価格 8,000円（2026-11-02 に足した）と、その後の分割 1→3 のとき、「8,000円 以上になったら（分割に合わせて 2,666.7円）」と出る', async ({ page }) => {
  await insertHoldingsData({
    trades: [TOYOTA_100],
    splits: [{ code: '7203', splitDate: '2026-11-10', ratio: 3 }],
    alertConditions: [
      { kind: 'price', scope: 'stock', stockCode: '7203', direction: 'above', threshold: '8000', createdAt: '2026-11-02T00:00:00+09:00' },
    ],
  })

  await page.goto(ALERTS_PATH)

  await expect(alertRows(page)).toHaveCount(1)
  await expect(alertRows(page).first()).toContainText('8,000円 以上になったら（分割に合わせて 2,666.7円）')
})

test('基準44: 条件が0件のとき、「条件はまだありません。」と「「条件を足す」から決めてください。」が出る', async ({ page }) => {
  await page.goto(ALERTS_PATH)

  await expect(page.getByText(EMPTY_TITLE, { exact: true })).toBeVisible()
  await expect(page.getByText(EMPTY_HINT, { exact: true })).toBeVisible()
  await expect(title(page)).toBeVisible()
  await expect(addTrigger(page)).toBeVisible()
})

test('基準44: 条件の取得が失敗するとき、「条件を取得できませんでした。時間をおいて開き直してください。」が出る（リストはない）', async ({ page }) => {
  await insertHoldingsData({ alertConditions: [COST_ALL_20] })
  await page.route(`**${ALERT_CONDITIONS_API}`, (route) => (route.request().method() === 'GET' ? route.abort() : route.continue()))

  await page.goto(ALERTS_PATH)

  await expect(page.getByText(FETCH_ERROR, { exact: true })).toBeVisible()
  await expect(alertList(page)).toHaveCount(0)
  await expect(page.getByText(EMPTY_TITLE, { exact: true })).toHaveCount(0)
})

test('基準45: 「削除」で確認が出る（3つの文と「キャンセル」「削除する」）。「キャンセル」で行は残り、もう一度「削除」→「削除する」で行が消えて0件の文が出る。/notifications には通知が1件残っている', async ({ page }) => {
  // Given: 条件: 全銘柄・取得価格から 20% 以上 下がったら、その条件の通知（直接）が1件。
  // この通知は条件につながっていない（conditionId 0）。条件を削除しても通知が残ることは統合テストで確かめる。
  const note: NotificationSeed = {
    stockCode: '7203',
    tradingDate: '2026-11-14',
    kind: 'cost',
    scope: 'all',
    direction: 'down',
    threshold: '20',
    closePrice: '1990',
    details: { rateTenths: -204, basePriceHundredths: 250000 },
    seen: false,
  }
  await insertHoldingsData({ trades: [TOYOTA_100], alertConditions: [COST_ALL_20], notifications: [note] })
  await page.goto(ALERTS_PATH)
  await expect(alertRows(page)).toHaveCount(1)

  await alertRows(page).first().getByRole('button', { name: '削除', exact: true }).click()

  const dialog = deleteDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('全銘柄・取得価格から 20% 以上 下がったら', { exact: true })).toBeVisible()
  await expect(dialog.getByText(DELETE_NOTE, { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'キャンセル', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '削除する', exact: true })).toBeVisible()

  await dialog.getByRole('button', { name: 'キャンセル', exact: true }).click()

  await expect(dialog).toHaveCount(0)
  await expect(alertRows(page)).toHaveCount(1)

  await alertRows(page).first().getByRole('button', { name: '削除', exact: true }).click()
  const deleted = page.waitForResponse((response) => response.request().method() === 'DELETE' && response.url().includes(`${ALERT_CONDITIONS_API}/`))
  await deleteDialog(page).getByRole('button', { name: '削除する', exact: true }).click()

  expect((await deleted).status()).toBe(204)
  await expect(deleteDialog(page)).toHaveCount(0)
  await expect(page.getByText(EMPTY_TITLE, { exact: true })).toBeVisible()
  await expect(alertRows(page)).toHaveCount(0)

  // 通知のリストには、通知が1件残っている（条件を削除しても通知は消さない）。
  await page.getByRole('link', { name: BACK_LINK, exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`${NOTIFICATIONS_PATH}$`))
  await expect(page.getByRole('list', { name: '通知', exact: true }).getByRole('listitem')).toHaveCount(1)
})

test('基準46: 削除の要求が失敗するとき（通信を失敗させる）、「削除」→「削除する」で、ダイアログは開いたまま「削除できませんでした」が出て、行は残る', async ({ page }) => {
  await insertHoldingsData({ alertConditions: [COST_ALL_20] })
  await page.route(`**${ALERT_CONDITIONS_API}/*`, (route) => (route.request().method() === 'DELETE' ? route.abort() : route.continue()))
  await page.goto(ALERTS_PATH)
  await expect(alertRows(page)).toHaveCount(1)

  await alertRows(page).first().getByRole('button', { name: '削除', exact: true }).click()
  await deleteDialog(page).getByRole('button', { name: '削除する', exact: true }).click()

  await expect(deleteDialog(page).getByText(DELETE_ERROR, { exact: true })).toBeVisible()
  await expect(deleteDialog(page)).toBeVisible()
  await expect(alertRows(page)).toHaveCount(1)
})

// =====================================================================================================================
// 通知のリストの「条件を決める」のリンク（基準35・基準41 の PR③ の部分）
// =====================================================================================================================

test('基準35: /notifications に「条件を決める」のリンクがあり、押すと /alerts に移る', async ({ page }) => {
  await page.goto(NOTIFICATIONS_PATH)

  const link = page.getByRole('link', { name: TITLE, exact: true })
  await expect(link).toBeVisible()
  await expect(link).toHaveAttribute('href', ALERTS_PATH)
  await link.click()

  await expect(page).toHaveURL(new RegExp(`${ALERTS_PATH}$`))
  await expect(title(page)).toBeVisible()
  await expect(page.getByRole('link', { name: BACK_LINK, exact: true })).toBeVisible()
})

test('基準41: 通知の取得が失敗する画面にも、「条件を決める」のリンクがある（失敗の文と一緒に）', async ({ page }) => {
  await page.route(`**${NOTIFICATIONS_API}`, (route) => route.abort())

  await page.goto(NOTIFICATIONS_PATH)

  await expect(page.getByText(NOTIFICATIONS_FETCH_ERROR, { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: TITLE, exact: true })).toHaveAttribute('href', ALERTS_PATH)
})

// =====================================================================================================================
// 条件を足すダイアログ（要件45〜要件51）
// =====================================================================================================================

test('基準48: 「条件を足す」を押すと、見出し・種類「取得価格から」・対象「全銘柄」・銘柄は「6758 ソニーグループ」で選べない・選択肢は6758・7203・AAPL の順・向き「下がった」・値は空で単位「%」・注記・見本が出る', async ({ page }) => {
  await insertHoldingsData(HOLD_THREE)

  const dialog = await openAddDialog(page)

  await expect(dialog.getByRole('heading', { name: ADD_BUTTON, exact: true })).toBeVisible()
  await expect(kindSelect(dialog).locator('option:checked')).toHaveText('取得価格から')
  await expect(radio(dialog, '全銘柄')).toBeChecked()
  await expect(radio(dialog, '銘柄を選ぶ')).not.toBeChecked()
  await expect(stockSelect(dialog).locator('option:checked')).toHaveText('6758 ソニーグループ')
  await expect(stockSelect(dialog)).toBeDisabled()
  await expect(stockSelect(dialog).locator('option')).toHaveText(['6758 ソニーグループ', '7203 トヨタ自動車', 'AAPL Apple'])
  await expect(radio(dialog, '下がった')).toBeChecked()
  await expect(valueInput(dialog)).toHaveValue('')
  await expect(dialog.getByText('%', { exact: true })).toBeVisible()
  await expect(dialog.getByText(ALL_NOTE, { exact: true })).toBeVisible()
  await expect(dialog.getByText('全銘柄で終値が、取得価格から □% 以上 下がったら通知します', { exact: true })).toBeVisible()
})

test('基準49: 種類で「決めた価格（1つの銘柄だけ）」を選ぶと「全銘柄」は選べず「銘柄を選ぶ」が選ばれ、向きは「以上」・単位は「円」・注記が出る。AAPL と 200 で単位は「ドル」と見本。「最高値から」で向きの欄がなく、注記が出て、「全銘柄」を選べる', async ({ page }) => {
  await insertHoldingsData(HOLD_THREE)
  const dialog = await openAddDialog(page)

  await kindSelect(dialog).selectOption({ label: KIND_PRICE })

  await expect(radio(dialog, '全銘柄')).toBeDisabled()
  await expect(radio(dialog, '銘柄を選ぶ')).toBeChecked()
  await expect(radio(dialog, '以上')).toBeChecked()
  await expect(dialog.getByText('円', { exact: true })).toBeVisible()
  await expect(dialog.getByText(AMOUNT_NOTE, { exact: true })).toBeVisible()

  await stockSelect(dialog).selectOption({ label: 'AAPL Apple' })
  await valueInput(dialog).fill('200')

  await expect(dialog.getByText('ドル', { exact: true })).toBeVisible()
  await expect(dialog.getByText('AAPL Apple の終値が 200ドル 以上になったら通知します', { exact: true })).toBeVisible()

  await kindSelect(dialog).selectOption({ label: '最高値から' })

  await expect(dialog.getByRole('group', { name: '向き', exact: true })).toHaveCount(0)
  await expect(dialog.getByText(PEAK_NOTE, { exact: true })).toBeVisible()
  await expect(radio(dialog, '全銘柄')).toBeEnabled()
})

test('基準25: 条件（全銘柄・取得価格から 20% 以上 下がったら）がある状態で、同じ条件（全銘柄・下がった・20）を足そうとすると、「同じ条件がすでにあります」が出て、ダイアログは開いたままで、条件は1件のまま', async ({ page }) => {
  await insertHoldingsData({ alertConditions: [COST_ALL_20] })
  const dialog = await openAddDialog(page)
  await valueInput(dialog).fill('20')
  const posted = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(ALERT_CONDITIONS_API))

  await submitButton(dialog).click()

  expect((await posted).status()).toBe(409)
  await expect(dialog.getByText(DUPLICATE_ERROR, { exact: true })).toBeVisible()
  await expect(dialog).toBeVisible()
  await expect(alertRows(page)).toHaveCount(1)
})

test('基準51: 値が空で「足す」を押すと「値を入れてください」が出て足されない。100 で「0.1 から 99.9 までの数を、小数第1位まで入れてください」。20 にすると、ダイアログが閉じて、一覧に「全銘柄 / 取得価格から 20% 以上 下がったら」が出る', async ({ page }) => {
  const addRequests = countAddRequests(page)
  const dialog = await openAddDialog(page)

  await submitButton(dialog).click()

  await expect(dialog.getByText(EMPTY_VALUE_ERROR, { exact: true })).toBeVisible()
  expect(addRequests()).toBe(0)

  await valueInput(dialog).fill('100')
  await submitButton(dialog).click()

  await expect(dialog.getByText(PERCENT_DOWN_ERROR, { exact: true })).toBeVisible()
  expect(addRequests()).toBe(0)

  await valueInput(dialog).fill('20')
  const posted = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(ALERT_CONDITIONS_API))
  await submitButton(dialog).click()

  expect((await posted).status()).toBe(201)
  await expect(addDialog(page)).toHaveCount(0)
  await expect(alertRows(page)).toHaveCount(1)
  await expectRowParts(alertRows(page).first(), '全銘柄', '取得価格から 20% 以上 下がったら', '削除')
  await expect(page.getByText(EMPTY_TITLE, { exact: true })).toHaveCount(0)
})

test('基準52: 足す要求が失敗するとき（通信を失敗させる）、値 20 で「足す」を押すと、ダイアログは開いたまま「足せませんでした」が出る。「キャンセル」でダイアログが閉じ、条件は0件のまま', async ({ page }) => {
  await page.route(`**${ALERT_CONDITIONS_API}`, (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  const dialog = await openAddDialog(page)
  await valueInput(dialog).fill('20')

  await submitButton(dialog).click()

  await expect(dialog.getByText(SUBMIT_ERROR, { exact: true })).toBeVisible()
  await expect(dialog).toBeVisible()

  await dialog.getByRole('button', { name: 'キャンセル', exact: true }).click()

  await expect(addDialog(page)).toHaveCount(0)
  await expect(page.getByText(EMPTY_TITLE, { exact: true })).toBeVisible()
  await expect(alertRows(page)).toHaveCount(0)
})

test('基準53: 売買履歴が0件のとき、「銘柄を選ぶ」は選べない。種類で「含み損益の金額（1つの銘柄だけ）」を選ぶと「足す」は押せず、「保有している銘柄がありません」が出る', async ({ page }) => {
  const dialog = await openAddDialog(page)

  await expect(radio(dialog, '銘柄を選ぶ')).toBeDisabled()

  await kindSelect(dialog).selectOption({ label: KIND_PNL })

  await expect(submitButton(dialog)).toBeDisabled()
  await expect(dialog.getByText(NO_HELD_NOTE, { exact: true })).toBeVisible()
})
