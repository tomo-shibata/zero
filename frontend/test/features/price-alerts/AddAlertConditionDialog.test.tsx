// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  ALERT_CONDITIONS_URL,
  deferred,
  installAlertsApi,
  installDialogPolyfill,
  jsonResponse,
  renderAlertsPage,
  settle,
  type AlertsApi,
} from './harness'
import { COST_ALL, HELD_STOCKS, conditionList } from './fixtures'

// 仕様: 価格の変動の通知の要件 docs/requirements/price-alerts.md の要件45〜要件51（条件を足すダイアログ）と、
//   成功基準の基準26（単体）・基準48〜基準49（単体。E2E と同じ内容）・基準52（単体）・基準53。基準25・基準51 は E2E（price-alerts.spec.ts）が正で、ここは単体の補助。
// 境界: プラン docs/plans/price-alerts/plan.md 4.6「条件を足すダイアログ」・4.8 の PR③
//   - ダイアログの props は公開しない。AlertConditionsPage を描き、GET /api/alert-conditions を fetch の mock で返し、「条件を足す」で開いて確かめる（5章の冒頭）。
//   - <dialog aria-labelledby=h2「条件を足す」> の中に <form>。欄（要件45 の順）: select「種類」、fieldset（legend「対象」）の radio「全銘柄」「銘柄を選ぶ」と select「銘柄」、
//     fieldset（legend「向き」）の radio（要件2 の表の向き。最高値からのときは fieldset ごとない）、text の input「値」。ボタンは「キャンセル」「足す」。
//   - 値の input は type="text"・inputmode="decimal"・autocomplete="off"。名前は「値」。
//   - 送っている間は「足す」「キャンセル」を押せなくし、Esc でも閉じない（cancel と document の捕捉の keydown の両方を止める）。
//     失敗して押せる状態に戻ったときのフォーカスは ConfirmDialog と同じ条件で戻す（送ったときにフォーカスが「足す」にあり、戻ったときに body・null・「足す」にあるときだけ「足す」に戻す。
//     値の欄の Enter で送ったときは値の欄のまま）。
//   - 閉じた後は、足せたとき・キャンセル・Esc のどれでも「条件を足す」のボタンにフォーカスを戻す。
//   - 誤りの読み上げ: 値の誤り（要件50）は role="alert" で出し、値の input に aria-invalid="true" と、単位と誤りの文を結ぶ aria-describedby。
//     足せなかった文（要件51）も role="alert" で出し、「足す」の aria-describedby に入れる。
//   - 足すのが 400 で断られたとき（invalid・notHeld）は「足せませんでした」。409 の2つは要件51 の文。
//   - 変わる文の読み上げ: 種類の下の注記は、種類の select の aria-describedby。対象の下の注記（要件47・要件49 の「保有している銘柄がありません」を含む）は role="status" の箱に出す。
//     見本（要件48）は aria-live にせず、「足す」の aria-describedby に入れる。
// テスト計画: プラン 5.1 の基準26・基準49・基準52 の単体の行と、5.2 の AddAlertConditionDialog.test.tsx の4つの行（400 の2つ、送っている間・フォーカス、誤りの読み上げ）。
// jsdom は Enter で暗黙の送信をしないので、値の欄の Enter は fireEvent.submit(form) で起こす。fireEvent はフォーカスを動かさないので、act(() => el.focus()) で置く。

const ADD_BUTTON = '条件を足す'
const SUBMIT_ERROR = '足せませんでした'
const DUPLICATE_ERROR = '同じ条件がすでにあります'
const LIMIT_ERROR = '条件は100件までです。いらない条件を削除してから足してください'
const EMPTY_ERROR = '値を入れてください'
const PERCENT_DOWN_ERROR = '0.1 から 99.9 までの数を、小数第1位まで入れてください'
const ALL_NOTE = '全銘柄にすると、あとで買った銘柄にも効きます'
const AMOUNT_NOTE = '金額と価格は銘柄ごとに桁と通貨が違うので、1つの銘柄だけに決めます'
const NO_HELD_NOTE = '保有している銘柄がありません'
const PEAK_NOTE = '最高値は、今の保有が始まった日からの終値の最高値です'

let queryClient: QueryClient
let api: AlertsApi

beforeAll(installDialogPolyfill)

beforeEach(() => {
  queryClient = new QueryClient()
  api = installAlertsApi()
  api.respondList = () => Promise.resolve(jsonResponse(conditionList([], HELD_STOCKS)))
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
})

// ---- 画面の要素 ----
function triggerButton(): HTMLElement {
  return screen.getByRole('button', { name: ADD_BUTTON })
}

/** 「条件を足す」を押して、ダイアログを開いて返す。 */
async function openDialog(): Promise<HTMLElement> {
  renderAlertsPage(queryClient)
  fireEvent.click(await screen.findByRole('button', { name: ADD_BUTTON }))
  return screen.findByRole('dialog', { name: ADD_BUTTON })
}

function kindSelect(dialog: HTMLElement): HTMLSelectElement {
  return within(dialog).getByRole('combobox', { name: '種類' })
}

