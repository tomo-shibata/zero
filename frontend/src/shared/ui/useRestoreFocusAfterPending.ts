import { useEffect, useRef, type RefObject } from 'react'

/**
 * 送信・確定の実行中に押せなくなるボタン（buttonRef）へ、失敗して押せる状態に戻ったときにフォーカスを戻す（ConfirmDialog と条件を足すダイアログが使う）。
 * 戻り値の関数は、ボタンを押した時点で呼ぶ。そのときボタンにフォーカスがあったか（キーボード。ブラウザによってはマウスでも）を覚えて返す。
 *
 * 実行中はボタンが disabled になり、フォーカスが外れる。ボタンにフォーカスがあった状態で押したときだけ、実行が終わって押せる状態に戻ったらフォーカスを戻す。
 * 成功したときはダイアログごとなくなるので、ここは動かない。
 * ただし、実行中に利用者がほかの要素へフォーカスを移していたら、引き戻さない
 * （フォーカスが無い（null・body）場合に加え、ボタン自身を含めるのは、ブラウザによっては押せなくなったボタンに activeElement が残るため）。
 */
export function useRestoreFocusAfterPending(buttonRef: RefObject<HTMLButtonElement | null>, pending: boolean): () => boolean {
  // 押した時点でボタンにフォーカスがあったか。
  const hadFocusOnPress = useRef(false)

  useEffect(() => {
    if (!pending && hadFocusOnPress.current) {
      hadFocusOnPress.current = false
      const active = document.activeElement
      if (active === null || active === document.body || active === buttonRef.current) {
        buttonRef.current?.focus()
      }
    }
  }, [buttonRef, pending])

  return () => {
    hadFocusOnPress.current = document.activeElement === buttonRef.current
    return hadFocusOnPress.current
  }
}
