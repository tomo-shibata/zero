// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  ALERT_CONDITIONS_URL,
  deferred,
  findRows,
  installAlertsApi,
  installDialogPolyfill,
  jsonResponse,
  renderAlertsPage,
  settle,
  waitForRowCount,
  type AlertsApi,
} from './harness'
import { APPLE_PNL, COST_ALL, SOFTBANK_PRICE, TOYOTA_PRICE_3000, TOYOTA_PRICE_3500, TOYOTA_PRICE_SPLIT, conditionList } from './fixtures'

// 仕様: 価格の変動の通知の要件 docs/requirements/price-alerts.md の要件38（/alerts の見出しの行と説明文）・要件39（1件1行。対象・条件の文・「削除」）・
//   要件40（並びは API の並びのまま）・要件41・要件42（条件の文。分割の注記。保有していない注記）・要件43（0件・読み込み中・取得の失敗）・
//   要件44（削除の確認。キャンセル・削除する・失敗）と、成功基準の基準44・基準46（単体）。
// 境界: プラン docs/plans/price-alerts/plan.md 4.6「画面」・4.8 の PR③
//   - AlertConditionsPage は features/price-alerts/index.ts から公開され、QueryClientProvider と Router は持たない（app 層で包む）。
//   - 左上に「← 通知」のリンク（/notifications）、その下に見出し「条件を決める」（tabIndex={-1} で、削除の後のフォーカスの移し先）、見出しと同じ行の右に「条件を足す」のボタン、説明文。
//   - 条件のリストは <ul role="list">。各行の「削除」は名前が「削除」で、説明（aria-describedby）にその行の対象・条件の文・注記。
//   - 削除の確認は ConfirmDialog（alertdialog。名前は「この条件を削除しますか？」。details は「<対象>・<条件の文>」と「この条件で出た通知は、通知のリストに残ります。」。
//     「キャンセル」「削除する」。失敗は「削除できませんでした」）。
//   - 削除できたら、一覧を取り直さずに、キャッシュからその行を除く。ただし足した後の取り直しの最中なら、取り直し直す（取り直しの最中の削除で、古い応答の行が戻らないように）。
//   - 足した後の取り直しの間も、今の一覧と見出しの行を出したままにする。「読み込み中」は最初の取得のときだけ。
//   - 削除の確認を閉じたら、削除したときは見出しへ、キャンセル・Esc のときはその行の「削除」へフォーカスを移す。
// テスト計画: プラン 5.1 の基準44（単体）・基準46（単体）の行と、5.2 の AlertConditionsPage.test.tsx の3つの行（読み込み中、フォーカスと取り直さないこと、取り直しの最中の削除）。
// 条件を足すダイアログそのもの（欄・見本・誤り・送っている間）は AddAlertConditionDialog.test.tsx。

const BACK_LINK = '← 通知'
const TITLE = '条件を決める'
const ADD_BUTTON = '条件を足す'
const DESCRIPTION = '終値が保存されたとき（毎日 18:00 の取得・今すぐ更新・価格の CSV の登録）に、条件に当てはまる銘柄があれば通知のリストに並べます。'
const EMPTY_TITLE = '条件はまだありません。'
const EMPTY_HINT = '「条件を足す」から決めてください。'
const FETCH_ERROR = '条件を取得できませんでした。時間をおいて開き直してください。'
const NOT_HELD_NOTE = '保有していないので判定しません'
const DELETE_MESSAGE = 'この条件を削除しますか？'
const DELETE_NOTE = 'この条件で出た通知は、通知のリストに残ります。'
const DELETE_ERROR = '削除できませんでした'

let queryClient: QueryClient
let api: AlertsApi

beforeAll(installDialogPolyfill)

beforeEach(() => {
  queryClient = new QueryClient()
  api = installAlertsApi()
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
})

function headingElement(): HTMLElement {
  return screen.getByRole('heading', { name: TITLE })
}

function deleteButtonOf(row: HTMLElement): HTMLElement {
  return within(row).getByRole('button', { name: '削除' })
}

/** その行の「削除」を押して、削除の確認のダイアログ（alertdialog）を返す。 */
async function openDeleteDialog(row: HTMLElement): Promise<HTMLElement> {
  fireEvent.click(deleteButtonOf(row))
  return screen.findByRole('alertdialog', { name: DELETE_MESSAGE })
}

