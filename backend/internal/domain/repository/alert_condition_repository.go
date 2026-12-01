package repository

import (
	"context"
	"errors"

	"github.com/google/uuid"

	"github.com/tomo-shibata/zero/backend/internal/domain/model"
)

var (
	// ErrDuplicateAlertCondition は、同じ利用者に、種類・対象・向き・値がすべて同じ条件がすでにあること（価格の変動の通知の要件5）。
	ErrDuplicateAlertCondition = errors.New("同じ条件がすでにあります")
	// ErrAlertConditionLimitReached は、その利用者の条件がすでに上限（100件）あること（要件6）。
	ErrAlertConditionLimitReached = errors.New("条件の件数が上限に達しています")
	// ErrAlertConditionNotFound は、削除しようとした条件が、ほかの利用者の条件として残っていること（要件52）。
	ErrAlertConditionNotFound = errors.New("条件が見つかりません")
)

// AlertConditionRepository は、条件の追加と削除（価格の変動の通知の要件5〜要件7・要件44）。
// 利用者 ID の型に uuid.UUID を使う理由は HeldStockRepository と同じ。
type AlertConditionRepository interface {
	// Add は、利用者 userID の条件 c を足し、足した条件の ID を返す。1つのトランザクションで、最初に利用者の行をロックして順番に動き、
	// 件数が上限なら ErrAlertConditionLimitReached、同じ条件があれば ErrDuplicateAlertCondition を返す（何も足さない）。
	Add(ctx context.Context, userID uuid.UUID, c model.AlertCondition) (int64, error)
	// Delete は、利用者 userID の条件 id を消す。その利用者の条件がなくても、どの利用者の条件としても残っていなければ（すでに消えていた）nil を返す。
	// ほかの利用者の条件としてだけ残っているときは、何も消さずに ErrAlertConditionNotFound を返す。判定の結果は条件と一緒に消え、通知は消さない（要件7）。
	Delete(ctx context.Context, userID uuid.UUID, id int64) error
}
