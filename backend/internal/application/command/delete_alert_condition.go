package command

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"

	"github.com/tomo-shibata/zero/backend/internal/domain/repository"
)

// DeleteAlertCondition は、ログイン中の利用者の条件を削除するユースケース（価格の変動の通知の要件7・要件44）。
type DeleteAlertCondition struct {
	repo repository.AlertConditionRepository
}

// NewDeleteAlertCondition は、repo で条件を消す DeleteAlertCondition を返す。
func NewDeleteAlertCondition(repo repository.AlertConditionRepository) *DeleteAlertCondition {
	return &DeleteAlertCondition{repo: repo}
}

// Execute は、利用者 userID の条件 id を削除する。すでに削除されていた条件（どの利用者の条件としても残っていない）は、削除できたものとして nil を返す。
// ほかの利用者の条件のときは、何も消さずに ErrNotFound を返す（要件52）。その条件で作った通知は消さない（要件7）。
func (c *DeleteAlertCondition) Execute(ctx context.Context, userID uuid.UUID, id int64) error {
	if err := c.repo.Delete(ctx, userID, id); err != nil {
		if errors.Is(err, repository.ErrAlertConditionNotFound) {
			return ErrNotFound
		}
		return fmt.Errorf("条件を削除できません: %w", err)
	}
	return nil
}
