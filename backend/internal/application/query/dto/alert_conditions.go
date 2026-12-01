package dto

// AlertConditionRecord は、DB から読んだ条件1件に、1銘柄の条件なら銘柄マスタの銘柄名と通貨を付けたもの（価格の変動の通知の要件39。計算する前）。
type AlertConditionRecord struct {
	ID                  int64
	Kind, Scope         string   // model.AlertKind・AlertScope と同じ値
	StockCode           string   // 全銘柄は ""
	StockName           string   // 全銘柄は ""
	Currency            Currency // 全銘柄は ""
	Direction           string
	ThresholdHundredths int64  // 値（0.01 単位。20% は 2000、100,000円は 10000000、150.25ドルは 15025）
	AddedOn             string // 足した日（created_at の日本時間の日付。"YYYY-MM-DD"）
}

// AlertConditionItem は、条件の一覧の1行（要件39〜要件42）。
type AlertConditionItem struct {
	ID                          int64
	Kind, Scope, StockCode      string
	StockName                   string   // 全銘柄は ""
	Currency                    Currency // 全銘柄は ""
	Direction                   string
	ThresholdHundredths         int64
	AdjustedThresholdHundredths *int64 // 決めた価格で、足した日（日本時間）より後で今日以前の分割の株数の積で割った値。積が1より大きいときだけ（ほかは nil。要件42）
	Held                        bool   // 全銘柄は true
}

// HeldStockItem は、条件を足すダイアログの銘柄の選択肢（利用者が保有している銘柄。要件45）。
type HeldStockItem struct {
	Code, Name string
	Currency   Currency
}

// AlertConditionList は、条件の一覧の API の中身。Items は要件40 の並び、HeldStocks は銘柄コードの昇順。どちらも0件のときは空のスライス。
type AlertConditionList struct {
	Items      []AlertConditionItem
	HeldStocks []HeldStockItem
}
