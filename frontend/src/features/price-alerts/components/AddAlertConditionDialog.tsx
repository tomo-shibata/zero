import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ALERT_KINDS, type AlertKind, type HeldStockOption } from '../../../entities/price-alert/model'
import { Button } from '../../../shared/ui/Button'
import { useBlockEscapeWhile } from '../../../shared/ui/useBlockEscapeWhile'
import { useOpenAsModal } from '../../../shared/ui/useOpenAsModal'
import type { AddAlertConditionResult } from '../api/addAlertCondition'
import { useAddAlertCondition } from '../hooks/useAddAlertCondition'
import { useAlertConditionForm } from '../hooks/useAlertConditionForm'
import {
  canSelectAll,
  canSelectStock,
  canSubmit,
  directionOptions,
  isAmountKind,
  stockOf,
  unitLabel,
} from '../lib/alertConditionForm'
import { parseThresholdInput, thresholdRule } from '../lib/parseThresholdInput'
import { previewText } from '../lib/previewText'
import './AddAlertConditionDialog.css'

const DIALOG_TITLE = '条件を足す'
const KIND_LABEL = '種類'
const SCOPE_LABEL = '対象'
const ALL_SCOPE_LABEL = '全銘柄'
const STOCK_SCOPE_LABEL = '銘柄を選ぶ'
const STOCK_SELECT_LABEL = '銘柄'
const DIRECTION_LABEL = '向き'
const VALUE_LABEL = '値'
const CANCEL_LABEL = 'キャンセル'
const SUBMIT_LABEL = '足す'

/** 種類の選択肢の文字（要件47。含み損益の金額と決めた価格には「（1つの銘柄だけ）」を付ける）。 */
const KIND_LABELS: Record<AlertKind, string> = {
  cost: '取得価格から',
  peak: '最高値から',
  prev: '前の取引日から',
  pnl: '含み損益の金額（1つの銘柄だけ）',
  price: '決めた価格（1つの銘柄だけ）',
}

const PEAK_NOTE = '最高値は、今の保有が始まった日からの終値の最高値です'
const ALL_SCOPE_NOTE = '全銘柄にすると、あとで買った銘柄にも効きます'
const AMOUNT_NOTE = '金額と価格は銘柄ごとに桁と通貨が違うので、1つの銘柄だけに決めます'
const NO_HELD_NOTE = '保有している銘柄がありません'

/** 足せなかったときの文（要件51）。同じ条件・100件の2つは専用の文、それ以外（値の誤り・保有していない・通信とサーバーのエラー）は「足せませんでした」。 */
const SUBMIT_ERROR_MESSAGE = '足せませんでした'
const DUPLICATE_MESSAGE = '同じ条件がすでにあります'
const LIMIT_MESSAGE = '条件は100件までです。いらない条件を削除してから足してください'

type AddAlertConditionDialogProps = {
  /** 銘柄の選択肢（この利用者が保有している銘柄。銘柄コードの昇順）。 */
  heldStocks: HeldStockOption[]
  /**
   * 閉じるときに呼ばれる（足せたとき・「キャンセル」・Esc のどれでも）。表示をやめるのは呼び出し側。
   * 閉じた後のフォーカスの移し先も呼び出し側が決める（「条件を足す」のボタン）。
   */
  onClose: () => void
}

/**
 * 条件を足すダイアログ（要件45〜要件51）。ネイティブの <dialog> をモーダルで開く。種類・対象・向き・値を選んで入れ、「足す」で足す。
 * 欄ごとの決まりは lib/alertConditionForm、値の確かめは lib/parseThresholdInput、通知する文の見本は lib/previewText が持ち、ここは表示を束ねる。
 * 送っている間は「足す」「キャンセル」を押せなくし、Esc でも閉じない。失敗してもダイアログは開いたままで、押し直せる。
 */
