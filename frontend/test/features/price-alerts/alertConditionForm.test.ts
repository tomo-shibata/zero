import { describe, expect, test } from 'vitest'
import {
  canSelectAll,
  canSelectStock,
  canSubmit,
  changeKind,
  directionOptions,
  initialFormState,
  syncStockCode,
  unitLabel,
  type AlertConditionFormState,
} from '../../../src/features/price-alerts/lib/alertConditionForm'
import type { AlertDirection, AlertKind } from '../../../src/entities/price-alert/model'
import { HELD_STOCKS } from './fixtures'

// 仕様: 価格の変動の通知の要件 docs/requirements/price-alerts.md の要件46（開いたときの初期値、種類を変えたときの向きと値）・
//   要件47（金額と価格の種類は「全銘柄」を選べない。値の単位）・要件49（保有している銘柄が0件のとき）と、成功基準の基準49（単体）。
// 境界: プラン docs/plans/price-alerts/plan.md 4.8 の PR③「features/price-alerts/lib/alertConditionForm.ts（純粋関数）」
//   - AlertConditionFormState = { kind; scope; stockCode: string | null; direction; value: string }
//   - initialFormState(heldStocks): stockCode は最初の保有銘柄（なければ null）
//   - changeKind(s, kind): 向きはその種類の最初の向きに戻し、値はそのまま残す。金額と価格の種類は「銘柄を選ぶ」にする
//   - directionOptions(kind): { value; label }[]（最高値からは1つだけ）／ canSelectAll(kind) ／ canSelectStock(heldStocks)
//   - unitLabel(s, heldStocks): '%' | '円' | 'ドル' ／ canSubmit(s, heldStocks): 金額と価格の種類で保有が0件なら false
// テスト計画: プラン 5.1 の基準49 の単体の行（alertConditionForm.test.ts）と、5.2 の alertConditionForm.test.ts の行
//   「種類を変えると向きはその種類の最初、値は残る。金額の種類から % の種類に戻しても対象は「銘柄を選ぶ」のまま」。

const NO_HELD: typeof HELD_STOCKS = []

/** 種類ごとの、最初の向き（要件46）。 */
const FIRST_DIRECTION: Record<AlertKind, AlertDirection> = {
  cost: 'down',
  peak: 'down',
  prev: 'down',
  pnl: 'loss',
  price: 'above',
}

/** 種類ごとに選べる向き（要件2 の表）。 */
const DIRECTIONS: Record<AlertKind, AlertDirection[]> = {
  cost: ['up', 'down'],
  peak: ['down'],
  prev: ['up', 'down', 'either'],
  pnl: ['loss', 'gain'],
  price: ['above', 'below'],
}

const KINDS: AlertKind[] = ['cost', 'peak', 'prev', 'pnl', 'price']

describe('initialFormState（要件46）', () => {
  test('開いたときは、種類は取得価格から、対象は全銘柄、銘柄は最初の保有銘柄、向きは下がった、値は空', () => {
    expect(initialFormState(HELD_STOCKS)).toEqual({
      kind: 'cost',
      scope: 'all',
      stockCode: '6758',
      direction: 'down',
      value: '',
    })
  })

  test('保有している銘柄が0件のときは、銘柄は null', () => {
    expect(initialFormState(NO_HELD)).toEqual({ kind: 'cost', scope: 'all', stockCode: null, direction: 'down', value: '' })
  })
})

