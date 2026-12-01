import type { HeldStockOption } from '../../../entities/price-alert/model'
import { stockOf, unitLabel, type AlertConditionFormState } from './alertConditionForm'

// 通知する文の見本（価格の変動の通知の要件48）。入力に合わせてすぐ変わる。

/** 値が空のときの見本の文字。 */
const EMPTY_VALUE_MARK = '□'

const ALL_TARGET = '全銘柄で終値が、'
const SUFFIX = '通知します'

/** % の種類の、向きごとの文（要件48）。 */
const PERCENT_DIRECTION_TEXTS = {
  up: '上がったら',
  down: '下がったら',
  either: '動いたら（上がっても下がっても）',
} as const

/**
 * 通知する文の見本を作る（要件48）。値は入力したとおり（カンマも）に出し、空なら「□」。
 * 対象の部分は、全銘柄なら「全銘柄で終値が、」、銘柄なら「<銘柄コード> <銘柄名> の終値が、」。銘柄が決まっていないときは銘柄の部分を「□」にする。
 */
export function previewText(s: AlertConditionFormState, heldStocks: HeldStockOption[]): string {
  const value = s.value === '' ? EMPTY_VALUE_MARK : s.value
  const stock = stockOf(s, heldStocks)
  const stockLabel = stock ? `${stock.code} ${stock.name}` : EMPTY_VALUE_MARK
  const amount = `${value}${unitLabel(s, heldStocks)}`
  switch (s.kind) {
    case 'cost':
      return `${percentTarget(s, stockLabel)}取得価格から ${amount} 以上 ${percentDirectionText(s)}${SUFFIX}`
    case 'peak':
      return `${percentTarget(s, stockLabel)}最高値から ${amount} 以上 ${PERCENT_DIRECTION_TEXTS.down}${SUFFIX}`
    case 'prev':
      return `${percentTarget(s, stockLabel)}前の取引日の終値から ${amount} 以上 ${percentDirectionText(s)}${SUFFIX}`
    case 'pnl':
      return `${stockLabel} の${s.direction === 'gain' ? '含み益' : '含み損'}が ${amount} 以上になったら${SUFFIX}`
    case 'price':
      return `${stockLabel} の終値が ${amount} ${s.direction === 'below' ? '以下' : '以上'}になったら${SUFFIX}`
  }
}

/** % の種類の対象の部分。 */
function percentTarget(s: AlertConditionFormState, stockLabel: string): string {
  return s.scope === 'all' ? ALL_TARGET : `${stockLabel} の終値が、`
}

/** % の種類の向きの文。% の種類で使えない向きのときは「下がったら」にする（種類を変えたら向きは戻すので、起きない）。 */
function percentDirectionText(s: AlertConditionFormState): string {
  return s.direction === 'up' || s.direction === 'either' ? PERCENT_DIRECTION_TEXTS[s.direction] : PERCENT_DIRECTION_TEXTS.down
}
