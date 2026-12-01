import { useEffect, type RefObject } from 'react'

/**
 * blocked の間、<dialog> を Esc で閉じさせない（送っている最中のダイアログが、閉じても送った処理は止まらず、閉じた後に結果が変わってしまうのを防ぐ。
 * ConfirmDialog と、条件を足すダイアログが使う）。cancel（<dialog> が Esc で出すイベント）と keydown の両方で既定の動きを止める。
 * cancel だけだと、Chromium は続けて Esc を押したときに止めさせずに閉じる。
 * keydown は、blocked の間だけ document の捕捉の段階で見張る。ボタンが押せなくなるとフォーカスが body に外れ、
 * ダイアログの keydown には届かなくなるが、document には届くため。blocked が終わったら外す。
 */
export function useBlockEscapeWhile(dialogRef: RefObject<HTMLDialogElement | null>, blocked: boolean): void {
  useEffect(() => {
    if (!blocked) return
    const dialog = dialogRef.current
    const stopCancel = (event: Event) => event.preventDefault()
    const stopEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') event.preventDefault()
    }
    dialog?.addEventListener('cancel', stopCancel)
    document.addEventListener('keydown', stopEscape, true)
    return () => {
      dialog?.removeEventListener('cancel', stopCancel)
      document.removeEventListener('keydown', stopEscape, true)
    }
  }, [dialogRef, blocked])
}