describe('changeKind（要件46・要件47）', () => {
  test.each(KINDS)('種類を %s に変えると、向きはその種類の最初の向きに戻る', (kind) => {
    const start: AlertConditionFormState = { ...initialFormState(HELD_STOCKS), kind: 'prev', direction: 'either', scope: 'stock' }

    const changed = changeKind(start, kind)

    expect(changed.kind).toBe(kind)
    expect(changed.direction).toBe(FIRST_DIRECTION[kind])
  })

  test('種類を変えても、値はそのまま残る', () => {
    const start: AlertConditionFormState = { ...initialFormState(HELD_STOCKS), value: '1,000' }

    expect(changeKind(start, 'prev').value).toBe('1,000')
    expect(changeKind(start, 'pnl').value).toBe('1,000')
  })

  test.each<AlertKind>(['pnl', 'price'])('金額と価格の種類（%s）に変えると、対象は「銘柄を選ぶ」（scope が stock）になる', (kind) => {
    const changed = changeKind(initialFormState(HELD_STOCKS), kind)

    expect(changed.scope).toBe('stock')
    expect(changed.stockCode).toBe('6758')
  })

  test.each<AlertKind>(['cost', 'peak', 'prev'])('% の種類（%s）に変えても、全銘柄だった対象は全銘柄のまま', (kind) => {
    expect(changeKind(initialFormState(HELD_STOCKS), kind).scope).toBe('all')
  })

  test('補助 要件46: 金額の種類から % の種類に戻しても、対象は「銘柄を選ぶ」のまま（銘柄も残る）', () => {
    const pnl = changeKind({ ...initialFormState(HELD_STOCKS), stockCode: 'AAPL' }, 'pnl')

    const back = changeKind(pnl, 'cost')

    expect(back.scope).toBe('stock')
    expect(back.stockCode).toBe('AAPL')
    expect(back.direction).toBe('down')
  })

  test.each<AlertKind>(['cost', 'peak', 'prev'])(
    '補助 要件49: 保有が0件で、含み損益の金額から % の種類（%s）に戻すと、対象は全銘柄になる（銘柄がないので「足す」が押せないままにしない）',
    (kind) => {
      const pnl = changeKind(initialFormState(NO_HELD), 'pnl')
      expect(pnl).toMatchObject({ scope: 'stock', stockCode: null })

      const back = changeKind(pnl, kind)

      expect(back.scope).toBe('all')
      expect(back.stockCode).toBeNull()
      expect(canSubmit(back, NO_HELD)).toBe(true)
    },
  )

  test('保有している銘柄が0件でも、金額の種類に変えられ、scope は stock、銘柄は null（要件49）', () => {
    const changed = changeKind(initialFormState(NO_HELD), 'price')

    expect(changed).toMatchObject({ kind: 'price', scope: 'stock', stockCode: null, direction: 'above' })
  })
})

describe('directionOptions（要件2 の表。要件46）', () => {
  test.each(KINDS)('%s の向きの選択肢は、要件2 の表の向きだけで、表の順に並ぶ（選択肢の並びと最初に選ぶ向きは別）', (kind) => {
    const options = directionOptions(kind)

    // 並びは要件2 の表の順（取得価格から up・down、前の取引日から up・down・either、含み損益の金額 loss・gain、決めた価格 above・below）。
    expect(options.map((o) => o.value)).toEqual(DIRECTIONS[kind])
    // 最初に選ぶ向きは、並びの先頭とは限らない（要件46 の名前のとおり）。選択肢の中にある。
    expect(options.map((o) => o.value)).toContain(FIRST_DIRECTION[kind])
    // 選択肢の文字（ラベル）は空でなく、同じ種類の中で重ならない。
    expect(options.every((o) => o.label !== '')).toBe(true)
    expect(new Set(options.map((o) => o.label)).size).toBe(options.length)
  })

  test('向きの並びは要件2 の表の順で、取得価格から up・down、前の取引日から up・down・either、含み損益の金額 loss・gain、決めた価格 above・below', () => {
    expect(directionOptions('cost').map((o) => o.value)).toEqual(['up', 'down'])
    expect(directionOptions('prev').map((o) => o.value)).toEqual(['up', 'down', 'either'])
    expect(directionOptions('pnl').map((o) => o.value)).toEqual(['loss', 'gain'])
    expect(directionOptions('price').map((o) => o.value)).toEqual(['above', 'below'])
  })

  test('最初に選ぶ向きは要件46 の名前のとおり（取得価格から・最高値から・前の取引日からは下がった、含み損益の金額は含み損、決めた価格は以上）', () => {
    const first = (kind: AlertKind): AlertDirection => changeKind(initialFormState(HELD_STOCKS), kind).direction

    expect(first('cost')).toBe('down')
    expect(first('peak')).toBe('down')
    expect(first('prev')).toBe('down')
    expect(first('pnl')).toBe('loss')
    expect(first('price')).toBe('above')
  })

  test('最高値からの選択肢は「下がった」の1つだけ（画面は向きの欄を出さない）', () => {
    expect(directionOptions('peak')).toEqual([{ value: 'down', label: '下がった' }])
  })

  test('取得価格からと前の取引日からの「下がった」「上がった」と、動いた・含み損・含み益・以上・以下の文字（要件2 の表）', () => {
    const labels = (kind: AlertKind): Record<string, string> => Object.fromEntries(directionOptions(kind).map((o) => [o.value, o.label]))

    expect(labels('cost')).toEqual({ up: '上がった', down: '下がった' })
    expect(labels('prev')).toEqual({ up: '上がった', down: '下がった', either: '動いた（上がっても下がっても）' })
    expect(labels('pnl')).toEqual({ loss: '含み損', gain: '含み益' })
    expect(labels('price')).toEqual({ above: '以上', below: '以下' })
  })
})