function stockSelect(dialog: HTMLElement): HTMLSelectElement {
  return within(dialog).getByRole('combobox', { name: '銘柄' })
}

function valueInput(dialog: HTMLElement): HTMLInputElement {
  return within(dialog).getByRole('textbox', { name: '値' })
}

function addButton(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole('button', { name: '足す' })
}

function cancelButton(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole('button', { name: 'キャンセル' })
}

function directionGroup(dialog: HTMLElement): HTMLElement | null {
  return within(dialog).queryByRole('group', { name: '向き' })
}

function radio(dialog: HTMLElement, name: string): HTMLInputElement {
  return within(dialog).getByRole('radio', { name })
}

/** select の選択肢を、表示の文字で選ぶ。 */
function choose(select: HTMLElement, label: string): void {
  const option = within(select).getByRole('option', { name: label }) as HTMLOptionElement
  fireEvent.change(select, { target: { value: option.value } })
}

function selectedLabel(select: HTMLSelectElement): string | null {
  return select.selectedOptions[0]?.textContent ?? null
}

function optionLabels(select: HTMLElement): string[] {
  return within(select).getAllByRole('option').map((o) => o.textContent ?? '')
}

function enterValue(dialog: HTMLElement, value: string): void {
  fireEvent.change(valueInput(dialog), { target: { value } })
}

/** 送った POST /api/alert-conditions の本文（1回目）。 */
function postedBody(): unknown {
  const calls = api.callsTo('POST', ALERT_CONDITIONS_URL)
  expect(calls).toHaveLength(1)
  return JSON.parse(String(calls[0][1]?.body))
}

/** ブラウザの Esc: keydown → cancel → 止められなければ close。止められたか（閉じなかったか）を返す。 */
function pressEscape(dialog: HTMLElement): { keydownPrevented: boolean; cancelPrevented: boolean } {
  const keydown = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  act(() => {
    dialog.dispatchEvent(keydown)
  })
  const cancel = new Event('cancel', { cancelable: true })
  act(() => {
    dialog.dispatchEvent(cancel)
  })
  if (!keydown.defaultPrevented && !cancel.defaultPrevented) {
    act(() => {
      ;(dialog as HTMLDialogElement).close()
    })
  }
  return { keydownPrevented: keydown.defaultPrevented, cancelPrevented: cancel.defaultPrevented }
}

describe('開いたとき（基準48。要件45〜要件48）', () => {
  test('基準48: 見出し「条件を足す」、種類「取得価格から」、対象「全銘柄」、銘柄の選択は「6758 ソニーグループ」で選べない状態、選択肢は6758・7203・AAPL の順、向き「下がった」、値は空で単位「%」、注記と見本', async () => {
    const dialog = await openDialog()

    expect(within(dialog).getByRole('heading', { name: ADD_BUTTON })).toBeInTheDocument()
    expect(selectedLabel(kindSelect(dialog))).toBe('取得価格から')
    expect(radio(dialog, '全銘柄')).toBeChecked()
    expect(radio(dialog, '銘柄を選ぶ')).not.toBeChecked()
    expect(selectedLabel(stockSelect(dialog))).toBe('6758 ソニーグループ')
    expect(stockSelect(dialog)).toBeDisabled()
    expect(optionLabels(stockSelect(dialog))).toEqual(['6758 ソニーグループ', '7203 トヨタ自動車', 'AAPL Apple'])
    expect(within(directionGroup(dialog)!).getByRole('radio', { name: '下がった' })).toBeChecked()
    expect(radio(dialog, '上がった')).not.toBeChecked()
    expect(valueInput(dialog)).toHaveValue('')
    expect(within(dialog).getByText('%', { exact: true })).toBeInTheDocument()
    expect(within(within(dialog).getByRole('status')).getByText(ALL_NOTE)).toBeInTheDocument()
    expect(addButton(dialog)).toHaveAccessibleDescription(/全銘柄で終値が、取得価格から □% 以上 下がったら通知します/)
    expect(addButton(dialog)).toBeEnabled()
    expect(cancelButton(dialog)).toBeEnabled()
  })

  test('4.6: 値の input は type="text"・inputmode="decimal"・autocomplete="off"。種類の選択肢は5つで、含み損益の金額と決めた価格に「（1つの銘柄だけ）」が付く', async () => {
    const dialog = await openDialog()

    const input = valueInput(dialog)
    expect(input).toHaveAttribute('type', 'text')
    expect(input).toHaveAttribute('inputmode', 'decimal')
    expect(input).toHaveAttribute('autocomplete', 'off')
    expect([...optionLabels(kindSelect(dialog))].sort()).toEqual(
      ['取得価格から', '最高値から', '前の取引日から', '含み損益の金額（1つの銘柄だけ）', '決めた価格（1つの銘柄だけ）'].sort(),
    )
  })

  test('要件45: 欄は、種類・対象・向き・値の順で、最後に「キャンセル」「足す」のボタンが並ぶ', async () => {
    const dialog = await openDialog()

    const form = dialog.querySelector('form')
    expect(form).not.toBeNull()
    const order = [kindSelect(dialog), radio(dialog, '全銘柄'), radio(dialog, '下がった'), valueInput(dialog), cancelButton(dialog), addButton(dialog)]
    for (let i = 1; i < order.length; i++) {
      expect(
        order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
        `欄 ${i} は欄 ${i - 1} の後ろにある`,
      ).toBeTruthy()
    }
    expect(addButton(dialog)).toHaveAttribute('type', 'submit')
    expect(cancelButton(dialog)).toHaveAttribute('type', 'button')
  })
})

