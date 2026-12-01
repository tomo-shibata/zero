import { useState } from 'react'
import type { AlertDirection, AlertKind, AlertScope, HeldStockOption } from '../../../entities/price-alert/model'
import { changeKind, initialFormState, syncStockCode, type AlertConditionFormState } from '../lib/alertConditionForm'

/**
 * 条件を足すダイアログの入力の状態（クライアント状態）。決まり（種類を変えたら向きを戻し値は残す、金額と価格の種類は「銘柄を選ぶ」にする、など）は
 * lib/alertConditionForm の純粋な関数が持ち、ここは state と、欄ごとの変え方を束ねるだけ。
 * 銘柄の選択肢（heldStocks）が変わったときだけ、選んでいる銘柄を選択肢に合わせる（開いている間に、選んでいた銘柄が選択肢から消えたとき）。
 */
export function useAlertConditionForm(heldStocks: HeldStockOption[]) {
  const [state, setState] = useState<AlertConditionFormState>(() => initialFormState(heldStocks))
  // 描画の中で前の値と比べて合わせる（effect だと、ずれた状態が1回描画される）。
  const [previousHeldStocks, setPreviousHeldStocks] = useState(heldStocks)
  if (previousHeldStocks !== heldStocks) {
    setPreviousHeldStocks(heldStocks)
    setState((s) => syncStockCode(s, heldStocks))
  }
  return {
    state,
    setKind: (kind: AlertKind) => setState((s) => changeKind(s, kind)),
    setScope: (scope: AlertScope) => setState((s) => ({ ...s, scope })),
    setStockCode: (stockCode: string) => setState((s) => ({ ...s, stockCode })),
    setDirection: (direction: AlertDirection) => setState((s) => ({ ...s, direction })),
    setValue: (value: string) => setState((s) => ({ ...s, value })),
  }
}
