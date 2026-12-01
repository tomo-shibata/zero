package query

import (
	"context"
	"fmt"
	"maps"
	"slices"

	"github.com/google/uuid"

	"github.com/tomo-shibata/zero/backend/internal/application/query/dto"
)

// ListAlertConditions は、ログイン中の利用者の条件の一覧と、条件を足すダイアログの銘柄の選択肢を返すユースケース（価格の変動の通知の要件39〜要件45）。
type ListAlertConditions struct {
	reader AlertConditionsReader
}

// NewListAlertConditions は、r から読む ListAlertConditions を返す。
func NewListAlertConditions(r AlertConditionsReader) *ListAlertConditions {
	return &ListAlertConditions{reader: r}
}

// Execute は、利用者 userID の条件を要件40 の並びで返す。他の利用者の条件は含めない（要件52）。today は日本時間の今日（"YYYY-MM-DD"）。
//
//   - Held は、1銘柄の条件で、その銘柄をこの利用者が保有している（売買履歴と分割をたどった最後の保有数量が1以上）か。全銘柄の条件は true。
//   - HeldStocks は、この利用者が保有している銘柄（銘柄コードの昇順）。
//   - AdjustedThresholdHundredths は、決めた価格の条件で、足した日より後で today 以前の分割の株数の積が1より大きいときだけ、割った値（要件42。割り方は要件15）。
//
// 保有の判定は保有株式一覧と同じ（売りで保有数量が負になる売買履歴があれば ErrNegativeQuantity）。
func (q *ListAlertConditions) Execute(ctx context.Context, userID uuid.UUID, today string) (dto.AlertConditionList, error) {
	records, err := q.reader.ListAlertConditionRecords(ctx, userID)
	if err != nil {
		return dto.AlertConditionList{}, fmt.Errorf("条件を読めません: %w", err)
	}
	trades, err := q.reader.ListTradeRows(ctx, userID)
	if err != nil {
		return dto.AlertConditionList{}, fmt.Errorf("売買履歴を読めません: %w", err)
	}
	splits, err := q.reader.ListStockSplits(ctx)
	if err != nil {
		return dto.AlertConditionList{}, fmt.Errorf("分割を読めません: %w", err)
	}

	splitsOf := splitsByCode(splits)
	heldStocks, err := heldStocksOf(trades, splitsOf)
	if err != nil {
		return dto.AlertConditionList{}, err
	}
	held := make(map[string]bool, len(heldStocks))
	for _, s := range heldStocks {
		held[s.Code] = true
	}

	items := make([]dto.AlertConditionItem, 0, len(records))
	for _, r := range records {
		item := dto.AlertConditionItem{
			ID: r.ID, Kind: r.Kind, Scope: r.Scope, StockCode: r.StockCode, StockName: r.StockName, Currency: r.Currency,
			Direction: r.Direction, ThresholdHundredths: r.ThresholdHundredths,
			Held: r.Scope == alertScopeAll || held[r.StockCode],
		}
		if r.Kind == alertKindPrice {
			item.AdjustedThresholdHundredths, err = adjustedAlertThreshold(r, splitsOf[r.StockCode], today)
			if err != nil {
				return dto.AlertConditionList{}, fmt.Errorf("条件（id %d）: %w", r.ID, err)
			}
		}
		items = append(items, item)
	}
	return dto.AlertConditionList{Items: items, HeldStocks: heldStocks}, nil
}

// heldStocksOf は、売買履歴 trades を銘柄ごとに分割 splitsOf とたどり、最後の保有数量が1以上の銘柄を、銘柄コードの昇順で返す。なければ空のスライス。
func heldStocksOf(trades []dto.TradeRow, splitsOf map[string][]dto.StockSplitRow) ([]dto.HeldStockItem, error) {
	byCode := make(map[string][]dto.TradeRow)
	for _, t := range trades {
		byCode[t.Code] = append(byCode[t.Code], t)
	}
	held := []dto.HeldStockItem{}
	// slices.Sorted は文字列を < で比べるので、Go の文字列としての昇順になる（CalculateHoldings と同じ）。
	for _, code := range slices.Sorted(maps.Keys(byCode)) {
		quantity, _, err := replayTrades(traceEvents(byCode[code], splitsOf[code]))
		if err != nil {
			return nil, fmt.Errorf("銘柄 %q: %w", code, err)
		}
		if quantity.Sign() > 0 {
			first := byCode[code][0]
			held = append(held, dto.HeldStockItem{Code: code, Name: first.Name, Currency: first.Currency})
		}
	}
	return held, nil
}

// adjustedAlertThreshold は、決めた価格の条件 r の値を、足した日より後で today 以前の分割の株数の積で割った値を返す。積が1なら nil（要件42）。
// today より後の分割（まだ来ていない分割）は使わない。割った値は表示の丸め（円は 0.1円、ドルは 0.01ドル）にする。
func adjustedAlertThreshold(r dto.AlertConditionRecord, splits []dto.StockSplitRow, today string) (*int64, error) {
	var occurred []dto.StockSplitRow
	for _, s := range splits {
		if s.SplitDate <= today {
			occurred = append(occurred, s)
		}
	}
	divisor := newSplitDivisors(occurred).after(r.AddedOn)
	if divisor.IsInt64() && divisor.Int64() == 1 {
		return nil, nil
	}
	priceUnit, _, err := roundingUnits(r.Currency)
	if err != nil {
		return nil, err
	}
	adjusted, err := adjustPrice(r.ThresholdHundredths, divisor, priceUnit)
	if err != nil {
		return nil, err
	}
	return &adjusted, nil
}