describe('種類・対象・向きの切り替え（基準49。要件46・要件47）', () => {
  test('基準49: 種類で「決めた価格（1つの銘柄だけ）」を選ぶと、「全銘柄」は選べず、「銘柄を選ぶ」が選ばれ、向きは「以上」、単位は「円」、注記が出る。AAPL と 200 で単位は「ドル」、見本が変わる', async () => {
    const dialog = await openDialog()

    choose(kindSelect(dialog), '決めた価格（1つの銘柄だけ）')

    expect(radio(dialog, '全銘柄')).toBeDisabled()
    expect(radio(dialog, '銘柄を選ぶ')).toBeChecked()
    expect(stockSelect(dialog)).toBeEnabled()
    expect(within(directionGroup(dialog)!).getByRole('radio', { name: '以上' })).toBeChecked()
    expect(radio(dialog, '以下')).not.toBeChecked()
    expect(within(dialog).getByText('円', { exact: true })).toBeInTheDocument()
    expect(within(within(dialog).getByRole('status')).getByText(AMOUNT_NOTE)).toBeInTheDocument()

    choose(stockSelect(dialog), 'AAPL Apple')
    enterValue(dialog, '200')

    expect(within(dialog).getByText('ドル', { exact: true })).toBeInTheDocument()
    expect(addButton(dialog)).toHaveAccessibleDescription(/AAPL Apple の終値が 200ドル 以上になったら通知します/)
  })

  test('基準49: 種類で「最高値から」を選ぶと、向きの欄はなく、「最高値は、今の保有が始まった日からの終値の最高値です」が種類の説明になり、「全銘柄」を選べる', async () => {
    const dialog = await openDialog()
    choose(kindSelect(dialog), '決めた価格（1つの銘柄だけ）')

    choose(kindSelect(dialog), '最高値から')

    expect(directionGroup(dialog)).toBeNull()
    expect(within(dialog).getByText(PEAK_NOTE)).toBeInTheDocument()
    expect(kindSelect(dialog)).toHaveAccessibleDescription(new RegExp(PEAK_NOTE))
    expect(radio(dialog, '全銘柄')).toBeEnabled()
    expect(within(dialog).getByText('%', { exact: true })).toBeInTheDocument()
  })

  test('要件47: 最高値から以外の種類では、種類の下の最高値の注記は出ない', async () => {
    const dialog = await openDialog()

    expect(within(dialog).queryByText(PEAK_NOTE)).not.toBeInTheDocument()
    choose(kindSelect(dialog), '前の取引日から')
    expect(within(dialog).queryByText(PEAK_NOTE)).not.toBeInTheDocument()
  })

  test('要件2・要件46: 向きの選択肢は、取得価格からと前の取引日からで「上がった」「下がった」（前の取引日からは「動いた（上がっても下がっても）」も）、含み損益の金額で「含み損」「含み益」。種類を変えると向きは最初に戻り、値は残る', async () => {
    const dialog = await openDialog()
    enterValue(dialog, '5')

    choose(kindSelect(dialog), '前の取引日から')
    expect(radio(dialog, '動いた（上がっても下がっても）')).toBeInTheDocument()
    fireEvent.click(radio(dialog, '動いた（上がっても下がっても）'))
    expect(radio(dialog, '動いた（上がっても下がっても）')).toBeChecked()

    choose(kindSelect(dialog), '含み損益の金額（1つの銘柄だけ）')

    expect(within(directionGroup(dialog)!).getByRole('radio', { name: '含み損' })).toBeChecked()
    expect(radio(dialog, '含み益')).not.toBeChecked()
    expect(valueInput(dialog)).toHaveValue('5')

    choose(kindSelect(dialog), '取得価格から')

    expect(within(directionGroup(dialog)!).getByRole('radio', { name: '下がった' })).toBeChecked()
    expect(valueInput(dialog)).toHaveValue('5')
    // 金額の種類から % の種類に戻しても、対象は「銘柄を選ぶ」のまま（5.2）。
    expect(radio(dialog, '銘柄を選ぶ')).toBeChecked()
  })

  test('要件2・要件46: 取得価格からの向きのラジオは「上がった」「下がった」の順（要件2 の表の順）で、「下がった」が選ばれている。前の取引日からは「上がった」「下がった」「動いた」の順で、「下がった」が選ばれている', async () => {
    const dialog = await openDialog()
    const radiosOf = () =>
      within(directionGroup(dialog)!)
        .getAllByRole('radio')
        .map((r) => ({ label: (r as HTMLInputElement).labels?.[0]?.textContent ?? '', checked: (r as HTMLInputElement).checked }))

    expect(radiosOf()).toEqual([
      { label: '上がった', checked: false },
      { label: '下がった', checked: true },
    ])

    choose(kindSelect(dialog), '前の取引日から')

    expect(radiosOf()).toEqual([
      { label: '上がった', checked: false },
      { label: '下がった', checked: true },
      { label: '動いた（上がっても下がっても）', checked: false },
    ])
  })

  test('要件48: 見本は入力に合わせてすぐ変わる（値・向き・対象・種類）', async () => {
    const dialog = await openDialog()
    const preview = () => addButton(dialog)

    enterValue(dialog, '20')
    expect(preview()).toHaveAccessibleDescription(/全銘柄で終値が、取得価格から 20% 以上 下がったら通知します/)

    fireEvent.click(radio(dialog, '上がった'))
    expect(preview()).toHaveAccessibleDescription(/取得価格から 20% 以上 上がったら通知します/)

    fireEvent.click(radio(dialog, '銘柄を選ぶ'))
    choose(stockSelect(dialog), '7203 トヨタ自動車')
    expect(preview()).toHaveAccessibleDescription(/7203 トヨタ自動車 の終値が、取得価格から 20% 以上 上がったら通知します/)

    choose(kindSelect(dialog), '含み損益の金額（1つの銘柄だけ）')
    enterValue(dialog, '100,000')
    expect(preview()).toHaveAccessibleDescription(/7203 トヨタ自動車 の含み損が 100,000円 以上になったら通知します/)
  })

  test('要件48: 見本は aria-live にしない（1文字ごとに読まれないように。見本を含む要素に aria-live・role="status" がない）', async () => {
    const dialog = await openDialog()

    // 見本の文を含む要素と、その祖先（ダイアログまで）に aria-live も role="status"・"alert" もない。
    const sample = within(dialog).getByText(/全銘柄で終値が、取得価格から □% 以上 下がったら通知します/)
    for (let el: HTMLElement | null = sample; el !== null && el !== dialog; el = el.parentElement) {
      expect(el.getAttribute('aria-live'), `${el.tagName} の aria-live`).toBeNull()
      expect(el.getAttribute('role') ?? '', `${el.tagName} の role`).not.toMatch(/status|alert|log/)
    }
  })
})

