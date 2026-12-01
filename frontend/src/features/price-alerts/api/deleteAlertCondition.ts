import { ALERT_CONDITIONS_API_PATH } from './fetchAlertConditions'

/** 削除が成功したときの HTTP のステータス（本文なし。すでに削除されていた条件も同じ）。 */
const NO_CONTENT = 204

/**
 * 条件を削除する（DELETE /api/alert-conditions/<id>。要件44）。204 以外の応答と通信の失敗のときは reject する
 * （画面は「削除できませんでした」を出す）。
 */
export async function deleteAlertCondition(id: string): Promise<void> {
  const response = await fetch(`${ALERT_CONDITIONS_API_PATH}/${encodeURIComponent(id)}`, { method: 'DELETE' })
  if (response.status !== NO_CONTENT) {
    throw new Error(`条件を削除する API がエラーを返しました（HTTP ${response.status}）`)
  }
}
