// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { ConfirmDialog } from '../../../src/shared/ui/ConfirmDialog'

// 仕様: 価格の変動の通知の要件 docs/requirements/price-alerts.md の要件44（条件の削除の確認。ダイアログに「この条件を削除しますか？」、その下に
//   「<対象>・<条件の文>」と「この条件で出た通知は、通知のリストに残ります。」、「キャンセル」「削除する」。値段の更新の要件13 のボタンと同じ文言）。
// 境界: プラン docs/plans/price-alerts/plan.md 4.7「変える既存のもの」の shared/ui/ConfirmDialog.tsx と 4.8 の PR③
//   - details?: string[]  確認の文（message）の下に1行ずつ出す。行は1つの要素で包み、<dialog> の aria-describedby にする（開いたときに、どの条件を消すのかも読まれる）。
//     渡さなければ要素も aria-describedby もなく、今と同じ。
//   - 実行中（pending）の Esc を止める2つの effect を shared/ui/useBlockEscapeWhile.ts に出して使う（動きは変えない）。
//     useBlockEscapeWhile(dialogRef, blocked): blocked の間、cancel と document の捕捉の keydown の Esc を止める。
// テスト計画: プラン 5.2 の frontend/test/shared/ui/ConfirmDialog.test.tsx（新しく作る）の行
//   「details の行が確認の文の下に出て、ダイアログの説明（toHaveAccessibleDescription）になる。渡さなければ説明がなく、今と同じ。
//    実行中は Esc で閉じない（useBlockEscapeWhile に出した後も動きが変わらない）」。
// jsdom には <dialog> の showModal・close がないので、ブラウザと同じ動き（open 属性・close イベント）の代用を差し込む（DeleteManagedAccountDialog.test.tsx と同じ）。
//   Esc は、ブラウザなら cancel イベント → 止められなければ close。jsdom は Esc で cancel を出さないので、cancel イベントを起こして確かめる。

const MESSAGE = 'この条件を削除しますか？'
const DETAIL_TARGET = '全銘柄・取得価格から 20% 以上 下がったら'
const DETAIL_NOTE = 'この条件で出た通知は、通知のリストに残ります。'
/** 説明（aria-describedby）に、details の2行がこの順で入る（行の間の空白の入り方は問わない）。 */
const DETAILS_DESCRIPTION = /全銘柄・取得価格から 20% 以上 下がったら\s*この条件で出た通知は、通知のリストに残ります。/

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  cleanup()
})

function renderDialog(props: Partial<ComponentProps<typeof ConfirmDialog>> = {}) {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()
  const result = render(<ConfirmDialog message={MESSAGE} confirmLabel="削除する" onConfirm={onConfirm} onCancel={onCancel} {...props} />)
  return { ...result, onConfirm, onCancel }
}

/** Esc キーを、ブラウザと同じ順（keydown → cancel → 止められなければ close）で押す。cancel を止められたか（＝閉じなかったか）と、keydown を止められたかを返す。 */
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

