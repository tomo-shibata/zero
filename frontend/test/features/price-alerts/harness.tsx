import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { expect, vi, type Mock } from 'vitest'
import { AlertConditionsPage } from '../../../src/features/price-alerts'
import { conditionList } from './fixtures'

// 条件を決める画面（AlertConditionsPage）と、その中の条件を足すダイアログのテストが共有する補助。
// ダイアログの props は公開しない（プラン docs/plans/price-alerts/plan.md 4.8）ので、ダイアログのテストも AlertConditionsPage を描いて「条件を足す」で開く（5章の冒頭）。
// mock は境界の外側（ネットワーク = グローバルの fetch）だけに使う。

export const ALERT_CONDITIONS_URL = '/api/alert-conditions'

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** 応答を、あとで好きな時に返せる形にしたもの（応答を止めておくために使う）。 */
export type Deferred = { promise: Promise<Response>; resolve: (response: Response) => void }

export function deferred(): Deferred {
  let resolve: (response: Response) => void = () => {}
  const promise = new Promise<Response>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

export function requestMethod(init?: RequestInit): string {
  return (init?.method ?? 'GET').toUpperCase()
}

/** fetch の差し替え。respond* を変えて、GET（一覧）・POST（足す）・DELETE（削除）の応答を決める。 */
export type AlertsApi = {
  fetchMock: Mock<typeof fetch>
  /** 一覧（GET /api/alert-conditions）の応答。n は何回目の呼び出しか（1から）。 */
  respondList: (n: number) => Promise<Response>
  /** 足す（POST /api/alert-conditions）の応答。 */
  respondPost: () => Promise<Response>
  /** 削除（DELETE /api/alert-conditions/<id>）の応答。 */
  respondDelete: (id: string) => Promise<Response>
  /** 呼ばれた fetch のうち、method と url が一致するもの。 */
  callsTo: (method: string, url: string) => Array<[RequestInfo | URL, RequestInit | undefined]>
}

/** グローバルの fetch を差し替える。一覧の既定は条件0件・保有0件、足すの既定は 201、削除の既定は 204。 */
export function installAlertsApi(): AlertsApi {
  const api: AlertsApi = {
    fetchMock: vi.fn<typeof fetch>(),
    respondList: () => Promise.resolve(jsonResponse(conditionList([], []))),
    respondPost: () => Promise.resolve(jsonResponse({ id: '99' }, 201)),
    respondDelete: () => Promise.resolve(new Response(null, { status: 204 })),
    callsTo: (method, url) =>
      api.fetchMock.mock.calls.filter(([input, init]) => String(input) === url && requestMethod(init) === method) as Array<
        [RequestInfo | URL, RequestInit | undefined]
      >,
  }
  api.fetchMock.mockImplementation((input, init) => {
    const url = String(input)
    const method = requestMethod(init)
    if (url === ALERT_CONDITIONS_URL && method === 'GET') return api.respondList(api.callsTo('GET', ALERT_CONDITIONS_URL).length)
    if (url === ALERT_CONDITIONS_URL && method === 'POST') return api.respondPost()
    if (url.startsWith(`${ALERT_CONDITIONS_URL}/`) && method === 'DELETE') return api.respondDelete(url.slice(ALERT_CONDITIONS_URL.length + 1))
    return Promise.resolve(new Response('not found', { status: 404 }))
  })
  vi.stubGlobal('fetch', api.fetchMock)
  return api
}

/** jsdom には <dialog> の showModal・close がないので、ブラウザと同じ動き（open 属性・close イベント）の代用を差し込む（StockHistoryPage.test.tsx と同じ）。 */
export function installDialogPolyfill(): void {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
}

/** 今の場所（パス）を文字で出す画面（移った先の確認用）。 */
function LocationProbe() {
  return <p data-testid="location">{useLocation().pathname}</p>
}

/** /alerts に AlertConditionsPage を描く（QueryClientProvider と Router は app 層で包むので、ここで包む）。 */
export function renderAlertsPage(queryClient: QueryClient) {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/alerts']}>
        <Routes>
          <Route path="/alerts" element={<AlertConditionsPage />} />
          <Route path="/notifications" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** 取得の結果が画面に反映される（TanStack Query は状態の変化を次のタスクで伝える）のを待つ。 */
export async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

/** 条件の行（<li>）。一覧が出るのを待つ。 */
export async function findRows(): Promise<HTMLElement[]> {
  const list = await screen.findByRole('list')
  return Array.from(list.querySelectorAll<HTMLElement>(':scope > li'))
}

/** 一覧の行が n 行になるのを待つ。 */
export async function waitForRowCount(n: number): Promise<void> {
  await waitFor(() => expect(screen.queryAllByRole('listitem')).toHaveLength(n))
}
