import { useQuery } from '@tanstack/react-query'
import { fetchAlertConditions } from '../api/fetchAlertConditions'

/** 条件の一覧の query key。足した後と削除の後に、この key で取り直す・書き換える。 */
export const ALERT_CONDITIONS_QUERY_KEY = ['alert-conditions'] as const

/**
 * 条件の一覧と、条件を足すダイアログの銘柄の選択肢を取得する（サーバー状態。要件39〜要件45）。取得の設定は useStockHistory と同じ。
 * - 失敗しても自動で再試行しない（既定の再試行は約7秒かかり、失敗の文が出るまで待たされる。開き直す。要件43）。
 * - フォーカスの復帰や再接続で取り直さない。
 * - gcTime: 0 で、画面を離れたらキャッシュを捨てる（開くたびに「読み込み中」から始まり、古い一覧が出ない）。
 * - networkMode: 'always' で、ブラウザーがオフラインと判定していても取得を試みる。
 */
export function useAlertConditions() {
  return useQuery({
    queryKey: ALERT_CONDITIONS_QUERY_KEY,
    queryFn: () => fetchAlertConditions(),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    networkMode: 'always',
  })
}