describe('canSelectAll・canSelectStock（要件47・要件49）', () => {
  test.each<{ kind: AlertKind; expected: boolean }>([
    { kind: 'cost', expected: true },
    { kind: 'peak', expected: true },
    { kind: 'prev', expected: true },
    { kind: 'pnl', expected: false },
    { kind: 'price', expected: false },
  ])('基準49: canSelectAll(%s) は $expected（含み損益の金額と決めた価格は「全銘柄」を選べない）', ({ kind, expected }) => {
    expect(canSelectAll(kind)).toBe(expected)
  })

  test('要件49: 保有している銘柄があれば「銘柄を選ぶ」を選べ、0件なら選べない', () => {
    expect(canSelectStock(HELD_STOCKS)).toBe(true)
    expect(canSelectStock(NO_HELD)).toBe(false)
  })
})

describe('unitLabel（要件47）', () => {
  test.each<AlertKind>(['cost', 'peak', 'prev'])('% の種類（%s）の単位は「%%」', (kind) => {
    expect(unitLabel({ ...initialFormState(HELD_STOCKS), kind, direction: FIRST_DIRECTION[kind] }, HELD_STOCKS)).toBe('%')
  })

  test('基準49: 決めた価格で銘柄が円の銘柄（6758）なら「円」、AAPL に変えると「ドル」', () => {
    const price = changeKind(initialFormState(HELD_STOCKS), 'price')

    expect(price).toMatchObject({ scope: 'stock', direction: 'above' })
    expect(unitLabel(price, HELD_STOCKS)).toBe('円')
    expect(unitLabel({ ...price, stockCode: 'AAPL' }, HELD_STOCKS)).toBe('ドル')
  })

  test('含み損益の金額も、選んだ銘柄の通貨（7203 は円、AAPL はドル）', () => {
    const pnl = changeKind(initialFormState(HELD_STOCKS), 'pnl')

    expect(unitLabel({ ...pnl, stockCode: '7203' }, HELD_STOCKS)).toBe('円')
    expect(unitLabel({ ...pnl, stockCode: 'AAPL' }, HELD_STOCKS)).toBe('ドル')
  })
})

describe('canSubmit（要件49）', () => {
  test.each<AlertKind>(['pnl', 'price'])('金額と価格の種類（%s）で、保有している銘柄が0件なら「足す」を押せない', (kind) => {
    expect(canSubmit(changeKind(initialFormState(NO_HELD), kind), NO_HELD)).toBe(false)
  })

  test.each<AlertKind>(['pnl', 'price'])('金額と価格の種類（%s）でも、保有している銘柄があれば押せる', (kind) => {
    expect(canSubmit(changeKind(initialFormState(HELD_STOCKS), kind), HELD_STOCKS)).toBe(true)
  })

  test.each<AlertKind>(['cost', 'peak', 'prev'])('% の種類（%s）は、保有している銘柄が0件でも押せる（全銘柄の条件を足せる）', (kind) => {
    expect(canSubmit({ ...initialFormState(NO_HELD), kind, direction: FIRST_DIRECTION[kind] }, NO_HELD)).toBe(true)
  })
})

// 補助（ステップ6 の2ラウンド目）: 開いている間に銘柄の選択肢（heldStocks）が変わったときの寄せ方（直し方 12 の (a)(b)）。
describe('syncStockCode', () => {
  const PRICE_7203: AlertConditionFormState = { kind: 'price', scope: 'stock', stockCode: '7203', direction: 'above', value: '3000' }
  const COST_7203: AlertConditionFormState = { kind: 'cost', scope: 'stock', stockCode: '7203', direction: 'down', value: '20' }
  const WITHOUT_TOYOTA = HELD_STOCKS.filter((s) => s.code !== '7203')

  test('選んでいた銘柄がまだあれば、同じ state（同じ参照）を返す', () => {
    expect(syncStockCode(PRICE_7203, HELD_STOCKS)).toBe(PRICE_7203)
  })

  test('選んでいた銘柄がなくなったら、先頭の銘柄に寄せ、ほかの値はそのまま', () => {
    expect(syncStockCode(PRICE_7203, WITHOUT_TOYOTA)).toEqual({ ...PRICE_7203, stockCode: WITHOUT_TOYOTA[0].code })
  })

  test('保有が0件になり、% の種類で「銘柄を選ぶ」なら、銘柄は null で対象は全銘柄になる（値はそのまま）', () => {
    expect(syncStockCode(COST_7203, NO_HELD)).toEqual({ ...COST_7203, scope: 'all', stockCode: null })
  })

  test('保有が0件になり、金額か価格の種類なら、対象は「銘柄を選ぶ」のまま銘柄は null', () => {
    expect(syncStockCode(PRICE_7203, NO_HELD)).toEqual({ ...PRICE_7203, stockCode: null })
  })
})
