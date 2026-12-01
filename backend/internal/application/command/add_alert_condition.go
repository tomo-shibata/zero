package command

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"

	"github.com/tomo-shibata/zero/backend/internal/domain/model"
	"github.com/tomo-shibata/zero/backend/internal/domain/repository"
)

var (
	// ErrAlertStockNotHeld は、1銘柄の条件で、その銘柄を利用者が保有していないこと（プラン 6章の判断11）。API は 400 にする。
	ErrAlertStockNotHeld = errors.New("保有していない銘柄の条件は足せません")
	// ErrInvalidAlertCondition は、条件の種類・対象・向き・値の組み合わせや範囲が正しくないこと（要件2・要件4）。API は 400 にする。
	// handler が domain を import せずに見分けられるよう、domain の値をここから出す。
	ErrInvalidAlertCondition = model.ErrInvalidAlertCondition
	// ErrDuplicateAlertCondition は、同じ条件がすでにあること（要件5）。API は 409 にする。
	ErrDuplicateAlertCondition = repository.ErrDuplicateAlertCondition
	// ErrAlertConditionLimitReached は、条件が上限（100件）あること（要件6）。API は 409 にする。
	ErrAlertConditionLimitReached = repository.ErrAlertConditionLimitReached
)

// AddAlertConditionInput は、条件を足す入力。値は 0.01 単位の整数（20% は 2000、150.25ドルは 15025）。
type AddAlertConditionInput struct {
	Kind, Scope, StockCode, Direction string
	ThresholdHundredths               int64
}

// AddAlertCondition は、ログイン中の利用者の条件を足すユースケース（価格の変動の通知の要件4〜要件6）。足したときは判定しない（要件20）。
type AddAlertCondition struct {
	repo repository.AlertConditionRepository
	held repository.HeldStockRepository
}

// NewAddAlertCondition は、repo で条件を足し、held で利用者の保有と通貨を確かめる AddAlertCondition を返す。
func NewAddAlertCondition(repo repository.AlertConditionRepository, held repository.HeldStockRepository) *AddAlertCondition {
	return &AddAlertCondition{repo: repo, held: held}
}

// Execute は、利用者 userID の条件 in を足し、足した条件の ID を返す。
// 1銘柄の条件は、その銘柄を保有しているときだけ足せ（保有していなければ ErrAlertStockNotHeld。通貨は保有している銘柄のものを使う）、
// 組み合わせと値の範囲・精度は domain の NewAlertCondition で確かめる（違えば ErrInvalidAlertCondition）。
// 同じ条件・件数の上限は、リポジトリが ErrDuplicateAlertCondition・ErrAlertConditionLimitReached で返す。
func (c *AddAlertCondition) Execute(ctx context.Context, userID uuid.UUID, in AddAlertConditionInput) (int64, error) {
	scope := model.AlertScope(in.Scope)
	var currency model.Currency
	if scope == model.AlertScopeStock && in.StockCode != "" {
		var err error
		if currency, err = c.heldCurrency(ctx, userID, in.StockCode); err != nil {
			return 0, err
		}
	}
	cond, err := model.NewAlertCondition(
		model.AlertKind(in.Kind), scope, in.StockCode, model.AlertDirection(in.Direction), in.ThresholdHundredths, currency,
	)
	if err != nil {
		return 0, fmt.Errorf("条件を作れません: %w", err)
	}
	id, err := c.repo.Add(ctx, userID, cond)
	if err != nil {
		return 0, fmt.Errorf("条件を足せません: %w", err)
	}
	return id, nil
}

// heldCurrency は、利用者 userID が保有している銘柄 code の通貨を返す。保有していなければ ErrAlertStockNotHeld。
func (c *AddAlertCondition) heldCurrency(ctx context.Context, userID uuid.UUID, code string) (model.Currency, error) {
	stocks, err := c.held.ListHeldStocksOf(ctx, userID)
	if err != nil {
		return "", fmt.Errorf("保有している銘柄を読めません: %w", err)
	}
	for _, s := range stocks {
		if s.Code == code {
			return s.Currency, nil
		}
	}
	return "", ErrAlertStockNotHeld
}
