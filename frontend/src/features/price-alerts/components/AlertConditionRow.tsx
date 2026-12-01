import { useId, type MouseEvent } from 'react'
import { conditionText } from '../../../entities/price-alert/conditionText'
import type { AlertCondition } from '../../../entities/price-alert/model'
import { formatUnitPrice } from '../../../shared/lib/format'
import { Button } from '../../../shared/ui/Button'
import './AlertConditionRow.css'

const ALL_TARGET_LABEL = '全銘柄'
const DELETE_LABEL = '削除'
const NOT_HELD_NOTE = '保有していないので判定しません'

type AlertConditionRowProps = {
  condition: AlertCondition
  /** 「削除」が押されたときに呼ばれる。押されたボタンも渡す（閉じた後にフォーカスを戻す先）。 */
  onDelete: (condition: AlertCondition, opener: HTMLElement) => void
}

/** 条件の文。決めた価格が分割で割られているときは、後ろに「（分割に合わせて <割った値>）」を付ける（要件42）。 */
function textOf(condition: AlertCondition): string {
  const text = conditionText(condition, condition.currency)
  if (condition.adjustedThreshold === null || condition.currency === null) return text
  return `${text}（分割に合わせて ${formatUnitPrice(condition.currency, condition.adjustedThreshold)}）`
}

/**
 * 条件1行（要件39・要件42）。1行目に対象（「全銘柄」か「<銘柄コード> <銘柄名>」）、2行目に条件の文、保有していない1銘柄の条件には注記、右に「削除」。
 * 「削除」は名前が「削除」のままで、その行の対象・条件の文・注記を説明（aria-describedby）にする（どの行の「削除」かが読まれるように）。
 */
export function AlertConditionRow({ condition, onDelete }: AlertConditionRowProps) {
  const targetId = useId()
  const textId = useId()
  const noteId = useId()
  const target =
    condition.scope === 'all' || condition.stockCode === null ? ALL_TARGET_LABEL : `${condition.stockCode} ${condition.stockName ?? ''}`
  const describedBy = [targetId, textId, ...(condition.held ? [] : [noteId])].join(' ')

  return (
    <li className="alert-condition-row">
      <div className="alert-condition-row__body">
        <p id={targetId} className="alert-condition-row__target">
          {target}
        </p>
        <p id={textId} className="alert-condition-row__text">
          {textOf(condition)}
        </p>
        {!condition.held && (
          <p id={noteId} className="alert-condition-row__note">
            {NOT_HELD_NOTE}
          </p>
        )}
      </div>
      <Button
        type="button"
        variant="secondary"
        className="alert-condition-row__delete"
        aria-describedby={describedBy}
        onClick={(event: MouseEvent<HTMLButtonElement>) => onDelete(condition, event.currentTarget)}
      >
        {DELETE_LABEL}
      </Button>
    </li>
  )
}