describe('保有している銘柄が0件のとき（基準53。要件49）', () => {
  beforeEach(() => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([], [])))
  })

  test('基準53: 「銘柄を選ぶ」は選べない。種類で「含み損益の金額（1つの銘柄だけ）」を選ぶと「足す」は押せず、「保有している銘柄がありません」が出る', async () => {
    const dialog = await openDialog()

    expect(radio(dialog, '銘柄を選ぶ')).toBeDisabled()
    expect(radio(dialog, '全銘柄')).toBeChecked()
    expect(addButton(dialog)).toBeEnabled()

    choose(kindSelect(dialog), '含み損益の金額（1つの銘柄だけ）')

    expect(addButton(dialog)).toBeDisabled()
    expect(within(within(dialog).getByRole('status')).getByText(NO_HELD_NOTE)).toBeInTheDocument()
  })

  test('要件49: 決めた価格でも「足す」は押せない。% の種類に戻せば（全銘柄の条件）足せる', async () => {
    const dialog = await openDialog()

    choose(kindSelect(dialog), '決めた価格（1つの銘柄だけ）')
    expect(addButton(dialog)).toBeDisabled()

    choose(kindSelect(dialog), '取得価格から')
    expect(radio(dialog, '全銘柄')).toBeChecked()
    enterValue(dialog, '20')
    expect(addButton(dialog)).toBeEnabled()
  })
})

describe('値の確かめ（基準51。要件50）と読み上げ（5.2）', () => {
  test('基準51: 値が空のまま「足す」を押すと、「値を入れてください」が出て、足されない。値の誤りは role="alert"、値の欄は aria-invalid="true" で、説明に誤りの文が入る', async () => {
    const dialog = await openDialog()

    fireEvent.click(addButton(dialog))

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent(EMPTY_ERROR)
    expect(valueInput(dialog)).toHaveAttribute('aria-invalid', 'true')
    expect(valueInput(dialog)).toHaveAccessibleDescription(new RegExp(EMPTY_ERROR))
    expect(api.callsTo('POST', ALERT_CONDITIONS_URL)).toHaveLength(0)
    expect(screen.getByRole('dialog', { name: ADD_BUTTON })).toBeInTheDocument()
  })

  test('基準51: 値に 100（下がったの % の範囲外）を入れて「足す」を押すと、「0.1 から 99.9 までの数を、小数第1位まで入れてください」が出て、足されない', async () => {
    const dialog = await openDialog()
    enterValue(dialog, '100')

    fireEvent.click(addButton(dialog))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(PERCENT_DOWN_ERROR)
    expect(valueInput(dialog)).toHaveAttribute('aria-invalid', 'true')
    expect(api.callsTo('POST', ALERT_CONDITIONS_URL)).toHaveLength(0)
  })

  test('要件50: 種類・向き・通貨ごとの誤りの文言（上がった「0.1 から 1,000 まで」、円の金額、ドルの金額、円の価格、ドルの価格）', async () => {
    const dialog = await openDialog()
    const submitWith = async (value: string): Promise<string> => {
      enterValue(dialog, value)
      fireEvent.click(addButton(dialog))
      return (await within(dialog).findByRole('alert')).textContent ?? ''
    }

    fireEvent.click(radio(dialog, '上がった'))
    expect(await submitWith('1000.1')).toBe('0.1 から 1,000 までの数を、小数第1位まで入れてください')

    choose(kindSelect(dialog), '含み損益の金額（1つの銘柄だけ）')
    choose(stockSelect(dialog), '7203 トヨタ自動車')
    expect(await submitWith('1.5')).toBe('1 から 1,000,000,000 までの整数を入れてください')
    choose(stockSelect(dialog), 'AAPL Apple')
    expect(await submitWith('0.001')).toBe('0.01 から 10,000,000 までの数を、小数第2位まで入れてください')

    choose(kindSelect(dialog), '決めた価格（1つの銘柄だけ）')
    expect(await submitWith('100,000,000')).toBe('0.01 から 99,999,999.99 までの数を、小数第2位まで入れてください')
    choose(stockSelect(dialog), '7203 トヨタ自動車')
    expect(await submitWith('3,000.25')).toBe('0.1 から 99,999,999.9 までの数を、小数第1位まで入れてください')
    expect(api.callsTo('POST', ALERT_CONDITIONS_URL)).toHaveLength(0)
  })
})