export function AddAlertConditionDialog({ heldStocks, onClose }: AddAlertConditionDialogProps) {
  const ids = {
    title: useId(),
    kind: useId(),
    kindNote: useId(),
    value: useId(),
    unit: useId(),
    valueError: useId(),
    submitError: useId(),
    preview: useId(),
    scopeName: useId(),
    directionName: useId(),
  }
  const dialogRef = useOpenAsModal()
  const submitRef = useRef<HTMLButtonElement>(null)
  // 押した時点で「足す」にフォーカスがあったか（キーボード。ブラウザによってはマウスでも）。値の欄の Enter で送ったときは false。
  const hadFocusOnSubmit = useRef(false)
  const { state, setKind, setScope, setStockCode, setDirection, setValue } = useAlertConditionForm(heldStocks)
  const addition = useAddAlertCondition()
  // 値の誤り（要件50）。足そうとしたときだけ確かめて出す。
  const [valueError, setValueError] = useState<string | null>(null)
  // 「足す」を押した回数。値の誤りの文の key にして、同じ誤りのまま押し直したときも文を作り直す（読み上げ直し・見た目の再表示）。
  const [attempt, setAttempt] = useState(0)
  // 送っている最中の印。描画を待たずに同期で立て、続けて押されても2回送らない（isPending は次の描画まで変わらない）。
  const submittingRef = useRef(false)
  const pending = addition.isPending

  // 送っている間は「足す」が disabled になり、フォーカスが外れる。「足す」にフォーカスがあった状態で押したときは、
  // 失敗して押せる状態に戻ったら、「足す」にフォーカスを戻す。成功したときはダイアログごとなくなるので、ここは動かない。
  // ただし、送っている間に利用者がほかの要素へフォーカスを移していたら、引き戻さない（ConfirmDialog と同じ条件）。
  useEffect(() => {
    if (!pending && hadFocusOnSubmit.current) {
      hadFocusOnSubmit.current = false
      const active = document.activeElement
      if (active === null || active === document.body || active === submitRef.current) submitRef.current?.focus()
    }
  }, [pending])
  // 送っている間の Esc は、閉じさせない（ConfirmDialog と同じ処理を共有する）。
  useBlockEscapeWhile(dialogRef, pending)

  const stock = stockOf(state, heldStocks)
  const unit = unitLabel(state, heldStocks)
  const options = directionOptions(state.kind)
  const amountKind = isAmountKind(state.kind)
  const submittable = canSubmit(state, heldStocks)
  const submitError = submitErrorMessage(addition.data, addition.isError)

  // 入力を利用者が変えたら、前の誤りの文（値の誤り・足せなかった文）を消す。利用者の操作の onChange の中だけで呼ぶ
  // （state を見る effect にしない。銘柄の選択肢が変わって銘柄を寄せたときに、足せなかった文まで消えないように）。
  // 送っている間は reset() を呼ばない（呼ぶと送っている最中の結果が捨てられ、成功してもダイアログが閉じず、もう一度送れてしまう）。
  const clearErrors = () => {
    setValueError(null)
    if (!pending && !submittingRef.current) addition.reset()
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending || submittingRef.current || !submittable) return
    setAttempt((count) => count + 1)
    const parsed = parseThresholdInput(state.value, thresholdRule(state.kind, state.direction, stock?.currency ?? null))
    if (!parsed.ok) {
      setValueError(parsed.message)
      // 足せなかった文と、値の誤りが両方出ないよう、前の送信の結果は消す。
      addition.reset()
      return
    }
    setValueError(null)
    hadFocusOnSubmit.current = document.activeElement === submitRef.current
    // 送っている間は「足す」が押せなくなる。ブラウザによっては押せなくなったボタンに activeElement が残る（jsdom は blur() も効かない）ので、
    // 送るときにフォーカスを外して、どこでも同じ動き（body に外れる）にそろえる。失敗して押せる状態に戻ったら、上の effect が「足す」に戻す。
    if (hadFocusOnSubmit.current) submitRef.current?.blur()
    submittingRef.current = true
    addition
      .mutateAsync({
        kind: state.kind,
        scope: state.scope,
        stockCode: state.scope === 'stock' ? state.stockCode : null,
        direction: state.direction,
        threshold: parsed.value,
      })
      .then((result) => {
        if (result.kind === 'added') onClose()
      })
      // 失敗は addition.isError で画面に出すので、ここでは握りつぶす（reject のままだと未処理になる）。
      .catch(() => {})
      .finally(() => {
        submittingRef.current = false
      })
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={ids.title}
      className="add-alert-dialog"
      // 「キャンセル」ボタンも Esc キーも <dialog> の close を通るので、呼び出し側に知らせるのは close イベントのこの1か所だけにする
      // （閉じ方によって、onClose の呼ばれ方が変わらないように。ConfirmDialog と同じ）。
      onClose={onClose}
    >
      <form className="add-alert-dialog__form" onSubmit={handleSubmit}>
        <h2 id={ids.title} className="add-alert-dialog__title">
          {DIALOG_TITLE}
        </h2>

        <div className="add-alert-dialog__field">
          <label htmlFor={ids.kind}>{KIND_LABEL}</label>
          <select
            id={ids.kind}
            value={state.kind}
            aria-describedby={state.kind === 'peak' ? ids.kindNote : undefined}
            onChange={(event) => {
              clearErrors()
              setKind(event.target.value as AlertKind)
            }}
          >
            {ALERT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {KIND_LABELS[kind]}
              </option>
            ))}
          </select>
          {state.kind === 'peak' && (
            <p id={ids.kindNote} className="add-alert-dialog__note">
              {PEAK_NOTE}
            </p>
          )}
        </div>

        <fieldset className="add-alert-dialog__field">
          <legend>{SCOPE_LABEL}</legend>
          <div className="add-alert-dialog__choices">
            <label className="add-alert-dialog__choice">
              <input
                type="radio"
                name={ids.scopeName}
                checked={state.scope === 'all'}
                disabled={!canSelectAll(state.kind)}
                onChange={() => {
                  clearErrors()
                  setScope('all')
                }}
              />
              {ALL_SCOPE_LABEL}
            </label>
            <label className="add-alert-dialog__choice">
              <input
                type="radio"
                name={ids.scopeName}
                checked={state.scope === 'stock'}
                disabled={!canSelectStock(heldStocks)}
                onChange={() => {
                  clearErrors()
                  setScope('stock')
                }}
              />
              {STOCK_SCOPE_LABEL}
            </label>
            <select
              aria-label={STOCK_SELECT_LABEL}
              value={state.stockCode ?? ''}
              disabled={state.scope === 'all' || !canSelectStock(heldStocks)}
              onChange={(event) => {
                clearErrors()
                setStockCode(event.target.value)
              }}
            >
              {heldStocks.map((held) => (
                <option key={held.code} value={held.code}>
                  {`${held.code} ${held.name}`}
                </option>
              ))}
            </select>
          </div>
          {/* 対象を変えたときの注記。状態の変化として読み上げられるよう role="status" の箱に出す。 */}
          <div role="status" className="add-alert-dialog__notes">
            <p className="add-alert-dialog__note">{amountKind ? AMOUNT_NOTE : ALL_SCOPE_NOTE}</p>
            {amountKind && !canSelectStock(heldStocks) && <p className="add-alert-dialog__note">{NO_HELD_NOTE}</p>}
          </div>
        </fieldset>

        {state.kind !== 'peak' && (
          <fieldset className="add-alert-dialog__field">
            <legend>{DIRECTION_LABEL}</legend>
            <div className="add-alert-dialog__choices">
              {options.map((option) => (
                <label key={option.value} className="add-alert-dialog__choice">
                  <input
                    type="radio"
                    name={ids.directionName}
                    checked={state.direction === option.value}
                    onChange={() => {
                      clearErrors()
                      setDirection(option.value)
                    }}
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        <div className="add-alert-dialog__field">
          <label htmlFor={ids.value}>{VALUE_LABEL}</label>
          <div className="add-alert-dialog__value">
            <input
              id={ids.value}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={state.value}
              aria-invalid={valueError !== null ? true : undefined}
              aria-describedby={valueError !== null ? `${ids.unit} ${ids.valueError}` : ids.unit}
              onChange={(event) => {
                clearErrors()
                setValue(event.target.value)
              }}
            />
            <span id={ids.unit}>{unit}</span>
          </div>
          {valueError !== null && (
            // key を押した回数にして、同じ誤りのまま押し直したときも作り直す（スクリーンリーダーが読み直し、見た目も一瞬変わる）。
            <p key={attempt} id={ids.valueError} role="alert" className="add-alert-dialog__error">
              {valueError}
            </p>
          )}
        </div>

        {/* 通知する文の見本。aria-live にはしない（1文字ごとに読まれるため）。「足す」の説明にして、ボタンに来たときに読まれるようにする。 */}
        <p id={ids.preview} className="add-alert-dialog__preview">
          {previewText(state, heldStocks)}
        </p>

        {submitError !== undefined && (
          <p id={ids.submitError} role="alert" className="add-alert-dialog__error">
            {submitError}
          </p>
        )}
        <div className="add-alert-dialog__actions">
          <Button type="button" variant="secondary" disabled={pending} onClick={() => dialogRef.current?.close()}>
            {CANCEL_LABEL}
          </Button>
          <Button
            ref={submitRef}
            type="submit"
            disabled={pending || !submittable}
            // 足せなかった文と見本を、「足す」の説明にする（失敗してフォーカスを戻したときに、失敗の文も読まれるように）。
            aria-describedby={submitError !== undefined ? `${ids.submitError} ${ids.preview}` : ids.preview}
          >
            {SUBMIT_LABEL}
          </Button>
        </div>
      </form>
    </dialog>
  )
}

/** 足せなかったときの文（要件51）。足せた・送る前・送っている間は undefined。 */
function submitErrorMessage(result: AddAlertConditionResult | undefined, failed: boolean): string | undefined {
  if (failed) return SUBMIT_ERROR_MESSAGE
  if (result?.kind !== 'rejected') return undefined
  if (result.reason === 'duplicate') return DUPLICATE_MESSAGE
  if (result.reason === 'limit') return LIMIT_MESSAGE
  return SUBMIT_ERROR_MESSAGE
}