describe('details（要件44）', () => {
  test('details の行が、確認の文の下に1行ずつ出て、ダイアログの説明（aria-describedby）になる', async () => {
    renderDialog({ details: [DETAIL_TARGET, DETAIL_NOTE] })

    const dialog = await screen.findByRole('alertdialog', { name: MESSAGE })

    expect(screen.getByText(DETAIL_TARGET)).toBeInTheDocument()
    expect(screen.getByText(DETAIL_NOTE)).toBeInTheDocument()
    expect(dialog).toHaveAccessibleDescription(DETAILS_DESCRIPTION)
    // 確認の文が先、details の行が後（上から読んだ順）。
    const text = dialog.textContent ?? ''
    expect(text.indexOf(MESSAGE)).toBeLessThan(text.indexOf(DETAIL_TARGET))
    expect(text.indexOf(DETAIL_TARGET)).toBeLessThan(text.indexOf(DETAIL_NOTE))
    // details の行は、確認の文の名前（ダイアログの名前）には入らない。
    expect(dialog).toHaveAccessibleName(MESSAGE)
  })

  test('details を渡さなければ、説明の要素も aria-describedby もなく、今と同じ（説明は空）', async () => {
    renderDialog()

    const dialog = await screen.findByRole('alertdialog', { name: MESSAGE })

    expect(dialog).not.toHaveAttribute('aria-describedby')
    expect(dialog).toHaveAccessibleDescription('')
  })

  test('details が空の配列でも、aria-describedby の参照先がない（説明は空）', async () => {
    renderDialog({ details: [] })

    const dialog = await screen.findByRole('alertdialog', { name: MESSAGE })

    expect(dialog).toHaveAccessibleDescription('')
  })

  test('details があっても、「キャンセル」「削除する」のボタンが今のとおりに並び、押すと onCancel・onConfirm が呼ばれる', async () => {
    const { onConfirm, onCancel } = renderDialog({ details: [DETAIL_TARGET, DETAIL_NOTE] })
    await screen.findByRole('alertdialog', { name: MESSAGE })

    fireEvent.click(screen.getByRole('button', { name: '削除する' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }))

    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('実行中（pending）の Esc（useBlockEscapeWhile に出した後も動きは変わらない）', () => {
  test('実行中は、Esc の keydown と cancel のどちらも止められ、ダイアログは閉じず、ボタンは押せない', async () => {
    const { onCancel } = renderDialog({ pending: true })
    const dialog = await screen.findByRole('alertdialog', { name: MESSAGE })

    const result = pressEscape(dialog)

    expect(result).toEqual({ keydownPrevented: true, cancelPrevented: true })
    expect(dialog).toHaveAttribute('open')
    expect(onCancel).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'キャンセル' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '削除する' })).toBeDisabled()
  })

  test('実行中に Esc を続けて押しても閉じない（cancel だけでなく keydown も止める）', async () => {
    const { onCancel } = renderDialog({ pending: true })
    const dialog = await screen.findByRole('alertdialog', { name: MESSAGE })

    pressEscape(dialog)
    pressEscape(dialog)
    pressEscape(dialog)

    expect(dialog).toHaveAttribute('open')
    expect(onCancel).not.toHaveBeenCalled()
  })

  test('実行中のフォーカスは body に外れていても（ボタンが押せなくなったとき）、document に届く Esc の keydown を止める', async () => {
    renderDialog({ pending: true })
    await screen.findByRole('alertdialog', { name: MESSAGE })
    ;(document.activeElement as HTMLElement | null)?.blur()
    const keydown = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })

    act(() => {
      document.body.dispatchEvent(keydown)
    })

    expect(keydown.defaultPrevented).toBe(true)
  })

  test('実行中でなければ、Esc の keydown も cancel も止めず、閉じて onCancel が1回呼ばれる', async () => {
    const { onCancel } = renderDialog({ pending: false })
    const dialog = await screen.findByRole('alertdialog', { name: MESSAGE })

    const result = pressEscape(dialog)

    expect(result).toEqual({ keydownPrevented: false, cancelPrevented: false })
    expect(dialog).not.toHaveAttribute('open')
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  test('実行が終わったら（pending が true から false）Esc を止めなくなり、閉じられる', async () => {
    const { rerender, onCancel, onConfirm } = renderDialog({ pending: true })
    const dialog = await screen.findByRole('alertdialog', { name: MESSAGE })
    expect(pressEscape(dialog).cancelPrevented).toBe(true)

    rerender(<ConfirmDialog message={MESSAGE} confirmLabel="削除する" onConfirm={onConfirm} onCancel={onCancel} pending={false} />)
    const result = pressEscape(dialog)

    expect(result).toEqual({ keydownPrevented: false, cancelPrevented: false })
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('今までの動き（変えない）', () => {
  test('error を渡すと、role="alert" で出て、確定のボタンの説明になる', async () => {
    renderDialog({ error: '削除できませんでした' })
    await screen.findByRole('alertdialog', { name: MESSAGE })

    expect(screen.getByRole('alert')).toHaveTextContent('削除できませんでした')
    expect(screen.getByRole('button', { name: '削除する' })).toHaveAccessibleDescription('削除できませんでした')
  })

  test('error と details の両方があっても、ダイアログの説明は details だけ（失敗の文は確定のボタンの説明）', async () => {
    renderDialog({ error: '削除できませんでした', details: [DETAIL_TARGET, DETAIL_NOTE] })

    const dialog = await screen.findByRole('alertdialog', { name: MESSAGE })

    expect(dialog).toHaveAccessibleDescription(DETAILS_DESCRIPTION)
    expect(screen.getByRole('button', { name: '削除する' })).toHaveAccessibleDescription('削除できませんでした')
  })
})