describe('読み込み中（要件43。5.2）', () => {
  test('補助 要件43: 取得が終わっていない間は、「← 通知」のリンクと「読み込み中」のローディングのアイコンだけが出る（見出しはない）', async () => {
    api.respondList = () => new Promise<Response>(() => {})
    const { container } = renderAlertsPage(queryClient)
    await waitFor(() => expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(1))

    expect(screen.getByRole('link', { name: BACK_LINK })).toHaveAttribute('href', '/notifications')
    expect(screen.getByRole('status', { name: '読み込み中' })).toBeInTheDocument()
    expect(screen.queryAllByRole('heading')).toHaveLength(0)
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: ADD_BUTTON })).not.toBeInTheDocument()
    expect(container.textContent).toBe(BACK_LINK)
  })
})

describe('条件の一覧（要件38〜要件42）', () => {
  test('要件38: 左上に「← 通知」のリンク（/notifications）、見出し「条件を決める」、「条件を足す」のボタン、説明文が出る', async () => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([COST_ALL])))
    renderAlertsPage(queryClient)

    await findRows()

    expect(screen.getByRole('link', { name: BACK_LINK })).toHaveAttribute('href', '/notifications')
    expect(headingElement()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: ADD_BUTTON })).toBeInTheDocument()
    expect(screen.getByText(DESCRIPTION)).toBeInTheDocument()
    expect(String(api.fetchMock.mock.calls[0][0])).toBe(ALERT_CONDITIONS_URL)
  })

  test('基準42（単体）・要件39〜要件42: 条件は取得した順に、1件1行で、対象・条件の文・「削除」が並び、保有していない条件と分割の条件には注記が付く', async () => {
    // API の並び（全銘柄が先 → 銘柄コードの昇順 → 足した順）で返ってくる5件。画面は並べ替えない。
    const cost = COST_ALL
    const prev = { ...COST_ALL, id: '4', kind: 'prev' as const, direction: 'either' as const, threshold: '2.5' }
    api.respondList = () =>
      Promise.resolve(jsonResponse(conditionList([cost, prev, TOYOTA_PRICE_SPLIT, SOFTBANK_PRICE, APPLE_PNL])))
    renderAlertsPage(queryClient)

    const rows = await findRows()

    expect(rows).toHaveLength(5)
    const texts = rows.map((row) => row.textContent ?? '')
    const expectInOrder = (text: string, ...parts: string[]) => {
      let from = 0
      for (const part of parts) {
        const at = text.indexOf(part, from)
        expect(at, `「${part}」が順に出る（${text}）`).toBeGreaterThanOrEqual(0)
        from = at + part.length
      }
    }
    expectInOrder(texts[0], '全銘柄', '取得価格から 20% 以上 下がったら', '削除')
    expectInOrder(texts[1], '全銘柄', '前の取引日から 2.5% 以上 動いたら（上がっても下がっても）', '削除')
    expectInOrder(texts[2], '7203 トヨタ自動車', '8,000円 以上になったら', '（分割に合わせて 2,666.7円）', '削除')
    expectInOrder(texts[3], '9984 ソフトバンクグループ', '8,000円 以上になったら', NOT_HELD_NOTE, '削除')
    expectInOrder(texts[4], 'AAPL Apple', '含み益が 300.00ドル 以上になったら', '削除')
    // 注記は該当する行だけに出る。
    expect(rows.filter((row) => row.textContent?.includes(NOT_HELD_NOTE))).toEqual([rows[3]])
    expect(rows.filter((row) => row.textContent?.includes('分割に合わせて'))).toEqual([rows[2]])
  })

  test('4.8: 条件のリストは <ul role="list"> で、各行の「削除」は名前が「削除」、説明（aria-describedby）にその行の対象・条件の文・注記が入る', async () => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([TOYOTA_PRICE_SPLIT, SOFTBANK_PRICE])))
    renderAlertsPage(queryClient)

    const rows = await findRows()

    expect(screen.getByRole('list').tagName).toBe('UL')
    const split = deleteButtonOf(rows[0])
    expect(split).toHaveAccessibleName('削除')
    expect(split).toHaveAccessibleDescription(/7203 トヨタ自動車/)
    expect(split).toHaveAccessibleDescription(/8,000円 以上になったら（分割に合わせて 2,666.7円）/)
    const softbank = deleteButtonOf(rows[1])
    expect(softbank).toHaveAccessibleName('削除')
    expect(softbank).toHaveAccessibleDescription(/9984 ソフトバンクグループ/)
    expect(softbank).toHaveAccessibleDescription(new RegExp(NOT_HELD_NOTE))
    // 行によって説明が違う（どの行の「削除」かが分かる）。
    expect(split).not.toHaveAccessibleDescription(new RegExp(NOT_HELD_NOTE))
  })
})

