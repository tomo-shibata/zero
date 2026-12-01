import type { AlertCondition, AlertConditionList, HeldStockOption } from '../../../src/entities/price-alert/model'

// 条件を決める画面・取得・ダイアログのテストが使う条件の例。API の形はプラン docs/plans/price-alerts/plan.md 4.5（GET /api/alert-conditions）と 4.8 の PR③。
// threshold の形: % は小数1桁、円の金額は整数、ドルの金額は小数2桁、円の価格は小数1桁、ドルの価格は小数2桁。

/** ダイアログの銘柄の選択肢にする、Aの保有（要件定義の基準48〜基準53 の「Aは 6758・7203・AAPL を保有」。銘柄コードの昇順）。 */
export const HELD_STOCKS: HeldStockOption[] = [
  { code: '6758', name: 'ソニーグループ', currency: 'JPY' },
  { code: '7203', name: 'トヨタ自動車', currency: 'JPY' },
  { code: 'AAPL', name: 'Apple', currency: 'USD' },
]

/** 全銘柄・取得価格から 20% 以上 下がったら。overrides で変える。 */
export function condition(overrides: Partial<AlertCondition>): AlertCondition {
  return {
    id: '1',
    kind: 'cost',
    scope: 'all',
    stockCode: null,
    stockName: null,
    currency: null,
    direction: 'down',
    threshold: '20.0',
    adjustedThreshold: null,
    held: true,
    ...overrides,
  }
}

/** 全銘柄・取得価格から 20% 以上 下がったら（基準45 の条件）。 */
export const COST_ALL = condition({ id: '1' })

/** 7203・3,500円 以上になったら（保有している）。 */
export const TOYOTA_PRICE_3500 = condition({
  id: '1',
  kind: 'price',
  scope: 'stock',
  stockCode: '7203',
  stockName: 'トヨタ自動車',
  currency: 'JPY',
  direction: 'above',
  threshold: '3500.0',
})

/** 7203・3,000円 以上になったら（保有している）。 */
export const TOYOTA_PRICE_3000 = condition({
  id: '2',
  kind: 'price',
  scope: 'stock',
  stockCode: '7203',
  stockName: 'トヨタ自動車',
  currency: 'JPY',
  direction: 'above',
  threshold: '3000.0',
})

/** 9984・8,000円 以上になったら（保有していない。基準42）。 */
export const SOFTBANK_PRICE = condition({
  id: '5',
  kind: 'price',
  scope: 'stock',
  stockCode: '9984',
  stockName: 'ソフトバンクグループ',
  currency: 'JPY',
  direction: 'above',
  threshold: '8000.0',
  held: false,
})

/** 7203・8,000円 以上になったら（分割 1→3 の後。割った値は 2,666.7円。基準43）。 */
export const TOYOTA_PRICE_SPLIT = condition({
  id: '6',
  kind: 'price',
  scope: 'stock',
  stockCode: '7203',
  stockName: 'トヨタ自動車',
  currency: 'JPY',
  direction: 'above',
  threshold: '8000.0',
  adjustedThreshold: '2666.7',
})

/** AAPL・含み益が 300.00ドル 以上になったら。 */
export const APPLE_PNL = condition({
  id: '7',
  kind: 'pnl',
  scope: 'stock',
  stockCode: 'AAPL',
  stockName: 'Apple',
  currency: 'USD',
  direction: 'gain',
  threshold: '300.00',
})

/** 条件の一覧（API の応答の形）。heldStocks の既定は HELD_STOCKS。 */
export function conditionList(items: AlertCondition[], heldStocks: HeldStockOption[] = HELD_STOCKS): AlertConditionList {
  return { items, heldStocks }
}
