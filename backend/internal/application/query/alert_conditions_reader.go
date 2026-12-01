package query

import (
	"context"

	"github.com/google/uuid"

	"github.com/tomo-shibata/zero/backend/internal/application/query/dto"
)

// AlertConditionsReader は、条件の一覧が使う読み取り。実装は infrastructure（persistence/read）に置き、
// Query 側はこの IF だけに依存する（依存の向きを内側にするため）。
// 保有株式一覧の HoldingsReader は使わない（保有株式一覧が変わっても、この一覧が巻き込まれないよう、必要な3つだけの小さい IF にする。プラン 4.8）。
type AlertConditionsReader interface {
	// ListAlertConditionRecords は、利用者 userID の条件を、要件40 の並び（全銘柄の条件が先、銘柄コードの昇順、足した順）で返す。0件なら空のスライス。
	ListAlertConditionRecords(ctx context.Context, userID uuid.UUID) ([]dto.AlertConditionRecord, error)
	// ListTradeRows は、利用者 userID の売買履歴を、銘柄名・通貨を付けて返す（保有している銘柄を決めるため。並び順は決めない）。0件なら空のスライス。
	ListTradeRows(ctx context.Context, userID uuid.UUID) ([]dto.TradeRow, error)
	// ListStockSplits は、登録済みの分割をすべて返す（保有していない銘柄の分割も含む。並び順は決めない）。0件なら空のスライス。
	ListStockSplits(ctx context.Context) ([]dto.StockSplitRow, error)
}
