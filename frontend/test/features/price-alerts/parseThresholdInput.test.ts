import { describe, expect, test } from 'vitest'
import { parseThresholdInput, thresholdRule, type ThresholdRule } from '../../../src/features/price-alerts/lib/parseThresholdInput'

// 仕様: 価格の変動の通知の要件 docs/requirements/price-alerts.md の要件4（値の範囲と精度）・要件50（値の読み取りと誤りの文言）と、
//   成功基準の基準24（単体）。
// 境界: プラン docs/plans/price-alerts/plan.md 4.8 の PR③「features/price-alerts/lib/parseThresholdInput.ts」
//   - thresholdRule(kind, direction, currency): ThresholdRule  「上がった」「動いた」は percentUp（上限が 1,000）。金額と価格は通貨で円・ドルに分かれる
//   - parseThresholdInput(text, rule): { ok: true; value: string } | { ok: false; message: string }
//     value はカンマを除いた文字列（API に送る）。空は「値を入れてください」、範囲・精度の誤りは要件50 の文言。
// テスト計画: プラン 5.1 の基準24 の PR③ の行「基準の表の入力をそのまま。カンマを除いた value（'1,000' → '1000'）と、誤りの文言」。

const EMPTY_MESSAGE = '値を入れてください'

/** 要件50 の、種類ごとの誤りの文言。 */
const RANGE_MESSAGE: Record<ThresholdRule, string> = {
  percentDown: '0.1 から 99.9 までの数を、小数第1位まで入れてください',
  percentUp: '0.1 から 1,000 までの数を、小数第1位まで入れてください',
  yenAmount: '1 から 1,000,000,000 までの整数を入れてください',
  usdAmount: '0.01 から 10,000,000 までの数を、小数第2位まで入れてください',
  yenPrice: '0.1 から 99,999,999.9 までの数を、小数第1位まで入れてください',
  usdPrice: '0.01 から 99,999,999.99 までの数を、小数第2位まで入れてください',
}

