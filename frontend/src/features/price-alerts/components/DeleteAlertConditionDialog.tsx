import { conditionLabel } from '../../../entities/price-alert/conditionText'
import type { AlertCondition } from '../../../entities/price-alert/model'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { useDeleteAlertCondition } from '../hooks/useDeleteAlertCondition'

const CONFIRM_MESSAGE = 'この条件を削除しますか？'
const CONFIRM_LABEL = '削除する'
const NOTIFICATIONS_REMAIN_NOTE = 'この条件で出た通知は、通知のリストに残ります。'
const ERROR_MESSAGE = '削除できませんでした'

type DeleteAlertConditionDialogProps = {
  /** 削除する条件。 */
  condition: AlertCondition
  /**
   * ダイアログを閉じるときに呼ばれる。削除に成功して閉じるなら deleted が true、「キャンセル」と Esc なら false。
   * 表示をやめるのは呼び出し側。閉じた後のフォーカスの移し先も、deleted を見て呼び出し側が決める
   * （削除したなら行がなくなるので画面の見出しへ、しなかったなら開いた行の「削除」へ）。
   */
  onClose: (deleted: boolean) => void
}

/**
 * 条件の削除の確認のダイアログ（要件44）。確認の文の下に「<対象>・<条件の文>」（分割の注記は付けない）と、通知が残る注記を出す。
 * 「削除する」を押すと条件を削除し、一覧からその行を除いて閉じる。失敗したら開いたまま「削除できませんでした」を出し、押し直せる。
 */
export function DeleteAlertConditionDialog({ condition, onClose }: DeleteAlertConditionDialogProps) {
  const deletion = useDeleteAlertCondition()

  return (
    <ConfirmDialog
      message={CONFIRM_MESSAGE}
      details={[conditionLabel(condition, condition.currency), NOTIFICATIONS_REMAIN_NOTE]}
      confirmLabel={CONFIRM_LABEL}
      pending={deletion.isPending}
      error={deletion.isError ? ERROR_MESSAGE : undefined}
      onConfirm={() => deletion.mutate(condition.id, { onSuccess: () => onClose(true) })}
      onCancel={() => onClose(false)}
    />
  )
}
