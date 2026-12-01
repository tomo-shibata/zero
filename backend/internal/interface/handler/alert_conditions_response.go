package handler

import (
	"fmt"
	"strconv"

	"github.com/tomo-shibata/zero/backend/internal/application/query/dto"
)

// alertConditionsResponse は、GET /api/alert-conditions の本文（価格の変動の通知のプラン 4.5）。
// id は整数の文字列。items・heldStocks が0件でも [] にする。
type alertConditionsResponse struct {
	Items      []alertConditionResponse `json:"items"`
	HeldStocks []heldStockResponse      `json:"heldStocks"`
}

// alertConditionResponse は、条件1件。全銘柄の条件は stockCode・stockName・currency が null。
// threshold は、% は小数1桁、円の金額は整数、ドルの金額は小数2桁、価格は単価の形（通知の API と同じ）。
// adjustedThreshold は、分割で割った決めた価格（単価の形）。割らないときは null。
type alertConditionResponse struct {
	ID                string  `json:"id"`
	Kind              string  `json:"kind"`
	Scope             string  `json:"scope"`
	StockCode         *string `json:"stockCode"`
	StockName         *string `json:"stockName"`
	Currency          *string `json:"currency"`
	Direction         string  `json:"direction"`
	Threshold         string  `json:"threshold"`
	AdjustedThreshold *string `json:"adjustedThreshold"`
	Held              bool    `json:"held"`
}

// heldStockResponse は、条件を足すダイアログの銘柄の選択肢1件。
type heldStockResponse struct {
	Code     string `json:"code"`
	Name     string `json:"name"`
	Currency string `json:"currency"`
}

// newAlertConditionsResponse は、条件の一覧の Read Model を API の本文の形にする。
// 値を書式にできないとき（% が 0.1% の単位でない、円の値が決まりの単位でない、知らない種類）は、黙って丸めずにエラーにする（newNotificationsResponse と同じ）。
func newAlertConditionsResponse(list dto.AlertConditionList) (alertConditionsResponse, error) {
	items := make([]alertConditionResponse, 0, len(list.Items))
	for _, c := range list.Items {
		item, err := newAlertConditionResponse(c)
		if err != nil {
			return alertConditionsResponse{}, fmt.Errorf("条件（id %d）: %w", c.ID, err)
		}
		items = append(items, item)
	}
	held := make([]heldStockResponse, 0, len(list.HeldStocks))
	for _, s := range list.HeldStocks {
		held = append(held, heldStockResponse{Code: s.Code, Name: s.Name, Currency: string(s.Currency)})
	}
	return alertConditionsResponse{Items: items, HeldStocks: held}, nil
}

// newAlertConditionResponse は、条件1件 c を API の本文の形にする。
func newAlertConditionResponse(c dto.AlertConditionItem) (alertConditionResponse, error) {
	threshold, err := formatNotificationThreshold(c.Currency, dto.NotificationCondition{Kind: c.Kind, ThresholdHundredths: c.ThresholdHundredths})
	if err != nil {
		return alertConditionResponse{}, fmt.Errorf("条件の値: %w", err)
	}
	item := alertConditionResponse{
		ID: strconv.FormatInt(c.ID, 10), Kind: c.Kind, Scope: c.Scope, Direction: c.Direction, Threshold: threshold, Held: c.Held,
	}
	if c.StockCode != "" {
		code, name, currency := c.StockCode, c.StockName, string(c.Currency)
		item.StockCode, item.StockName, item.Currency = &code, &name, &currency
	}
	if c.AdjustedThresholdHundredths != nil {
		adjusted, err := formatUnitPrice(c.Currency, *c.AdjustedThresholdHundredths)
		if err != nil {
			return alertConditionResponse{}, fmt.Errorf("分割で割った値: %w", err)
		}
		item.AdjustedThreshold = &adjusted
	}
	return item, nil
}