describe('0件・取得の失敗（基準44）', () => {
  test('基準44: 条件が0件のとき、「条件はまだありません。」と「「条件を足す」から決めてください。」が出る（見出しと「条件を足す」のボタンもある）', async () => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([])))
    renderAlertsPage(queryClient)

    expect(await screen.findByText(EMPTY_TITLE)).toBeInTheDocument()

    expect(screen.getByText(EMPTY_HINT)).toBeInTheDocument()
    expect(headingElement()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: ADD_BUTTON })).toBeInTheDocument()
    expect(screen.queryByText(FETCH_ERROR)).not.toBeInTheDocument()
  })

  test('基準44: 取得が HTTP 500 で失敗したとき、「条件を取得できませんでした。時間をおいて開き直してください。」が出て、リストは出ない', async () => {
    api.respondList = () => Promise.resolve(jsonResponse({ error: 'internal_error' }, 500))
    renderAlertsPage(queryClient)

    expect(await screen.findByText(FETCH_ERROR)).toBeInTheDocument()

    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.queryByText(EMPTY_TITLE)).not.toBeInTheDocument()
  })

  test('基準44: 取得が通信の失敗（reject）のときも、失敗の文が出る', async () => {
    api.respondList = () => Promise.reject(new TypeError('Failed to fetch'))
    renderAlertsPage(queryClient)

    expect(await screen.findByText(FETCH_ERROR)).toBeInTheDocument()
  })
})

