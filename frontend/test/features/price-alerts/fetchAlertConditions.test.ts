import { afterEach, describe, expect, test, vi } from 'vitest'
import { fetchAlertConditions } from '../../../src/features/price-alerts/api/fetchAlertConditions'
import { APPLE_PNL, COST_ALL, SOFTBANK_PRICE, TOYOTA_PRICE_SPLIT, conditionList } from './fixtures'

// 仕様: 価格の変動の通知の要件 docs/requirements/price-alerts.md の要件39・要件43（条件の一覧と、取得に失敗したとき）。
// 境界: プラン docs/plans/price-alerts/plan.md 4.5「API の形」（GET /api/alert-conditions）・4.8 の PR③
//   - fetchAlertConditions(): Promise<AlertConditionList>  GET /api/alert-conditions。失敗と形の誤りは throw（reject）
//   API の境界で形を確かめて内部に渡す（フロントのルールの5）。
// テスト計画: プラン 5.2 の fetchAlertConditions.test.ts の行（形の誤り: kind が知らない値、items が null で throw）。
//   足して、heldStocks が null・held が真偽値でない・通貨が知らない値・direction が知らない値・threshold が文字列でない も throw にする（同じ「形の誤り」）。
// mock は境界の外側（ネットワーク = グローバルの fetch）だけに使い、結果（resolve した値か reject か）を確かめる。

const ALERT_CONDITIONS_API_PATH = '/api/alert-conditions'

afterEach(() => {
  vi.unstubAllGlobals()
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function stubFetch(response: () => Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** 条件の応答（全銘柄・保有していない銘柄・分割に合わせた値・ドルの金額の4件）を、1か所だけ変えた本文にして返す。 */
function bodyChanged(change: (body: { items: Record<string, unknown>[]; heldStocks: Record<string, unknown>[] }) => void): unknown {
  const body = JSON.parse(JSON.stringify(conditionList([COST_ALL, SOFTBANK_PRICE, TOYOTA_PRICE_SPLIT, APPLE_PNL]))) as {
    items: Record<string, unknown>[]
    heldStocks: Record<string, unknown>[]
  }
  change(body)
  return body
}

describe('fetchAlertConditions（要件43）', () => {
  test('GET /api/alert-conditions を呼び、条件の一覧と heldStocks を返す（API の形のとおり）', async () => {
    const body = conditionList([COST_ALL, SOFTBANK_PRICE, TOYOTA_PRICE_SPLIT, APPLE_PNL])
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse(body)))

    const result = await fetchAlertConditions()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toBe(ALERT_CONDITIONS_API_PATH)
    expect(result).toEqual(body)
  })

  test('0件の応答（items も heldStocks も空）を返す', async () => {
    stubFetch(() => Promise.resolve(jsonResponse({ items: [], heldStocks: [] })))

    await expect(fetchAlertConditions()).resolves.toEqual({ items: [], heldStocks: [] })
  })

  test('通信の失敗は reject する', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))

    await expect(fetchAlertConditions()).rejects.toThrow()
  })

  test('2xx 以外の応答（500）は reject する', async () => {
    stubFetch(() => Promise.resolve(jsonResponse({ error: 'internal_error' }, 500)))

    await expect(fetchAlertConditions()).rejects.toThrow()
  })

  test('JSON でない本文は reject する', async () => {
    stubFetch(() => Promise.resolve(new Response('not json', { status: 200 })))

    await expect(fetchAlertConditions()).rejects.toThrow()
  })

  test.each<{ name: string; body: unknown }>([
    { name: 'items が null', body: bodyChanged((b) => ((b as { items: unknown }).items = null)) },
    { name: 'heldStocks が null', body: bodyChanged((b) => ((b as { heldStocks: unknown }).heldStocks = null)) },
    { name: 'kind が知らない値', body: bodyChanged((b) => (b.items[0].kind = 'unknown')) },
    { name: 'scope が知らない値', body: bodyChanged((b) => (b.items[0].scope = 'everyone')) },
    { name: 'direction が知らない値', body: bodyChanged((b) => (b.items[0].direction = 'sideways')) },
    { name: 'threshold が文字列でない', body: bodyChanged((b) => (b.items[0].threshold = 20)) },
    { name: 'held が真偽値でない', body: bodyChanged((b) => (b.items[0].held = 'true')) },
    { name: 'currency が知らない値', body: bodyChanged((b) => (b.items[3].currency = 'EUR')) },
    { name: 'id が文字列でない', body: bodyChanged((b) => (b.items[0].id = 1)) },
    { name: 'heldStocks の通貨が知らない値', body: bodyChanged((b) => (b.heldStocks[0].currency = 'EUR')) },
    { name: 'heldStocks の code が文字列でない', body: bodyChanged((b) => (b.heldStocks[0].code = 6758)) },
  ])('形の誤り: $name のとき reject する', async ({ body }) => {
    stubFetch(() => Promise.resolve(jsonResponse(body)))

    await expect(fetchAlertConditions()).rejects.toThrow()
  })
})
