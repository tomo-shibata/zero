package read

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/tomo-shibata/zero/backend/internal/application/query"
	"github.com/tomo-shibata/zero/backend/internal/application/query/dto"
	"github.com/tomo-shibata/zero/backend/internal/infrastructure/persistence/sqlcgen"
)

// AlertConditionsReader は、PostgreSQL から条件の一覧が使う条件・売買履歴・分割を読む query.AlertConditionsReader の実装。
type AlertConditionsReader struct {
	queries *sqlcgen.Queries
}

// AlertConditionsReader が query.AlertConditionsReader を満たすことを、コンパイル時に確かめる。
var _ query.AlertConditionsReader = (*AlertConditionsReader)(nil)

// NewAlertConditionsReader は、pool の DB から読む AlertConditionsReader を返す。
func NewAlertConditionsReader(pool *pgxpool.Pool) *AlertConditionsReader {
	return &AlertConditionsReader{queries: sqlcgen.New(pool)}
}

// ListAlertConditionRecords は、利用者 userID の条件を、全銘柄の条件が先 → 銘柄コードの昇順 → 足した順に返す。
// 1銘柄の条件の銘柄名と通貨は銘柄マスタから付ける。銘柄マスタにない銘柄の1銘柄の条件があればエラーにする（足すときに保有を確かめるので、起きないはず）。
func (r *AlertConditionsReader) ListAlertConditionRecords(ctx context.Context, userID uuid.UUID) ([]dto.AlertConditionRecord, error) {
	dbRows, err := r.queries.ListAlertConditionsOfUser(ctx, pgtype.UUID{Bytes: userID, Valid: true})
	if err != nil {
		return nil, fmt.Errorf("条件の問い合わせに失敗しました: %w", err)
	}
	records := make([]dto.AlertConditionRecord, 0, len(dbRows))
	for _, d := range dbRows {
		rec := dto.AlertConditionRecord{
			ID: d.ID, Kind: d.Kind, Scope: d.Scope, StockCode: d.StockCode,
			Direction: d.Direction, ThresholdHundredths: d.ThresholdHundredths, AddedOn: d.AddedOn,
		}
		if d.StockCode != "" {
			if !d.StockName.Valid || !d.StockCurrency.Valid {
				return nil, fmt.Errorf("条件（id %d）の銘柄 %q が銘柄マスタにありません", d.ID, d.StockCode)
			}
			currency := dto.Currency(d.StockCurrency.String)
			if currency != dto.CurrencyJPY && currency != dto.CurrencyUSD {
				return nil, fmt.Errorf("条件（id %d）: 知らない通貨 %q です", d.ID, d.StockCurrency.String)
			}
			rec.StockName, rec.Currency = d.StockName.String, currency
		}
		records = append(records, rec)
	}
	return records, nil
}

// ListTradeRows は、利用者 userID の売買履歴を、銘柄名・通貨を付けて返す。0件のときは空のスライスを返す。
func (r *AlertConditionsReader) ListTradeRows(ctx context.Context, userID uuid.UUID) ([]dto.TradeRow, error) {
	return listTradeRows(ctx, r.queries, pgtype.UUID{Bytes: userID, Valid: true})
}

// ListStockSplits は、登録済みの分割をすべて返す（分割1件は1回だけ）。0件のときは空のスライスを返す。
func (r *AlertConditionsReader) ListStockSplits(ctx context.Context) ([]dto.StockSplitRow, error) {
	return listAllStockSplits(ctx, r.queries)
}
