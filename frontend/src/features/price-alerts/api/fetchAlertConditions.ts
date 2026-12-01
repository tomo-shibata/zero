import { z } from 'zod'
import {
  ALERT_DIRECTIONS,
  ALERT_DIRECTIONS_BY_KIND,
  ALERT_KINDS,
  ALERT_SCOPES,
  PERCENT_THRESHOLD_PATTERN,
  type AlertConditionList,
} from '../../../entities/price-alert/model'
import { CURRENCIES, UNIT_PRICE_PATTERNS, VALUATION_PATTERNS } from '../../../shared/lib/currency'

/** 条件の API のパス。開発・E2E では Vite の proxy が API サーバーへ転送する。 */
export const ALERT_CONDITIONS_API_PATH = '/api/alert-conditions'

/** id。正の整数の文字列（数にすると 2^53 を超えうるので文字列のまま持つ）。 */
const idSchema = z.string().regex(/^[1-9][0-9]*$/)

const conditionSchema = z.object({
  id: idSchema,
  kind: z.enum(ALERT_KINDS),
  scope: z.enum(ALERT_SCOPES),
  stockCode: z.string().nullable(),
  stockName: z.string().nullable(),
  currency: z.enum(CURRENCIES).nullable(),
  direction: z.enum(ALERT_DIRECTIONS),
  threshold: z.string(),
  adjustedThreshold: z.string().nullable(),
  held: z.boolean(),
})

/**
 * 条件1件の、値の形と、対象ごとに要る値の有無を確かめる。
 * 条件の文を作る関数（entities の conditionText）は、形の合わない値で throw するので、描画に届く前にここで断る（通知の API と同じ考え方）。
 */
const checkedConditionSchema = conditionSchema.superRefine((c, context) => {
  const issue = (path: string[], message: string) => context.addIssue({ code: 'custom', message, path })
  if (!ALERT_DIRECTIONS_BY_KIND[c.kind].includes(c.direction)) issue(['direction'], '条件の向きが種類に合いません')
  if (c.scope === 'all') {
    if (c.stockCode !== null || c.stockName !== null || c.currency !== null) issue(['scope'], '全銘柄の条件に銘柄がついています')
    if (c.kind === 'pnl' || c.kind === 'price') issue(['kind'], '金額と価格の条件は1つの銘柄だけです')
    if (c.adjustedThreshold !== null) issue(['adjustedThreshold'], '全銘柄の条件に分割で割った値はありません')
    if (!PERCENT_THRESHOLD_PATTERN.test(c.threshold)) issue(['threshold'], '条件の値の形が正しくありません')
    return
  }
  if (c.stockCode === null || c.stockName === null || c.currency === null) {
    issue(['scope'], '1銘柄の条件に銘柄がありません')
    return
  }
  const thresholdPattern =
    c.kind === 'pnl' ? VALUATION_PATTERNS[c.currency] : c.kind === 'price' ? UNIT_PRICE_PATTERNS[c.currency] : PERCENT_THRESHOLD_PATTERN
  if (!thresholdPattern.test(c.threshold)) issue(['threshold'], '条件の値の形が正しくありません')
  if (c.adjustedThreshold !== null && (c.kind !== 'price' || !UNIT_PRICE_PATTERNS[c.currency].test(c.adjustedThreshold))) {
    issue(['adjustedThreshold'], '分割で割った値の形が正しくありません')
  }
})

const heldStockSchema = z.object({
  code: z.string(),
  name: z.string(),
  currency: z.enum(CURRENCIES),
})

const alertConditionListSchema = z.object({
  items: z.array(checkedConditionSchema),
  heldStocks: z.array(heldStockSchema),
})

/**
 * 条件の一覧と、条件を足すダイアログの銘柄の選択肢を取得する（GET /api/alert-conditions）。
 * 通信の失敗、2xx でない応答、形の正しくない応答のときは reject する（画面は取得失敗として扱う。要件43）。
 */
export async function fetchAlertConditions(): Promise<AlertConditionList> {
  const response = await fetch(ALERT_CONDITIONS_API_PATH)
  if (!response.ok) {
    throw new Error(`条件の API がエラーを返しました（HTTP ${response.status}）`)
  }
  const body: unknown = await response.json()
  return alertConditionListSchema.parse(body)
}