describe('基準24: 値の読み取りと確かめ（要件4・要件50）', () => {
  test.each<{ rule: ThresholdRule; text: string; value: string }>([
    // 下がったの %: 0.1・99.9・20 は正しい
    { rule: 'percentDown', text: '0.1', value: '0.1' },
    { rule: 'percentDown', text: '99.9', value: '99.9' },
    { rule: 'percentDown', text: '20', value: '20' },
    // 上がったの %: 1,000 は正しい（カンマを除く）
    { rule: 'percentUp', text: '1,000', value: '1000' },
    // 円の金額: 1・100,000 は正しい
    { rule: 'yenAmount', text: '1', value: '1' },
    { rule: 'yenAmount', text: '100,000', value: '100000' },
    // ドルの金額: 0.01 は正しい
    { rule: 'usdAmount', text: '0.01', value: '0.01' },
    // 円の価格: 0.1・99,999,999.9 は正しい
    { rule: 'yenPrice', text: '0.1', value: '0.1' },
    { rule: 'yenPrice', text: '99,999,999.9', value: '99999999.9' },
    // ドルの価格: 99,999,999.99 は正しい
    { rule: 'usdPrice', text: '99,999,999.99', value: '99999999.99' },
  ])('$rule: "$text" は正しく、API に送る値は "$value"（カンマを除く）', ({ rule, text, value }) => {
    expect(parseThresholdInput(text, rule)).toEqual({ ok: true, value })
  })

  test.each<{ rule: ThresholdRule; text: string }>([
    // 下がったの %: 0・100・20.05・abc・２０（全角）は誤り
    { rule: 'percentDown', text: '0' },
    { rule: 'percentDown', text: '100' },
    { rule: 'percentDown', text: '20.05' },
    { rule: 'percentDown', text: 'abc' },
    { rule: 'percentDown', text: '２０' },
    // 上がったの %: 1000.1 は誤り
    { rule: 'percentUp', text: '1000.1' },
    // 円の金額: 0・1.5 は誤り
    { rule: 'yenAmount', text: '0' },
    { rule: 'yenAmount', text: '1.5' },
    // ドルの金額: 0.001 は誤り
    { rule: 'usdAmount', text: '0.001' },
    // 円の価格: 100,000,000・3,000.25 は誤り
    { rule: 'yenPrice', text: '100,000,000' },
    { rule: 'yenPrice', text: '3,000.25' },
  ])('$rule: "$text" は誤りで、その種類の文言が返る', ({ rule, text }) => {
    expect(parseThresholdInput(text, rule)).toEqual({ ok: false, message: RANGE_MESSAGE[rule] })
  })

  test.each<{ rule: ThresholdRule; text: string }>([
    // 範囲の両端の外側
    { rule: 'percentDown', text: '99.95' },
    { rule: 'percentDown', text: '0.0' },
    { rule: 'percentUp', text: '0.05' },
    { rule: 'yenAmount', text: '1,000,000,001' },
    { rule: 'usdAmount', text: '10,000,001' },
    { rule: 'usdAmount', text: '10,000,000.01' },
    { rule: 'yenPrice', text: '0.05' },
    { rule: 'usdPrice', text: '100,000,000' },
    { rule: 'usdPrice', text: '0.001' },
    // 数以外の文字（半角の数字・小数点・カンマ以外）
    { rule: 'percentDown', text: '-5' },
    { rule: 'percentDown', text: '+5' },
    { rule: 'percentUp', text: '1e3' },
    { rule: 'yenAmount', text: '１００' },
  ])('補助 要件4・要件50: $rule: "$text" は誤り', ({ rule, text }) => {
    const result = parseThresholdInput(text, rule)

    expect(result.ok).toBe(false)
  })

  test.each<{ rule: ThresholdRule; text: string; value: string }>([
    { rule: 'percentUp', text: '0.1', value: '0.1' },
    { rule: 'yenAmount', text: '1,000,000,000', value: '1000000000' },
    { rule: 'usdAmount', text: '10,000,000', value: '10000000' },
    { rule: 'usdPrice', text: '0.01', value: '0.01' },
  ])('補助 要件4: $rule: 範囲の両端 "$text" は正しい', ({ rule, text, value }) => {
    expect(parseThresholdInput(text, rule)).toEqual({ ok: true, value })
  })

  // 要件50 は「3桁区切りのカンマ」。カンマは整数の部分の 3 桁ごとの区切りの位置だけに置ける（位置に関係なく取り除いて、15 や 205 として通さない）。
  test.each<string>(['1,5', '20,5', '1,0000', '1,000.5,0', ',100', '1,00', '1000,000', '1,000,', '10.0,00', '1,,000', '0,001', '0,500'])(
    '補助 要件50: percentUp: カンマが3桁区切りの位置にない "%s" は誤りで、rule の誤りの文言が返る',
    (text) => {
      expect(parseThresholdInput(text, 'percentUp')).toEqual({ ok: false, message: RANGE_MESSAGE.percentUp })
    },
  )

  test.each<{ rule: ThresholdRule; text: string; value: string }>([
    { rule: 'percentUp', text: '1,000', value: '1000' },
    { rule: 'yenAmount', text: '1,000', value: '1000' },
    { rule: 'yenAmount', text: '10,000,000', value: '10000000' },
    { rule: 'yenPrice', text: '3,000.5', value: '3000.5' },
  ])('補助 要件50: $rule: 3桁区切りの位置のカンマ "$text" は正しく、取り除いた "$value" を返す', ({ rule, text, value }) => {
    expect(parseThresholdInput(text, rule)).toEqual({ ok: true, value })
  })

  test.each<ThresholdRule>(['percentDown', 'percentUp', 'yenAmount', 'usdAmount', 'yenPrice', 'usdPrice'])(
    '要件50: %s で値が空なら「値を入れてください」',
    (rule) => {
      expect(parseThresholdInput('', rule)).toEqual({ ok: false, message: EMPTY_MESSAGE })
    },
  )
})

describe('thresholdRule（要件4・要件50 の種類の決め方）', () => {
  test.each<{ kind: Parameters<typeof thresholdRule>[0]; direction: Parameters<typeof thresholdRule>[1]; currency: Parameters<typeof thresholdRule>[2]; rule: ThresholdRule }>([
    { kind: 'cost', direction: 'down', currency: null, rule: 'percentDown' },
    { kind: 'cost', direction: 'up', currency: null, rule: 'percentUp' },
    { kind: 'peak', direction: 'down', currency: null, rule: 'percentDown' },
    { kind: 'prev', direction: 'down', currency: null, rule: 'percentDown' },
    { kind: 'prev', direction: 'up', currency: null, rule: 'percentUp' },
    { kind: 'prev', direction: 'either', currency: null, rule: 'percentUp' },
    { kind: 'pnl', direction: 'loss', currency: 'JPY', rule: 'yenAmount' },
    { kind: 'pnl', direction: 'gain', currency: 'JPY', rule: 'yenAmount' },
    { kind: 'pnl', direction: 'loss', currency: 'USD', rule: 'usdAmount' },
    { kind: 'pnl', direction: 'gain', currency: 'USD', rule: 'usdAmount' },
    { kind: 'price', direction: 'above', currency: 'JPY', rule: 'yenPrice' },
    { kind: 'price', direction: 'below', currency: 'JPY', rule: 'yenPrice' },
    { kind: 'price', direction: 'above', currency: 'USD', rule: 'usdPrice' },
    { kind: 'price', direction: 'below', currency: 'USD', rule: 'usdPrice' },
  ])('$kind・$direction・$currency は $rule', ({ kind, direction, currency, rule }) => {
    expect(thresholdRule(kind, direction, currency)).toBe(rule)
  })
})