describe('入力を変えたら前の誤りの文を消す（5.2。読み上げ）', () => {
  const changes: { name: string; before?: (dialog: HTMLElement) => void; change: (dialog: HTMLElement) => void }[] = [
    { name: '値', change: (d) => enterValue(d, '20') },
    { name: '向き', change: (d) => fireEvent.click(radio(d, '上がった')) },
    { name: '種類', change: (d) => choose(kindSelect(d), '前の取引日から') },
    { name: '対象', change: (d) => fireEvent.click(radio(d, '銘柄を選ぶ')) },
    {
      name: '銘柄',
      before: (d) => fireEvent.click(radio(d, '銘柄を選ぶ')),
      change: (d) => choose(stockSelect(d), '7203 トヨタ自動車'),
    },
  ]

  test.each(changes)('値の誤り: 下がったで 100 を入れて「足す」で誤りの文が出た後、$name を変えると、誤りの文がなくなり、値の欄の aria-invalid は true でない', async ({ before, change }) => {
    const dialog = await openDialog()
    before?.(dialog)
    enterValue(dialog, '100')
    fireEvent.click(addButton(dialog))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(PERCENT_DOWN_ERROR)
    expect(valueInput(dialog)).toHaveAttribute('aria-invalid', 'true')

    change(dialog)

    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    expect(within(dialog).queryByText(PERCENT_DOWN_ERROR)).not.toBeInTheDocument()
    expect(valueInput(dialog)).not.toHaveAttribute('aria-invalid', 'true')
    expect(valueInput(dialog)).not.toHaveAccessibleDescription(new RegExp(PERCENT_DOWN_ERROR))
  })

  test.each([
    { name: '409 duplicate_condition', status: 409, code: 'duplicate_condition', message: DUPLICATE_ERROR },
    { name: '409 condition_limit_reached', status: 409, code: 'condition_limit_reached', message: LIMIT_ERROR },
    { name: '500 internal_error', status: 500, code: 'internal_error', message: SUBMIT_ERROR },
  ])('足せなかった文: $name で文が出た後、値を変えると、文がなくなる（「足す」の説明からも消える）', async ({ status, code, message }) => {
    api.respondPost = () => Promise.resolve(jsonResponse({ error: code }, status))
    const dialog = await openDialog()
    enterValue(dialog, '20')
    fireEvent.click(addButton(dialog))
    expect(await within(dialog).findByText(message)).toBeInTheDocument()

    enterValue(dialog, '25')

    expect(within(dialog).queryByText(message)).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    expect(addButton(dialog)).not.toHaveAccessibleDescription(new RegExp(message))
  })

  test('送っている間（POST の応答待ち）に値を打っても、「足す」は押せないままで、成功したらダイアログが閉じる（送っている間は、足せなかった文を消す処理を呼ばない）', async () => {
    const response = deferred()
    api.respondPost = () => response.promise
    const dialog = await openDialog()
    enterValue(dialog, '20')
    fireEvent.click(addButton(dialog))
    await waitFor(() => expect(addButton(dialog)).toBeDisabled())

    enterValue(dialog, '30')

    expect(addButton(dialog)).toBeDisabled()
    expect(cancelButton(dialog)).toBeDisabled()
    response.resolve(jsonResponse({ id: '99' }, 201))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(postedBody()).toMatchObject({ kind: 'cost', threshold: '20' })
  })
})

