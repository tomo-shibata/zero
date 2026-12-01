package read

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/tomo-shibata/zero/backend/internal/application/query/dto"
	"github.com/tomo-shibata/zero/backend/internal/infrastructure/persistence/sqlcgen"
)

// newTradeRow は、DB から読んだ売買履歴1件の列から、終値を付けない dto.TradeRow を作る。
// 売買の種類と通貨は知っているものだけを通し、価格は 0.01 単位の整数、取引日は "YYYY-MM-DD" にする。
func newTradeRow(id int64, code, name, currencyText, sideText string, quantity int64, priceNumeric pgtype.Numeric, tradeDate pgtype.Date) (dto.TradeRow, error) {
	side := dto.TradeSide(sideText)
	if side != dto.TradeSideBuy && side != dto.TradeSideSell {
		return dto.TradeRow{}, fmt.Errorf("知らない売買の種類 %q です", sideText)
	}
	currency := dto.Currency(currencyText)
	if currency != dto.CurrencyJPY && currency != dto.CurrencyUSD {
		return dto.TradeRow{}, fmt.Errorf("知らない通貨 %q です", currencyText)
	}
	price, err := hundredthsFromNumeric(priceNumeric)
	if err != nil {
		return dto.TradeRow{}, fmt.Errorf("価格: %w", err)
	}
	date, err := formatDate(tradeDate)
	if err != nil {
		return dto.TradeRow{}, fmt.Errorf("取引日: %w", err)
	}
	return dto.TradeRow{
		ID:              id,
		Code:            code,
		Name:            name,
		Currency:        currency,
		Side:            side,
		Quantity:        quantity,
		PriceHundredths: price,
		TradeDate:       date,
	}, nil
}

// listTradeRows は、利用者 owner の売買履歴を、銘柄名と最新の終値・取引日を付けて1件ずつ返す。0件のときは空のスライスを返す。
// 保有株式一覧（HoldingsReader）と条件の一覧（AlertConditionsReader）が同じ読み方をする。
func listTradeRows(ctx context.Context, q *sqlcgen.Queries, owner pgtype.UUID) ([]dto.TradeRow, error) {
	dbRows, err := q.ListTradeRows(ctx, owner)
	if err != nil {
		return nil, fmt.Errorf("売買履歴の問い合わせに失敗しました: %w", err)
	}
	rows := make([]dto.TradeRow, 0, len(dbRows))
	for _, dbRow := range dbRows {
		row, err := toTradeRow(dbRow)
		if err != nil {
			return nil, fmt.Errorf("売買履歴（id %d・銘柄 %q）を読めません: %w", dbRow.ID, dbRow.StockCode, err)
		}
		rows = append(rows, row)
	}
	return rows, nil
}

// listAllStockSplits は、登録済みの分割をすべて返す（分割1件は1回だけ）。0件のときは空のスライスを返す。
func listAllStockSplits(ctx context.Context, q *sqlcgen.Queries) ([]dto.StockSplitRow, error) {
	dbRows, err := q.ListAllStockSplits(ctx)
	if err != nil {
		return nil, fmt.Errorf("分割の問い合わせに失敗しました: %w", err)
	}
	splits := make([]dto.StockSplitRow, 0, len(dbRows))
	for _, d := range dbRows {
		splitDate, err := formatDate(d.SplitDate)
		if err != nil {
			return nil, fmt.Errorf("分割（銘柄 %q）の分割の日: %w", d.StockCode, err)
		}
		splits = append(splits, dto.StockSplitRow{Code: d.StockCode, SplitDate: splitDate, Ratio: int64(d.Ratio)})
	}
	return splits, nil
}