describe('削除の確認（基準45・基準46。要件44）', () => {
  test('要件44: 「削除」を押すと、確認のダイアログ（alertdialog）が開く。「この条件を削除しますか？」「<対象>・<条件の文>」「この条件で出た通知は、通知のリストに残ります。」と「キャンセル」「削除する」。分割の注記は付かない', async () => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([TOYOTA_PRICE_SPLIT])))
    renderAlertsPage(queryClient)
    const rows = await findRows()

    const dialog = await openDeleteDialog(rows[0])

    expect(within(dialog).getByText('7203・8,000円 以上になったら')).toBeInTheDocument()
    expect(within(dialog).queryByText(/分割に合わせて/)).not.toBeInTheDocument()
    expect(within(dialog).getByText(DELETE_NOTE)).toBeInTheDocument()
    expect(dialog).toHaveAccessibleDescription(/7203・8,000円 以上になったら/)
    expect(dialog).toHaveAccessibleDescription(new RegExp(DELETE_NOTE))
    expect(within(dialog).getByRole('button', { name: 'キャンセル' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '削除する' })).toBeInTheDocument()
    // 開いただけでは何も送らない。
    expect(api.callsTo('DELETE', `${ALERT_CONDITIONS_URL}/6`)).toHaveLength(0)
  })

  test('基準45: 全銘柄の条件の確認には「全銘柄・取得価格から 20% 以上 下がったら」が出る', async () => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([COST_ALL])))
    renderAlertsPage(queryClient)
    const rows = await findRows()

    const dialog = await openDeleteDialog(rows[0])

    expect(within(dialog).getByText('全銘柄・取得価格から 20% 以上 下がったら')).toBeInTheDocument()
  })

  test('基準45・要件44: 「キャンセル」を押すと、何も削除せずに閉じ、行は残り、フォーカスはその行の「削除」に戻る', async () => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([TOYOTA_PRICE_3500, TOYOTA_PRICE_3000])))
    renderAlertsPage(queryClient)
    const rows = await findRows()
    const dialog = await openDeleteDialog(rows[1])

    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(api.fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(0)
    expect(screen.queryAllByRole('listitem')).toHaveLength(2)
    await waitFor(() => expect(deleteButtonOf(screen.getAllByRole('listitem')[1])).toHaveFocus())
  })

  test('要件44: Esc で閉じたときも、何も削除せず、フォーカスはその行の「削除」に戻る', async () => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([TOYOTA_PRICE_3500, TOYOTA_PRICE_3000])))
    renderAlertsPage(queryClient)
    const rows = await findRows()
    const dialog = await openDeleteDialog(rows[0])

    // ブラウザの Esc: cancel イベント → 止められなければ close。
    const cancel = new Event('cancel', { cancelable: true })
    act(() => {
      dialog.dispatchEvent(cancel)
    })
    expect(cancel.defaultPrevented).toBe(false)
    act(() => {
      ;(dialog as HTMLDialogElement).close()
    })

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.queryAllByRole('listitem')).toHaveLength(2)
    await waitFor(() => expect(deleteButtonOf(screen.getAllByRole('listitem')[0])).toHaveFocus())
  })

  test('基準45・要件44・5.2: 「削除する」を押すと DELETE /api/alert-conditions/<id> が送られ、ダイアログが閉じて行が消え、一覧の GET は呼び直さず（1回のまま）、フォーカスは見出し「条件を決める」に移る', async () => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([TOYOTA_PRICE_3500, TOYOTA_PRICE_3000])))
    renderAlertsPage(queryClient)
    const rows = await findRows()
    const dialog = await openDeleteDialog(rows[0])

    fireEvent.click(within(dialog).getByRole('button', { name: '削除する' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await waitForRowCount(1)
    expect(api.callsTo('DELETE', `${ALERT_CONDITIONS_URL}/1`)).toHaveLength(1)
    expect(screen.getByRole('list').textContent).toContain('3,000円 以上になったら')
    expect(screen.getByRole('list').textContent).not.toContain('3,500円')
    await waitFor(() => expect(headingElement()).toHaveFocus())
    // 取り直さない: タスクを1つ待っても、一覧の GET は1回のまま。
    await settle()
    expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(1)
  })

  test('基準45: 最後の1件を削除すると、「条件はまだありません。」が出る', async () => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([COST_ALL])))
    renderAlertsPage(queryClient)
    const rows = await findRows()
    const dialog = await openDeleteDialog(rows[0])

    fireEvent.click(within(dialog).getByRole('button', { name: '削除する' }))

    expect(await screen.findByText(EMPTY_TITLE)).toBeInTheDocument()
    expect(screen.getByText(EMPTY_HINT)).toBeInTheDocument()
  })

  test('基準46: 削除が HTTP 500 で失敗すると、ダイアログは開いたまま「削除できませんでした」が出て、行は残る', async () => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([COST_ALL])))
    api.respondDelete = () => Promise.resolve(jsonResponse({ error: 'internal_error' }, 500))
    renderAlertsPage(queryClient)
    const rows = await findRows()
    const dialog = await openDeleteDialog(rows[0])

    fireEvent.click(within(dialog).getByRole('button', { name: '削除する' }))

    expect(await within(dialog).findByText(DELETE_ERROR)).toBeInTheDocument()
    expect(screen.getByRole('alertdialog', { name: DELETE_MESSAGE })).toBeInTheDocument()
    expect(screen.queryAllByRole('listitem')).toHaveLength(1)
    expect(screen.queryByText(EMPTY_TITLE)).not.toBeInTheDocument()
    // 押し直せる（失敗した後も「削除する」「キャンセル」は押せる状態に戻る）。
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '削除する' })).toBeEnabled())
    expect(within(dialog).getByRole('button', { name: 'キャンセル' })).toBeEnabled()
  })

  test('基準46: 削除が通信の失敗（reject）のときも、ダイアログは開いたまま「削除できませんでした」が出て、行は残る', async () => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([COST_ALL])))
    api.respondDelete = () => Promise.reject(new TypeError('Failed to fetch'))
    renderAlertsPage(queryClient)
    const rows = await findRows()
    const dialog = await openDeleteDialog(rows[0])

    fireEvent.click(within(dialog).getByRole('button', { name: '削除する' }))

    expect(await within(dialog).findByText(DELETE_ERROR)).toBeInTheDocument()
    expect(screen.queryAllByRole('listitem')).toHaveLength(1)
  })
})

