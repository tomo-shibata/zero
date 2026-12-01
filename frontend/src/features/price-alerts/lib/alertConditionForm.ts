import type { AlertDirection, AlertKind, AlertScope, HeldStockOption } from '../../../entities/price-alert/model'

// 条件を足すダイアログの入力の状態と、その決まり（価格の変動の通知の要件46・要件47・要件49）。React に依存しない純粋な関数。

/** ダイアログの入力の状態。stockCode は選んでいる銘柄（保有している銘柄がなければ null）。value は入力したままの文字列。 */
export type AlertConditionFormState = {
  kind: AlertKind
  scope: AlertScope
  stockCode: string | null
  direction: AlertDirection
  value: string
}

/** 向きの選択肢の文字（要件2 の表）。 */
const DIRECTION_LABELS: Record<AlertDirection, string> = {
  up: '上がった',
  down: '下がった',
  either: '動いた（上がっても下がっても）',
  loss: '含み損',
  gain: '含み益',
  above: '以上',
  below: '以下',
}

/** 種類ごとの向きの選択肢の並び。要件2 の表の順（最初に選ぶ向きは FIRST_DIRECTION_BY_KIND が別に決める）。 */
const DIRECTIONS_BY_KIND: Record<AlertKind, readonly AlertDirection[]> = {
  cost: ['up', 'down'],
  peak: ['down'],
  prev: ['up', 'down', 'either'],
  pnl: ['loss', 'gain'],
  price: ['above', 'below'],
}

/** 種類を選んだときに最初に選ぶ向き（要件46。取得価格から・最高値から・前の取引日からは下がった、含み損益の金額は含み損、決めた価格は以上）。 */
const FIRST_DIRECTION_BY_KIND: Record<AlertKind, AlertDirection> = {
  cost: 'down',
  peak: 'down',
  prev: 'down',
  pnl: 'loss',
  price: 'above',
}

/** 金額と価格の種類（含み損益の金額・決めた価格）。値の単位が銘柄の通貨になり、1つの銘柄だけに決められる（要件2・要件47）。 */
export function isAmountKind(kind: AlertKind): boolean {
  return kind === 'pnl' || kind === 'price'
}

/** 開いたときの状態（要件46）。種類は取得価格から、対象は全銘柄、銘柄は最初の保有銘柄（なければ null）、向きは下がった、値は空。 */
export function initialFormState(heldStocks: HeldStockOption[]): AlertConditionFormState {
  return { kind: 'cost', scope: 'all', stockCode: heldStocks[0]?.code ?? null, direction: FIRST_DIRECTION_BY_KIND.cost, value: '' }
}

/**
 * 種類を変える（要件46・要件47）。向きはその種類の最初の向きに戻し、値はそのまま残す。
 * 金額と価格の種類は「全銘柄」を選べないので、対象を「銘柄を選ぶ」にする。% の種類に戻しても、対象は「銘柄を選ぶ」のまま（銘柄も残る）。
 * ただし、保有している銘柄が0件で銘柄が決まっていない（stockCode が null）ときは、% の種類に戻した対象を「全銘柄」にする（押せないまま理由が出ないのを防ぐ。要件49）。
 */
export function changeKind(s: AlertConditionFormState, kind: AlertKind): AlertConditionFormState {
  const scope: AlertScope = canSelectAll(kind) ? (s.stockCode === null ? 'all' : s.scope) : 'stock'
  return { ...s, kind, direction: FIRST_DIRECTION_BY_KIND[kind], scope }
}

/**
 * 銘柄の選択肢が変わったときに、選んでいる銘柄を選択肢に合わせる。今の銘柄が選択肢にあれば、同じ state を返す。
 * なければ先頭の銘柄（選択肢が0件なら null）に寄せる。寄せて銘柄が null になり、% の種類で対象が「銘柄を選ぶ」なら、対象は「全銘柄」にする。
 * 別のタブで売り切ったなどで、開いている間に選んでいた銘柄が選択肢から消えたとき、表示と内側の値がずれないようにする。
 */
export function syncStockCode(s: AlertConditionFormState, heldStocks: HeldStockOption[]): AlertConditionFormState {
  if (s.stockCode !== null && heldStocks.some((stock) => stock.code === s.stockCode)) return s
  const stockCode = heldStocks[0]?.code ?? null
  const scope: AlertScope = stockCode === null && canSelectAll(s.kind) ? 'all' : s.scope
  if (stockCode === s.stockCode && scope === s.scope) return s
  return { ...s, stockCode, scope }
}

/** 向きの選択肢（要件2 の表の順）。最高値からは「下がった」の1つだけ（画面は向きの欄を出さない）。 */
export function directionOptions(kind: AlertKind): { value: AlertDirection; label: string }[] {
  return DIRECTIONS_BY_KIND[kind].map((value) => ({ value, label: DIRECTION_LABELS[value] }))
}

/** 「全銘柄」を選べるか。含み損益の金額と決めた価格は選べない（要件47）。 */
export function canSelectAll(kind: AlertKind): boolean {
  return !isAmountKind(kind)
}

/** 「銘柄を選ぶ」を選べるか。保有している銘柄が0件なら選べない（要件49）。 */
export function canSelectStock(heldStocks: HeldStockOption[]): boolean {
  return heldStocks.length > 0
}

/** 値の単位（要件47）。% の種類は「%」、金額と価格の種類は選んだ銘柄の通貨（円かドル。銘柄が決まっていないときは円）。 */
export function unitLabel(s: AlertConditionFormState, heldStocks: HeldStockOption[]): '%' | '円' | 'ドル' {
  if (!isAmountKind(s.kind)) return '%'
  return stockOf(s, heldStocks)?.currency === 'USD' ? 'ドル' : '円'
}

/** 「足す」を押せるか。1つの銘柄に決める条件（金額と価格の種類など）で、保有している銘柄を選べていなければ押せない（要件49）。 */
export function canSubmit(s: AlertConditionFormState, heldStocks: HeldStockOption[]): boolean {
  return s.scope === 'all' || stockOf(s, heldStocks) !== undefined
}

/** 選んでいる銘柄（保有している銘柄の中から。見つからなければ undefined）。 */
export function stockOf(s: AlertConditionFormState, heldStocks: HeldStockOption[]): HeldStockOption | undefined {
  return heldStocks.find((stock) => stock.code === s.stockCode)
}
