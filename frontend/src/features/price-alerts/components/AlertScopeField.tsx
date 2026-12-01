import { useId } from 'react'
import type { AlertKind, AlertScope, HeldStockOption } from '../../../entities/price-alert/model'
import { canSelectAll, canSelectStock, isAmountKind } from '../lib/alertConditionForm'

const SCOPE_LABEL = '対象'
const ALL_SCOPE_LABEL = '全銘柄'
const STOCK_SCOPE_LABEL = '銘柄を選ぶ'
const STOCK_SELECT_LABEL = '銘柄'

const ALL_SCOPE_NOTE = '全銘柄にすると、あとで買った銘柄にも効きます'
const AMOUNT_NOTE = '金額と価格は銘柄ごとに桁と通貨が違うので、1つの銘柄だけに決めます'
const NO_HELD_NOTE = '保有している銘柄がありません'

type AlertScopeFieldProps = {
  kind: AlertKind
  scope: AlertScope
  /** 選んでいる銘柄（保有している銘柄がなければ null）。 */
  stockCode: string | null
  /** 銘柄の選択肢（この利用者が保有している銘柄）。 */
  heldStocks: HeldStockOption[]
  onScopeChange: (scope: AlertScope) => void
  onStockCodeChange: (stockCode: string) => void
}

/**
 * 条件を足すダイアログの「対象」の欄（要件46・要件47・要件49）。「全銘柄」「銘柄を選ぶ」のラジオと銘柄の選択、対象を変えたときの注記。
 * 注記は状態の変化として読み上げられるよう role="status" の箱に出す。
 */
export function AlertScopeField({ kind, scope, stockCode, heldStocks, onScopeChange, onStockCodeChange }: AlertScopeFieldProps) {
  const scopeName = useId()
  const amountKind = isAmountKind(kind)

  return (
    <fieldset className="add-alert-dialog__field">
      <legend>{SCOPE_LABEL}</legend>
      <div className="add-alert-dialog__choices">
        <label className="add-alert-dialog__choice">
          <input
            type="radio"
            name={scopeName}
            checked={scope === 'all'}
            disabled={!canSelectAll(kind)}
            onChange={() => onScopeChange('all')}
          />
          {ALL_SCOPE_LABEL}
        </label>
        <label className="add-alert-dialog__choice">
          <input
            type="radio"
            name={scopeName}
            checked={scope === 'stock'}
            disabled={!canSelectStock(heldStocks)}
            onChange={() => onScopeChange('stock')}
          />
          {STOCK_SCOPE_LABEL}
        </label>
        <select
          aria-label={STOCK_SELECT_LABEL}
          value={stockCode ?? ''}
          disabled={scope === 'all' || !canSelectStock(heldStocks)}
          onChange={(event) => onStockCodeChange(event.target.value)}
        >
          {heldStocks.map((held) => (
            <option key={held.code} value={held.code}>
              {`${held.code} ${held.name}`}
            </option>
          ))}
        </select>
      </div>
      <div role="status" className="add-alert-dialog__notes">
        <p className="add-alert-dialog__note">{amountKind ? AMOUNT_NOTE : ALL_SCOPE_NOTE}</p>
        {amountKind && !canSelectStock(heldStocks) && <p className="add-alert-dialog__note">{NO_HELD_NOTE}</p>}
      </div>
    </fieldset>
  )
}