describe('足す（基準51。要件51）', () => {
  test('基準51: 値を 20 にして「足す」を押すと、POST /api/alert-conditions に全銘柄・取得価格から・下がった・20 が送られ、ダイアログが閉じて、一覧を取り直す（GET の2回目）。フォーカスは「条件を足す」に戻る', async () => {
    const dialog = await openDialog()
    enterValue(dialog, '20')

    fireEvent.click(addButton(dialog))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(postedBody()).toEqual({ kind: 'cost', scope: 'all', stockCode: null, direction: 'down', threshold: '20' })
    await waitFor(() => expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(2))
    await waitFor(() => expect(triggerButton()).toHaveFocus())
  })

  test('要件50: 値のカンマは取り除いて送る（決めた価格・7203・以下・3,000.5 → "3000.5"）。銘柄を選ぶと stockCode は銘柄コード', async () => {
    const dialog = await openDialog()
    choose(kindSelect(dialog), '決めた価格（1つの銘柄だけ）')
    choose(stockSelect(dialog), '7203 トヨタ自動車')
    fireEvent.click(radio(dialog, '以下'))
    enterValue(dialog, '3,000.5')

    fireEvent.click(addButton(dialog))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(postedBody()).toEqual({ kind: 'price', scope: 'stock', stockCode: '7203', direction: 'below', threshold: '3000.5' })
  })

  test('最高値からは、向きの欄がなくても direction は down で送る', async () => {
    const dialog = await openDialog()
    choose(kindSelect(dialog), '最高値から')
    enterValue(dialog, '15')

    fireEvent.click(addButton(dialog))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(postedBody()).toEqual({ kind: 'peak', scope: 'all', stockCode: null, direction: 'down', threshold: '15' })
  })

  test('基準25（単体の補助）: 同じ条件（409 duplicate_condition）なら、ボタンの上に「同じ条件がすでにあります」が出て、ダイアログは開いたまま', async () => {
    api.respondList = () => Promise.resolve(jsonResponse(conditionList([COST_ALL], HELD_STOCKS)))
    api.respondPost = () => Promise.resolve(jsonResponse({ error: 'duplicate_condition' }, 409))
    const dialog = await openDialog()
    enterValue(dialog, '20')

    fireEvent.click(addButton(dialog))

    expect(await within(dialog).findByText(DUPLICATE_ERROR)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: ADD_BUTTON })).toBeInTheDocument()
    expect(within(dialog).getByRole('alert')).toHaveTextContent(DUPLICATE_ERROR)
    expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(1)
  })

  test('基準26: 409 condition_limit_reached で「条件は100件までです。いらない条件を削除してから足してください」が出て、ダイアログは開いたまま', async () => {
    api.respondPost = () => Promise.resolve(jsonResponse({ error: 'condition_limit_reached' }, 409))
    const dialog = await openDialog()
    enterValue(dialog, '20')

    fireEvent.click(addButton(dialog))

    expect(await within(dialog).findByText(LIMIT_ERROR)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: ADD_BUTTON })).toBeInTheDocument()
  })

  test.each([
    { name: '400 invalid_condition', status: 400, code: 'invalid_condition' },
    { name: '500 internal_error', status: 500, code: 'internal_error' },
  ])('基準52・5.2: POST が $name で断られると、「足せませんでした」が出て、ダイアログは開いたまま（一覧は取り直さない）', async ({ status, code }) => {
    api.respondPost = () => Promise.resolve(jsonResponse({ error: code }, status))
    const dialog = await openDialog()
    enterValue(dialog, '20')

    fireEvent.click(addButton(dialog))

    expect(await within(dialog).findByText(SUBMIT_ERROR)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: ADD_BUTTON })).toBeInTheDocument()
    expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(1)
  })

  test('基準52・5.2: POST が 400 stock_not_held（別のタブで売り切ったときなど）で断られると、「足せませんでした」が出て、ダイアログは開いたまま、銘柄の選択肢を取り直すために一覧の GET をもう一度呼ぶ', async () => {
    api.respondPost = () => Promise.resolve(jsonResponse({ error: 'stock_not_held' }, 400))
    const dialog = await openDialog()
    enterValue(dialog, '20')

    fireEvent.click(addButton(dialog))

    expect(await within(dialog).findByText(SUBMIT_ERROR)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: ADD_BUTTON })).toBeInTheDocument()
    await waitFor(() => expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(2))
  })

  test('補助 stock_not_held: 取り直した保有に、選んでいた銘柄（7203）がなくなっていたら、選択は先頭の銘柄（6758）になり、見本の銘柄コードも変わる。「足せませんでした」は消えず、そのまま足すと 6758 で送る', async () => {
    const withoutToyota = HELD_STOCKS.filter((s) => s.code !== '7203')
    api.respondList = (n) => Promise.resolve(jsonResponse(conditionList([], n === 1 ? HELD_STOCKS : withoutToyota)))
    api.respondPost = () => Promise.resolve(jsonResponse({ error: 'stock_not_held' }, 400))
    const dialog = await openDialog()
    choose(kindSelect(dialog), '決めた価格（1つの銘柄だけ）')
    choose(stockSelect(dialog), '7203 トヨタ自動車')
    enterValue(dialog, '3,000')
    expect(addButton(dialog)).toHaveAccessibleDescription(/7203 トヨタ自動車 の終値が 3,000円 以上になったら通知します/)

    fireEvent.click(addButton(dialog))

    expect(await within(dialog).findByText(SUBMIT_ERROR)).toBeInTheDocument()
    await waitFor(() => expect(optionLabels(stockSelect(dialog))).toEqual(['6758 ソニーグループ', 'AAPL Apple']))
    expect(selectedLabel(stockSelect(dialog))).toBe('6758 ソニーグループ')
    await waitFor(() => expect(addButton(dialog)).toHaveAccessibleDescription(/6758 ソニーグループ の終値が 3,000円 以上になったら通知します/))
    expect(within(dialog).getByText(SUBMIT_ERROR)).toBeInTheDocument()
    expect(addButton(dialog)).toBeEnabled()
    fireEvent.click(addButton(dialog))
    await waitFor(() => expect(api.callsTo('POST', ALERT_CONDITIONS_URL)).toHaveLength(2))
    expect(JSON.parse(String(api.callsTo('POST', ALERT_CONDITIONS_URL)[1][1]?.body))).toMatchObject({ kind: 'price', scope: 'stock', stockCode: '6758' })
  })

  test('補助 stock_not_held: 取り直した保有に、選んでいた銘柄（AAPL）がまだあれば、選択はそのまま（AAPL）', async () => {
    const withoutToyota = HELD_STOCKS.filter((s) => s.code !== '7203')
    api.respondList = (n) => Promise.resolve(jsonResponse(conditionList([], n === 1 ? HELD_STOCKS : withoutToyota)))
    api.respondPost = () => Promise.resolve(jsonResponse({ error: 'stock_not_held' }, 400))
    const dialog = await openDialog()
    choose(kindSelect(dialog), '決めた価格（1つの銘柄だけ）')
    choose(stockSelect(dialog), 'AAPL Apple')
    enterValue(dialog, '200')

    fireEvent.click(addButton(dialog))

    expect(await within(dialog).findByText(SUBMIT_ERROR)).toBeInTheDocument()
    await waitFor(() => expect(optionLabels(stockSelect(dialog))).toEqual(['6758 ソニーグループ', 'AAPL Apple']))
    expect(selectedLabel(stockSelect(dialog))).toBe('AAPL Apple')
    expect(addButton(dialog)).toHaveAccessibleDescription(/AAPL Apple の終値が 200ドル 以上になったら通知します/)
  })

  test('補助 stock_not_held（ステップ6 の2ラウンド目）: 断られた後の一覧の取り直しが 500 でも、ダイアログ・「足せませんでした」・銘柄の選択肢は残り、一覧の失敗の文は出ない', async () => {
    api.respondList = (n) =>
      Promise.resolve(n === 1 ? jsonResponse(conditionList([], HELD_STOCKS)) : jsonResponse({ error: 'internal_error' }, 500))
    api.respondPost = () => Promise.resolve(jsonResponse({ error: 'stock_not_held' }, 400))
    const dialog = await openDialog()
    choose(kindSelect(dialog), '決めた価格（1つの銘柄だけ）')
    choose(stockSelect(dialog), '7203 トヨタ自動車')
    enterValue(dialog, '3,000')

    fireEvent.click(addButton(dialog))

    expect(await within(dialog).findByText(SUBMIT_ERROR)).toBeInTheDocument()
    await waitFor(() => expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(2))
    await settle()
    expect(screen.getByRole('dialog', { name: ADD_BUTTON })).toBeInTheDocument()
    expect(within(dialog).getByText(SUBMIT_ERROR)).toBeInTheDocument()
    expect(optionLabels(stockSelect(dialog))).toEqual(['6758 ソニーグループ', '7203 トヨタ自動車', 'AAPL Apple'])
    expect(selectedLabel(stockSelect(dialog))).toBe('7203 トヨタ自動車')
    expect(screen.queryByText('条件を取得できませんでした。時間をおいて開き直してください。')).not.toBeInTheDocument()
  })

  test('基準52: POST が通信の失敗（reject）のとき、「足せませんでした」が出る。「キャンセル」を押すとダイアログが閉じ、条件は0件のまま（0件の文が出る）', async () => {
    api.respondPost = () => Promise.reject(new TypeError('Failed to fetch'))
    const dialog = await openDialog()
    enterValue(dialog, '20')

    fireEvent.click(addButton(dialog))
    expect(await within(dialog).findByText(SUBMIT_ERROR)).toBeInTheDocument()
    fireEvent.click(cancelButton(dialog))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('条件はまだありません。')).toBeInTheDocument()
    expect(api.callsTo('POST', ALERT_CONDITIONS_URL)).toHaveLength(1)
  })

  test('5.2: 足せなかった文は role="alert" で出て、「足す」の説明（aria-describedby）に入る', async () => {
    api.respondPost = () => Promise.resolve(jsonResponse({ error: 'internal_error' }, 500))
    const dialog = await openDialog()
    enterValue(dialog, '20')

    fireEvent.click(addButton(dialog))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(SUBMIT_ERROR)
    await waitFor(() => expect(addButton(dialog)).toHaveAccessibleDescription(new RegExp(SUBMIT_ERROR)))
  })
})

