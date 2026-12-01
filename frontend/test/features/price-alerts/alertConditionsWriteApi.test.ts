import { afterEach, describe, expect, test, vi } from 'vitest'
import { addAlertCondition, type AddAlertConditionInput } from '../../../src/features/price-alerts/api/addAlertCondition'
import { deleteAlertCondition } from '../../../src/features/price-alerts/api/deleteAlertCondition'

// 仕様: 価格の変動の通知の要件 docs/requirements/price-alerts.md の要件44（条件の削除。すでに削除されていた条件は削除できたものとして扱う）・
//   要件51（足すときの断り方: 同じ条件・100件まで・通信エラーかサーバーのエラー）。
// 境界: プラン docs/plans/price-alerts/plan.md 4.5「API の形」（POST・DELETE /api/alert-conditions）・4.8 の PR③「features/price-alerts/api」
//   - addAlertCondition(input): Promise<AddAlertConditionResult>  POST /api/alert-conditions、本文はそのまま input（kind・scope・stockCode・direction・threshold）。
//       201 → { kind: 'added' }。409 duplicate_condition → { kind: 'rejected', reason: 'duplicate' }、409 condition_limit_reached → 'limit'、
//       400 invalid_condition → 'invalid'、400 stock_not_held → 'notHeld'。そのほかの失敗（500・通信の失敗）は throw。
//   - deleteAlertCondition(id: string): Promise<void>  DELETE /api/alert-conditions/<id>。204 以外は throw。
// テスト計画: プラン 4.8 の境界の確かめ（5.1 の基準25・基準26・基準46・基準52 の画面の基準の土台）。
// mock は境界の外側（ネットワーク = グローバルの fetch）だけに使う。

afterEach(() => {
  vi.unstubAllGlobals()
})

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function stubFetch(response: () => Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const COST_ALL_INPUT: AddAlertConditionInput = { kind: 'cost', scope: 'all', stockCode: null, direction: 'down', threshold: '20' }

describe('addAlertCondition（要件51）', () => {
  test('POST /api/alert-conditions に、input を JSON で送り、201 なら added を返す', async () => {
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({ id: '4' }, 201)))

    const result = await addAlertCondition(COST_ALL_INPUT)

    expect(result).toEqual({ kind: 'added' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('/api/alert-conditions')
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json')
    expect(JSON.parse(String(init?.body))).toEqual(COST_ALL_INPUT)
  })

  test('1銘柄の条件は、stockCode を銘柄コードの文字列で送る', async () => {
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({ id: '5' }, 201)))
    const input: AddAlertConditionInput = { kind: 'price', scope: 'stock', stockCode: '7203', direction: 'above', threshold: '3000' }

    await addAlertCondition(input)

    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual(input)
  })

  test.each<{ name: string; status: number; code: string; reason: 'duplicate' | 'limit' | 'invalid' | 'notHeld' }>([
    { name: '409 duplicate_condition（同じ条件）', status: 409, code: 'duplicate_condition', reason: 'duplicate' },
    { name: '409 condition_limit_reached（100件まで）', status: 409, code: 'condition_limit_reached', reason: 'limit' },
    { name: '400 invalid_condition', status: 400, code: 'invalid_condition', reason: 'invalid' },
    { name: '400 stock_not_held', status: 400, code: 'stock_not_held', reason: 'notHeld' },
  ])('$name は rejected（reason: $reason）を返し、throw しない', async ({ status, code, reason }) => {
    stubFetch(() => Promise.resolve(jsonResponse({ error: code }, status)))

    await expect(addAlertCondition(COST_ALL_INPUT)).resolves.toEqual({ kind: 'rejected', reason })
  })

  test('500 は reject する（サーバーのエラー）', async () => {
    stubFetch(() => Promise.resolve(jsonResponse({ error: 'internal_error' }, 500)))

    await expect(addAlertCondition(COST_ALL_INPUT)).rejects.toThrow()
  })

  test('通信の失敗は reject する', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))

    await expect(addAlertCondition(COST_ALL_INPUT)).rejects.toThrow()
  })

  test('403（別のオリジン）など、4.5 の表にない失敗は reject する', async () => {
    stubFetch(() => Promise.resolve(jsonResponse({ error: 'forbidden' }, 403)))

    await expect(addAlertCondition(COST_ALL_INPUT)).rejects.toThrow()
  })
})

describe('deleteAlertCondition（要件44）', () => {
  test('DELETE /api/alert-conditions/<id> を呼び、204 なら resolve する', async () => {
    const fetchMock = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))

    await expect(deleteAlertCondition('3')).resolves.toBeUndefined()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('/api/alert-conditions/3')
    expect(init?.method).toBe('DELETE')
  })

  test.each([404, 500, 403])('204 以外（HTTP %i）は reject する', async (status) => {
    stubFetch(() => Promise.resolve(jsonResponse({ error: 'x' }, status)))

    await expect(deleteAlertCondition('3')).rejects.toThrow()
  })

  test('通信の失敗は reject する', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))

    await expect(deleteAlertCondition('3')).rejects.toThrow()
  })
})