describe('足した後の取り直し（要件51。4.6）', () => {
  /** 「条件を足す」を押し、値に 20 を入れて「足す」を押す（取得価格から・全銘柄・下がった）。 */
  async function addCostCondition(): Promise<void> {
    fireEvent.click(screen.getByRole('button', { name: ADD_BUTTON }))
    const dialog = await screen.findByRole('dialog', { name: ADD_BUTTON })
    fireEvent.change(within(dialog).getByRole('textbox', { name: '値' }), { target: { value: '20' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '足す' }))
  }

  test('5.2: 足した後の取り直し（GET の2回目）の間も、今の一覧と見出しが出たまま（「読み込み中」を出さない）。取り直しが終わると新しい一覧になる', async () => {
    const second = deferred()
    api.respondList = (n) =>
      n === 1 ? Promise.resolve(jsonResponse(conditionList([TOYOTA_PRICE_3500]))) : second.promise
    renderAlertsPage(queryClient)
    await findRows()

    await addCostCondition()

    await waitFor(() => expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(2))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    // 取り直しの途中: 今の一覧と見出しのまま。
    expect(headingElement()).toBeInTheDocument()
    expect(screen.queryAllByRole('listitem')).toHaveLength(1)
    expect(screen.queryByRole('status', { name: '読み込み中' })).not.toBeInTheDocument()

    second.resolve(jsonResponse(conditionList([TOYOTA_PRICE_3500, COST_ALL])))
    await waitForRowCount(2)
  })

  test('補助 要件51・要件43: 足した後の取り直し（GET の2回目）が HTTP 500 で失敗しても、一覧の行・見出し・「条件を足す」は出たままで、失敗の文（条件を取得できませんでした）は出ない', async () => {
    api.respondList = (n) =>
      n === 1 ? Promise.resolve(jsonResponse(conditionList([TOYOTA_PRICE_3500]))) : Promise.resolve(jsonResponse({ error: 'internal_error' }, 500))
    renderAlertsPage(queryClient)
    await findRows()

    await addCostCondition()

    await waitFor(() => expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(2))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await settle()
    expect(screen.queryAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByRole('list').textContent).toContain('3,500円 以上になったら')
    expect(headingElement()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: ADD_BUTTON })).toBeInTheDocument()
    expect(screen.queryByText(FETCH_ERROR)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('5.2・要件44: 足した後の取り直しの最中に1行目を削除しても、止めていた古い応答（削除した行を含む）で、その行が戻らない（一覧の GET は3回）', async () => {
    // 一覧の GET の1回目は2行（7203・3,500円 以上 と 7203・3,000円 以上）。2回目（足した後）は止めておく。
    // 3回目（削除の後に取り直し直す）は削除した行のない一覧。そのあと、止めていた2回目に削除した行を含む一覧を返しても、その行は出ない。
    const second = deferred()
    api.respondList = (n) => {
      if (n === 1) return Promise.resolve(jsonResponse(conditionList([TOYOTA_PRICE_3500, TOYOTA_PRICE_3000])))
      if (n === 2) return second.promise
      return Promise.resolve(jsonResponse(conditionList([TOYOTA_PRICE_3000])))
    }
    renderAlertsPage(queryClient)
    await findRows()
    await addCostCondition()
    await waitFor(() => expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(2))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // 取り直しの最中に、1行目（3,500円）を削除する。
    const dialog = await openDeleteDialog(screen.getAllByRole('listitem')[0])
    fireEvent.click(within(dialog).getByRole('button', { name: '削除する' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await waitForRowCount(1)
    expect(api.callsTo('DELETE', `${ALERT_CONDITIONS_URL}/1`)).toHaveLength(1)
    // 取り直し直す（3回目）。
    await waitFor(() => expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(3))

    // 止めていた2回目の古い応答（削除した行を含む）を返しても、その行は出ない。
    second.resolve(jsonResponse(conditionList([TOYOTA_PRICE_3500, TOYOTA_PRICE_3000])))
    await settle()

    expect(screen.queryAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByRole('list').textContent).not.toContain('3,500円')
    expect(screen.getByRole('list').textContent).toContain('3,000円 以上になったら')
    expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(3)
  })
})
