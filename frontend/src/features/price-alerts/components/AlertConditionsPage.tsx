import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { AlertCondition } from '../../../entities/price-alert/model'
import { NOTIFICATIONS_PATH } from '../../../shared/lib/routes'
import { Button } from '../../../shared/ui/Button'
import { Spinner } from '../../../shared/ui/Spinner'
import { useAlertConditions } from '../hooks/useAlertConditions'
import { AddAlertConditionDialog } from './AddAlertConditionDialog'
import { AlertConditionRow } from './AlertConditionRow'
import { DeleteAlertConditionDialog } from './DeleteAlertConditionDialog'
import './AlertConditionsPage.css'

const BACK_LINK_LABEL = '← 通知'
const PAGE_TITLE = '条件を決める'
const ADD_BUTTON_LABEL = '条件を足す'
const DESCRIPTION = '終値が保存されたとき（毎日 18:00 の取得・今すぐ更新・価格の CSV の登録）に、条件に当てはまる銘柄があれば通知のリストに並べます。'
const LOADING_LABEL = '読み込み中'
const EMPTY_TITLE = '条件はまだありません。'
const EMPTY_HINT = '「条件を足す」から決めてください。'
const FETCH_ERROR_MESSAGE = '条件を取得できませんでした。時間をおいて開き直してください。'

/** 削除の確認の対象。開いた「削除」のボタンも覚える（キャンセル・Esc で閉じたときにフォーカスを戻す先）。 */
type DeleteTarget = { condition: AlertCondition; opener: HTMLElement }

/**
 * 条件を決める画面（/alerts。要件38〜要件44）。取得の状態に応じて表示を選ぶコンテナ。QueryClientProvider と Router は持たない（app 層で包む）。
 *
 * 状態は「読み込み中 → 取得失敗 → 0件 → 1件以上」の順に判定する。どの状態でも、左上に「← 通知」のリンクを出す。
 * 読み込み中は戻るリンクとローディングのアイコンだけ。取得に失敗したときは、見出しと失敗の文だけで、「条件を足す」と説明文は出さない
 * （ダイアログの「銘柄を選ぶ」は一覧の応答の heldStocks を使うので、取得できないと銘柄を選べない。プラン 6章の判断15）。
 * 足した後・削除の後の取り直しの間も、今の一覧と見出しの行を出したままにする（「読み込み中」は最初の取得だけ）。
 * 取り直しが失敗しても、今の一覧と「条件を足す」を出したままにする（失敗の表示は、最初の取得で data がないときだけ。ダイアログも消さない）。
 * 一覧は API の順（全銘柄が先 → 銘柄コードの昇順 → 足した順）のまま出す（並べ替えない）。
 */
export function AlertConditionsPage() {
  const query = useAlertConditions()
  const titleId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  // 条件を足すダイアログを開いているか（クライアント状態）。
  const [addOpen, setAddOpen] = useState(false)
  // 削除の確認のダイアログの対象（なければ閉じている）。
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  // ダイアログを閉じた後に、フォーカスを移す先。閉じた後（ダイアログが画面から消えた後）の effect で移す。
  const focusAfterAddRef = useRef(false)
  const focusAfterDeleteRef = useRef<{ destination: 'opener' | 'title'; opener: HTMLElement } | null>(null)

  // 閉じている間にフォーカスを移すと、モーダルのダイアログが背後を操作できなくしているので移せない。
  // そのため、ダイアログを描画しなくなった後の effect で移す（HoldingsPage の削除の確認と同じ。保有株式一覧のプラン 判断40）。
  useEffect(() => {
    if (addOpen || !focusAfterAddRef.current) return
    focusAfterAddRef.current = false
    addButtonRef.current?.focus()
  }, [addOpen])
  useEffect(() => {
    const target = focusAfterDeleteRef.current
    if (deleteTarget !== null || target === null) return
    focusAfterDeleteRef.current = null
    // 戻り先の「削除」がもう画面にない（行が消えた）ときは、見出しに移す。
    if (target.destination === 'opener' && target.opener.isConnected) target.opener.focus()
    else titleRef.current?.focus()
  }, [deleteTarget])

  const backLink = (
    <Link to={NOTIFICATIONS_PATH} className="alert-conditions-page__back">
      {BACK_LINK_LABEL}
    </Link>
  )

  if (query.isPending) {
    return (
      <main className="alert-conditions-page alert-conditions-page--loading">
        {backLink}
        <div className="alert-conditions-page__loading">
          <Spinner label={LOADING_LABEL} />
        </div>
      </main>
    )
  }

  const handleAddClose = () => {
    focusAfterAddRef.current = true
    setAddOpen(false)
  }
  const handleDeleteClose = (deleted: boolean) => {
    // 削除したなら、開いた行はなくなるので、残る見出しに移す。しなかったなら、開いた行の「削除」に戻す。
    if (deleteTarget !== null) {
      focusAfterDeleteRef.current = { destination: deleted ? 'title' : 'opener', opener: deleteTarget.opener }
    }
    setDeleteTarget(null)
  }

  return (
    <main className="alert-conditions-page">
      {backLink}
      <div className="alert-conditions-page__header">
        <h1 ref={titleRef} id={titleId} tabIndex={-1} className="alert-conditions-page__title">
          {PAGE_TITLE}
        </h1>
        {query.data !== undefined && (
          <div className="alert-conditions-page__actions">
            <Button ref={addButtonRef} type="button" className="alert-conditions-page__add" onClick={() => setAddOpen(true)}>
              {ADD_BUTTON_LABEL}
            </Button>
          </div>
        )}
      </div>
      {query.data === undefined ? (
        <p role="alert" className="alert-conditions-page__message">
          {FETCH_ERROR_MESSAGE}
        </p>
      ) : (
        <>
          <p className="alert-conditions-page__description">{DESCRIPTION}</p>
          {query.data.items.length === 0 ? (
            <div className="alert-conditions-page__message">
              <p className="alert-conditions-page__empty-title">{EMPTY_TITLE}</p>
              <p className="alert-conditions-page__empty-hint">{EMPTY_HINT}</p>
            </div>
          ) : (
            // list-style: none だと Safari の VoiceOver がリストと読まないので、role="list" を付ける（HoldingCardList と同じ）。
            <ul role="list" aria-labelledby={titleId} className="alert-conditions-page__list">
              {query.data.items.map((condition) => (
                <AlertConditionRow
                  key={condition.id}
                  condition={condition}
                  onDelete={(target, opener) => setDeleteTarget({ condition: target, opener })}
                />
              ))}
            </ul>
          )}
          {addOpen && <AddAlertConditionDialog heldStocks={query.data.heldStocks} onClose={handleAddClose} />}
        </>
      )}
      {deleteTarget !== null && <DeleteAlertConditionDialog condition={deleteTarget.condition} onClose={handleDeleteClose} />}
    </main>
  )
}
