import type { AlertDirection, AlertKind } from '../../../entities/price-alert/model'
import type { Currency } from '../../../shared/lib/currency'

// 条件の値の読み取りと確かめ（価格の変動の通知の要件4・要件50）。値の範囲と精度は、バックエンドの domain（NewAlertCondition）と同じ数を書く（プラン 6章の判断12）。

/** 値の確かめ方（単位と範囲）。「上がった」「動いた」の % は上限が違うので、percentDown と percentUp に分ける。 */
export type ThresholdRule = 'percentDown' | 'percentUp' | 'yenAmount' | 'usdAmount' | 'yenPrice' | 'usdPrice'

/** 空のときの誤りの文言（要件50）。 */
const EMPTY_MESSAGE = '値を入れてください'

/** 範囲と精度の定義。数は 0.01 単位の整数（20% は 2000、100,000円は 10000000）。unit は、値がその倍数でなければならない最小の単位。 */
const RULES: Record<ThresholdRule, { min: bigint; max: bigint; unit: bigint; message: string }> = {
  percentDown: { min: 10n, max: 9_990n, unit: 10n, message: '0.1 から 99.9 までの数を、小数第1位まで入れてください' },
  percentUp: { min: 10n, max: 100_000n, unit: 10n, message: '0.1 から 1,000 までの数を、小数第1位まで入れてください' },
  yenAmount: { min: 100n, max: 100_000_000_000n, unit: 100n, message: '1 から 1,000,000,000 までの整数を入れてください' },
  usdAmount: { min: 1n, max: 1_000_000_000n, unit: 1n, message: '0.01 から 10,000,000 までの数を、小数第2位まで入れてください' },
  yenPrice: { min: 10n, max: 9_999_999_990n, unit: 10n, message: '0.1 から 99,999,999.9 までの数を、小数第1位まで入れてください' },
  usdPrice: { min: 1n, max: 9_999_999_999n, unit: 1n, message: '0.01 から 99,999,999.99 までの数を、小数第2位まで入れてください' },
}

/** 入力できる形（要件50）。整数の部分は、カンマなしの数字か、3桁区切りのカンマ（1〜3桁の後に、3桁ずつ）。小数の部分にカンマは入れられない。カンマを除く前に確かめる。 */
const INPUT_PATTERN = /^(?:[0-9]+|[1-9][0-9]{0,2}(?:,[0-9]{3})+)(?:\.[0-9]+)?$/

/** 半角の数字と、小数点以下を持てる数の形。カンマを除いた後に読み取る。 */
const NUMBER_PATTERN = /^([0-9]+)(?:\.([0-9]+))?$/

/** 0.01 単位にするときの小数の桁数と倍率。 */
const DECIMAL_PLACES = 2
const HUNDRED = 100n

/**
 * 種類・向き・通貨から、値の確かめ方を決める（要件4・要件50）。「上がった」「動いた」の % は percentUp（上限が 1,000）。
 * 金額と価格の種類は通貨で円・ドルに分かれる。通貨が決まっていないとき（保有している銘柄がない）は、円として扱う
 * （そのときは「足す」を押せないので、値は使われない）。
 */
export function thresholdRule(kind: AlertKind, direction: AlertDirection, currency: Currency | null): ThresholdRule {
  const usd = currency === 'USD'
  switch (kind) {
    case 'pnl':
      return usd ? 'usdAmount' : 'yenAmount'
    case 'price':
      return usd ? 'usdPrice' : 'yenPrice'
    case 'cost':
    case 'peak':
    case 'prev':
      return direction === 'down' ? 'percentDown' : 'percentUp'
  }
}

/**
 * 入力した値を読み取り、確かめる。3桁区切りのカンマは取り除いて読み、value には取り除いた文字列を返す（API に送る値）。
 * 空は「値を入れてください」、半角の数字・小数点・3桁区切りのカンマ以外（カンマの位置が3桁区切りでないときを含む）、範囲・精度に合わないときは、rule の誤りの文言を返す。
 */
export function parseThresholdInput(text: string, rule: ThresholdRule): { ok: true; value: string } | { ok: false; message: string } {
  if (text === '') return { ok: false, message: EMPTY_MESSAGE }
  const { min, max, unit, message } = RULES[rule]
  if (!INPUT_PATTERN.test(text)) return { ok: false, message }
  const value = text.replaceAll(',', '')
  const match = NUMBER_PATTERN.exec(value)
  if (!match) return { ok: false, message }
  const [, whole, fraction = ''] = match
  if (fraction.length > DECIMAL_PLACES) return { ok: false, message }
  const hundredths = BigInt(whole) * HUNDRED + BigInt(fraction.padEnd(DECIMAL_PLACES, '0'))
  if (hundredths < min || hundredths > max || hundredths % unit !== 0n) return { ok: false, message }
  return { ok: true, value }
}
