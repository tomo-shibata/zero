package write

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/tomo-shibata/zero/backend/internal/domain/model"
	"github.com/tomo-shibata/zero/backend/internal/domain/repository"
	"github.com/tomo-shibata/zero/backend/internal/infrastructure/persistence/sqlcgen"
)

// AlertConditionRepository は、PostgreSQL の alert_conditions に条件を足し、消す repository.AlertConditionRepository の実装。
type AlertConditionRepository struct {
	pool    *pgxpool.Pool
	queries *sqlcgen.Queries
}

// AlertConditionRepository が repository.AlertConditionRepository を満たすことを、コンパイル時に確かめる。
var _ repository.AlertConditionRepository = (*AlertConditionRepository)(nil)

// NewAlertConditionRepository は、pool の DB の条件を書き換える AlertConditionRepository を返す。
func NewAlertConditionRepository(pool *pgxpool.Pool) *AlertConditionRepository {
	return &AlertConditionRepository{pool: pool, queries: sqlcgen.New(pool)}
}

// Add は、利用者 userID の条件 c を足し、足した条件の ID を返す。
// 1つのトランザクションで、最初に利用者の行をロックし（同じ利用者の2つの追加が同時に動いても、順番に動いて件数の上限を超えない。プラン 4.2）、
// 件数が上限なら ErrAlertConditionLimitReached、同じ条件（一意制約）があれば ErrDuplicateAlertCondition を返す。
func (r *AlertConditionRepository) Add(ctx context.Context, userID uuid.UUID, c model.AlertCondition) (int64, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("トランザクションを始められません: %w", err)
	}
	// Rollback と Commit には ctx の取り消しを引き継がない（コミットされたか分からないまま返さないため）。
	finishCtx := context.WithoutCancel(ctx)
	defer func() { _ = tx.Rollback(finishCtx) }()

	q := r.queries.WithTx(tx)
	owner := pgtype.UUID{Bytes: userID, Valid: true}
	if err := q.LockUser(ctx, owner); err != nil {
		return 0, fmt.Errorf("利用者の行のロックに失敗しました: %w", err)
	}
	count, err := q.CountAlertConditionsOfUser(ctx, owner)
	if err != nil {
		return 0, fmt.Errorf("条件の件数の問い合わせに失敗しました: %w", err)
	}
	if count >= model.MaxAlertConditionsPerUser {
		return 0, repository.ErrAlertConditionLimitReached
	}
	id, err := q.InsertAlertCondition(ctx, sqlcgen.InsertAlertConditionParams{
		UserID:              owner,
		Kind:                string(c.Kind),
		Scope:               string(c.Scope),
		StockCode:           c.StockCode,
		Direction:           string(c.Direction),
		ThresholdHundredths: c.ThresholdHundredths,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		// 一意制約の ON CONFLICT DO NOTHING で、行が入らなかった（同じ条件がある）。
		return 0, repository.ErrDuplicateAlertCondition
	}
	if err != nil {
		return 0, fmt.Errorf("条件の追加に失敗しました: %w", err)
	}
	if err := tx.Commit(finishCtx); err != nil {
		return 0, fmt.Errorf("コミットに失敗しました: %w", err)
	}
	return id, nil
}

// Delete は、利用者 userID の条件 id を消す。1件も消えなかったときは、条件 id がほかの利用者のものとして残っていれば
// ErrAlertConditionNotFound を返し（何も消さない）、どこにもなければ（すでに消えていた）nil を返す（要件44・要件52）。
func (r *AlertConditionRepository) Delete(ctx context.Context, userID uuid.UUID, id int64) error {
	deleted, err := r.queries.DeleteAlertConditionOf(ctx, sqlcgen.DeleteAlertConditionOfParams{
		UserID: pgtype.UUID{Bytes: userID, Valid: true},
		ID:     id,
	})
	if err != nil {
		return fmt.Errorf("条件の削除に失敗しました: %w", err)
	}
	if deleted > 0 {
		return nil
	}
	exists, err := r.queries.AlertConditionExists(ctx, id)
	if err != nil {
		return fmt.Errorf("条件の有無の問い合わせに失敗しました: %w", err)
	}
	if exists {
		return repository.ErrAlertConditionNotFound
	}
	return nil
}
