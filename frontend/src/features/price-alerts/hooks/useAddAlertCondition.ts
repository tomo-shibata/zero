import { useMutation, useQueryClient } from '@tanstack/react-query'
import { addAlertCondition, type AddAlertConditionInput } from '../api/addAlertCondition'
import { ALERT_CONDITIONS_QUERY_KEY } from './useAlertConditions'

/**
 * 条件を足す（サーバー状態の書き込み。TanStack Query の useMutation で管理する）。mutate の引数は足す条件。
 * - 失敗しても自動で再試行しない（押し直すのは利用者。要件51）。
 * - networkMode: 'always' で、ブラウザーがオフラインと判定していても要求を試みる。
 * - 足せたら、一覧を取り直す（要件51）。取り直しの完了は待たない（ダイアログはすぐ閉じ、取り直しの間も今の一覧を出したままにする）。
 *   サーバーが断った結果（同じ条件・100件・値の誤り・保有していない）は、成功として返る（data が rejected）。
 *   「保有していない」のときも一覧を取り直す（別のタブで売り切ったなどで、ダイアログの銘柄の選択肢が古いため）。それ以外の断りでは取り直さない。
 */
export function useAddAlertCondition() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: AddAlertConditionInput) => addAlertCondition(input),
    retry: false,
    networkMode: 'always',
    onSuccess: (result) => {
      if (result.kind === 'added' || result.reason === 'notHeld') void queryClient.invalidateQueries({ queryKey: ALERT_CONDITIONS_QUERY_KEY })
    },
  })
}