describe('送っている間とフォーカス（5.2。4.6）', () => {
  test('送っている間（POST の応答を返さない）は「足す」「キャンセル」が押せず、Esc（keydown と cancel）でも閉じない', async () => {
    api.respondPost = () => new Promise<Response>(() => {})
    const dialog = await openDialog()
    enterValue(dialog, '20')

    fireEvent.click(addButton(dialog))
    await waitFor(() => expect(addButton(dialog)).toBeDisabled())

    expect(cancelButton(dialog)).toBeDisabled()
    expect(pressEscape(dialog)).toEqual({ keydownPrevented: true, cancelPrevented: true })
    expect(screen.getByRole('dialog', { name: ADD_BUTTON })).toHaveAttribute('open')
    pressEscape(dialog)
    expect(screen.getByRole('dialog', { name: ADD_BUTTON })).toHaveAttribute('open')
    expect(api.callsTo('POST', ALERT_CONDITIONS_URL)).toHaveLength(1)
  })

  test('送っていないときの Esc は止めず、閉じて、フォーカスが「条件を足す」に戻る', async () => {
    const dialog = await openDialog()

    expect(pressEscape(dialog)).toEqual({ keydownPrevented: false, cancelPrevented: false })

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(triggerButton()).toHaveFocus())
    expect(api.callsTo('POST', ALERT_CONDITIONS_URL)).toHaveLength(0)
  })

  test('「キャンセル」で閉じても、フォーカスが「条件を足す」に戻る（何も送らず、一覧も取り直さない）', async () => {
    const dialog = await openDialog()

    fireEvent.click(cancelButton(dialog))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(triggerButton()).toHaveFocus())
    expect(api.callsTo('POST', ALERT_CONDITIONS_URL)).toHaveLength(0)
    expect(api.callsTo('GET', ALERT_CONDITIONS_URL)).toHaveLength(1)
  })

  test('値の欄にフォーカスを置いて form を送ると（値の欄の Enter）足せる', async () => {
    const dialog = await openDialog()
    enterValue(dialog, '20')
    act(() => valueInput(dialog).focus())

    fireEvent.submit(valueInput(dialog).closest('form')!)

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(postedBody()).toMatchObject({ kind: 'cost', threshold: '20' })
  })

  test('値の欄にフォーカスを置いて form を送って失敗したら、フォーカスは値の欄のまま（「足す」に引き戻さない）', async () => {
    const response = deferred()
    api.respondPost = () => response.promise
    const dialog = await openDialog()
    enterValue(dialog, '20')
    act(() => valueInput(dialog).focus())

    fireEvent.submit(valueInput(dialog).closest('form')!)
    await waitFor(() => expect(addButton(dialog)).toBeDisabled())
    response.resolve(jsonResponse({ error: 'internal_error' }, 500))

    expect(await within(dialog).findByText(SUBMIT_ERROR)).toBeInTheDocument()
    await waitFor(() => expect(addButton(dialog)).toBeEnabled())
    expect(valueInput(dialog)).toHaveFocus()
  })

  test('「足す」にフォーカスを置いて押し、送っている間にブラウザの動き（押せなくしたボタンからフォーカスが外れる）をまねて外し、失敗して押せる状態に戻ると、フォーカスが「足す」に戻る', async () => {
    const response = deferred()
    api.respondPost = () => response.promise
    const dialog = await openDialog()
    enterValue(dialog, '20')
    // fireEvent はフォーカスを動かさず、テストの showModal の代わりの関数も最初の欄にフォーカスしないので、「足す」にフォーカスを置いてから押す。
    act(() => addButton(dialog).focus())

    fireEvent.click(addButton(dialog))
    await waitFor(() => expect(addButton(dialog)).toBeDisabled())
    // jsdom は disabled にしてもフォーカスを外さないので、ブラウザと同じく外す。
    act(() => (document.activeElement as HTMLElement).blur())
    expect(document.activeElement).toBe(document.body)
    response.resolve(jsonResponse({ error: 'internal_error' }, 500))

    expect(await within(dialog).findByText(SUBMIT_ERROR)).toBeInTheDocument()
    await waitFor(() => expect(addButton(dialog)).toBeEnabled())
    expect(addButton(dialog)).toHaveFocus()
  })

  test('「足す」を押して失敗した後、送っている間にほかの欄（種類）へフォーカスを移していたら、「足す」に引き戻さない', async () => {
    const response = deferred()
    api.respondPost = () => response.promise
    const dialog = await openDialog()
    enterValue(dialog, '20')
    act(() => addButton(dialog).focus())

    fireEvent.click(addButton(dialog))
    await waitFor(() => expect(addButton(dialog)).toBeDisabled())
    act(() => kindSelect(dialog).focus())
    response.resolve(jsonResponse({ error: 'internal_error' }, 500))

    expect(await within(dialog).findByText(SUBMIT_ERROR)).toBeInTheDocument()
    await waitFor(() => expect(addButton(dialog)).toBeEnabled())
    expect(kindSelect(dialog)).toHaveFocus()
    expect(addButton(dialog)).not.toHaveFocus()
  })
})
