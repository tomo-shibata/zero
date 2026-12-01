import { describe, expect, test } from 'vitest'
import type { AlertConditionFormState } from '../../../src/features/price-alerts/lib/alertConditionForm'
import { previewText } from '../../../src/features/price-alerts/lib/previewText'
import { HELD_STOCKS } from './fixtures'

// 仕様: 価格の変動の通知の要件 docs/requirements/price-alerts.md の要件48（通知する文の見本。入力に合わせてすぐ変わる。値は入力したとおりに出し、空なら「□」）と、
//   成功基準の基準48（開いたときの見本）・基準49（決めた価格・AAPL・200 の見本）・基準50（単体。4つの入力）。
// 境界: プラン docs/plans/price-alerts/plan.md 4.8 の PR③
//   - previewText(s: AlertConditionFormState, heldStocks: HeldStockOption[]): string
//   - AlertConditionFormState = { kind; scope; stockCode: string | null; direction; value: string }
// テスト計画: プラン 5.1 の基準50 の PR③ の行（previewText.test.ts。4つの入力の文）と、基準49 の単体の行（見本の文）。

function state(overrides: Partial<AlertConditionFormState>): AlertConditionFormState {
  return { kind: 'cost', scope: 'all', stockCode: null, direction: 'down', value: '', ...overrides }
}

describe('基準50: 見本の文を作る処理（要件48）', () => {
  test.each<{ name: string; s: AlertConditionFormState; expected: string }>([
    {
      name: '取得価格から・7203 トヨタ自動車・上がった・20',
      s: state({ kind: 'cost', scope: 'stock', stockCode: '7203', direction: 'up', value: '20' }),
      expected: '7203 トヨタ自動車 の終値が、取得価格から 20% 以上 上がったら通知します',
    },
    {
      name: '前の取引日から・全銘柄・動いた・5',
      s: state({ kind: 'prev', scope: 'all', direction: 'either', value: '5' }),
      expected: '全銘柄で終値が、前の取引日の終値から 5% 以上 動いたら（上がっても下がっても）通知します',
    },
    {
      name: '含み損益の金額・6758 ソニーグループ・含み損・100,000',
      s: state({ kind: 'pnl', scope: 'stock', stockCode: '6758', direction: 'loss', value: '100,000' }),
      expected: '6758 ソニーグループ の含み損が 100,000円 以上になったら通知します',
    },
    {
      name: '決めた価格・7203 トヨタ自動車・以下・空',
      s: state({ kind: 'price', scope: 'stock', stockCode: '7203', direction: 'below', value: '' }),
      expected: '7203 トヨタ自動車 の終値が □円 以下になったら通知します',
    },
  ])('$name →「$expected」', ({ s, expected }) => {
    expect(previewText(s, HELD_STOCKS)).toBe(expected)
  })
})

describe('見本の文（基準48・基準49・要件48 のそのほかの種類）', () => {
  test.each<{ name: string; s: AlertConditionFormState; expected: string }>([
    {
      name: '基準48: 開いたとき（取得価格から・全銘柄・下がった・値は空）',
      s: state({}),
      expected: '全銘柄で終値が、取得価格から □% 以上 下がったら通知します',
    },
    {
      name: '基準49: 決めた価格・AAPL Apple・以上・200（単位はドル）',
      s: state({ kind: 'price', scope: 'stock', stockCode: 'AAPL', direction: 'above', value: '200' }),
      expected: 'AAPL Apple の終値が 200ドル 以上になったら通知します',
    },
    {
      name: '最高値から・全銘柄・15',
      s: state({ kind: 'peak', scope: 'all', direction: 'down', value: '15' }),
      expected: '全銘柄で終値が、最高値から 15% 以上 下がったら通知します',
    },
    {
      name: '取得価格から・銘柄を選ぶ・下がった・値は空（銘柄の対象の部分）',
      s: state({ kind: 'cost', scope: 'stock', stockCode: '6758', direction: 'down', value: '' }),
      expected: '6758 ソニーグループ の終値が、取得価格から □% 以上 下がったら通知します',
    },
    {
      name: '前の取引日から・全銘柄・上がった・2.5',
      s: state({ kind: 'prev', scope: 'all', direction: 'up', value: '2.5' }),
      expected: '全銘柄で終値が、前の取引日の終値から 2.5% 以上 上がったら通知します',
    },
    {
      name: '前の取引日から・全銘柄・下がった・3',
      s: state({ kind: 'prev', scope: 'all', direction: 'down', value: '3' }),
      expected: '全銘柄で終値が、前の取引日の終値から 3% 以上 下がったら通知します',
    },
    {
      name: '含み損益の金額・AAPL Apple・含み益・300.00（ドル）',
      s: state({ kind: 'pnl', scope: 'stock', stockCode: 'AAPL', direction: 'gain', value: '300.00' }),
      expected: 'AAPL Apple の含み益が 300.00ドル 以上になったら通知します',
    },
    {
      name: '決めた価格・7203 トヨタ自動車・以上・3,500（値は入力したとおりカンマのまま）',
      s: state({ kind: 'price', scope: 'stock', stockCode: '7203', direction: 'above', value: '3,500' }),
      expected: '7203 トヨタ自動車 の終値が 3,500円 以上になったら通知します',
    },
    {
      name: '値は入力したとおりに出す（20.0 は 20.0%）',
      s: state({ kind: 'cost', scope: 'all', direction: 'down', value: '20.0' }),
      expected: '全銘柄で終値が、取得価格から 20.0% 以上 下がったら通知します',
    },
  ])('$name →「$expected」', ({ s, expected }) => {
    expect(previewText(s, HELD_STOCKS)).toBe(expected)
  })
})
