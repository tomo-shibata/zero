import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AlertConditionList } from '../../../entities/price-alert/model'
import { deleteAlertCondition } from '../api/deleteAlertCondition'
import { ALERT_CONDITIONS_QUERY_KEY } from './useAlertConditions'

/**
 * 条件を削除する（サーバー状態の書き込み。TanStack Query の useMutation で管理する）。mutate の引数は条件の id。
 * - 失敗しても自動で再試行しない（押し直すのは利用者。要件44）。
 * - networkMode: 'always' で、ブラウザーがオフラインと判定していても要求を試みる。
 * - 成功したら、一覧を取り直さずに、キャッシュからその行を除く（要件44「その行を一覧から消す」）。
 *   ただし、足した後の取り直しの最中なら、取り直し直す（削除より前にサーバーが読んだ古い応答で、除いた行が戻らないように。
 *   進んでいる取り直しは取り消され、除いた後のキャッシュは残る）。取り直しの最中でなければ取り直さない。
 */
export function useDeleteAlertCondition() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteAlertCondition(id),
    retry: false,
    networkMode: 'always',
    onSuccess: (_result, id) => {
      const refetching = queryClient.isFetching({ queryKey: ALERT_CONDITIONS_QUERY_KEY }) > 0
      queryClient.setQueryData<AlertConditionList>(ALERT_CONDITIONS_QUERY_KEY, (list) =>
        list === undefined ? list : { ...list, items: list.items.filter((condition) => condition.id !== id) },
      )
      if (refetching) void queryClient.invalidateQueries({ queryKey: ALERT_CONDITIONS_QUERY_KEY })
    },
  })
}
