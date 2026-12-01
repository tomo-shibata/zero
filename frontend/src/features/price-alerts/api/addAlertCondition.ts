import type { AlertDirection, AlertKind, AlertScope } from '../../../entities/price-alert/model'
import { ALERT_CONDITIONS_API_PATH } from './fetchAlertConditions'

/** 条件を足す入力（POST /api/alert-conditions の本文）。stockCode は全銘柄なら null。threshold はカンマを除いた数の文字列。 */
export type AddAlertConditionInput = {
  kind: AlertKind
  scope: AlertScope
  stockCode: string | null
  direction: AlertDirection
  threshold: string
}

/** 足せなかった理由。duplicate は同じ条件がある、limit は100件ある、invalid・notHeld は入力がサーバーの確かめに通らなかった（別のタブで売り切ったときなど）。 */
export type AddAlertConditionRejection = 'duplicate' | 'limit' | 'invalid' | 'notHeld'

/** 足した結果。サーバーが断った4つは rejected で返す。そのほかの失敗は reject する。 */
export type AddAlertConditionResult = { kind: 'added' } | { kind: 'rejected'; reason: AddAlertConditionRejection }

const CREATED = 201

/** サーバーが断るときの、HTTP のステータスとエラーの code の組（価格の変動の通知のプラン 4.5）。 */
const REJECTIONS: ReadonlyArray<{ status: number; code: string; reason: AddAlertConditionRejection }> = [
  { status: 409, code: 'duplicate_condition', reason: 'duplicate' },
  { status: 409, code: 'condition_limit_reached', reason: 'limit' },
  { status: 400, code: 'invalid_condition', reason: 'invalid' },
  { status: 400, code: 'stock_not_held', reason: 'notHeld' },
]

/** 応答の本文の error の値（JSON でなければ null）。 */
async function readErrorCode(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json()
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') return body.error
  } catch {
    // JSON でない本文は、断りの理由を読めないものとして扱う。
  }
  return null
}

/**
 * 条件を足す（POST /api/alert-conditions。要件51）。201 なら added、サーバーが断った4つ（同じ条件・100件・値の誤り・保有していない）は rejected を返す。
 * 通信の失敗と、そのほかの応答（500・403 など）のときは reject する（画面は「足せませんでした」を出す）。
 */
export async function addAlertCondition(input: AddAlertConditionInput): Promise<AddAlertConditionResult> {
  const response = await fetch(ALERT_CONDITIONS_API_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (response.status === CREATED) return { kind: 'added' }
  const code = await readErrorCode(response)
  const rejection = REJECTIONS.find((r) => r.status === response.status && r.code === code)
  if (rejection) return { kind: 'rejected', reason: rejection.reason }
  throw new Error(`条件を足す API がエラーを返しました（HTTP ${response.status}）`)
}
