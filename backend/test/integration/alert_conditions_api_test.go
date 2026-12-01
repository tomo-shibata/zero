package integration

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/tomo-shibata/zero/backend/internal/application/command"
	"github.com/tomo-shibata/zero/backend/internal/application/query"
	"github.com/tomo-shibata/zero/backend/internal/infrastructure/persistence/read"
	"github.com/tomo-shibata/zero/backend/internal/infrastructure/persistence/write"
	"github.com/tomo-shibata/zero/backend/internal/infrastructure/router"
	"github.com/tomo-shibata/zero/backend/internal/interface/handler"
	"github.com/tomo-shibata/zero/backend/test/testdb"
)

// 仕様: 価格の変動の通知の要件（docs/requirements/price-alerts.md）の基準21（前半）・基準26・基準27（条件の分）・基準28・基準42（API の部分）・
// 基準43（API の部分）・基準47・基準54（条件を足す・条件を削除する）と、
// プラン（docs/plans/price-alerts/plan.md）4.5「API の形」（条件の3つ）・4.8 の PR③・5.1 の PR③ の行・5.2 の alert_conditions_api_test.go の行
// （400 の2つの理由・409・DELETE の {id}、99件で201、足した順、他人の保有、分割に合わせた値の境目）。
// 組み立ては 4.8 の境界のとおり:
//
//	read.NewAlertConditionsReader(pool) → query.NewListAlertConditions、
//	write.NewAlertConditionRepository(pool)・write.NewHoldingRepository(pool)（保有と通貨は ListHeldStocksOf）→ command.NewAddAlertCondition、
//	command.NewDeleteAlertCondition
//	→ handler.NewAlertConditionsHandler → router.New(router.Deps{AlertConditionsHandler: …}) を httptest で呼ぶ。
//
// ログイン中の利用者は DevUserID で決まる。書き込み（POST・DELETE）には、アプリの画面と同じオリジンの組（sameOriginHeaders）を付ける。
// 条件は、前提として SQL で直接入れる（足した日つき。price_alerts_fixtures_test.go の補助）。足す API の結果は、alert_conditions の行で確かめる。
// 今日は、ハンドラーが日本時間の今日（csvinput.TodayInJapan(time.Now())）を渡すので、実際の今日（2026-11-18 より後）になる。
// 分割に合わせた値の境目の日付は、今日より前（2026-11-10 など）か、今日より後（2099-01-05）にして、実行する日に左右されないようにする。

const (
	alertConditionsPath   = "/api/alert-conditions"
	invalidConditionJSON  = `{"error":"invalid_condition"}`
	stockNotHeldJSON      = `{"error":"stock_not_held"}`
	duplicateConditionJSN = `{"error":"duplicate_condition"}`
	limitReachedJSON      = `{"error":"condition_limit_reached"}`
	maxConditionsPerUser  = 100
)

// newAlertConditionsAPI は、pool の DB を使う条件の API（一覧・足す・削除）を、4.8 の境界のとおりに組み立てる。ログイン中の利用者は userID。
func newAlertConditionsAPI(pool *pgxpool.Pool, userID string) http.Handler {
	repo := write.NewAlertConditionRepository(pool)
	return router.New(router.Deps{
		AlertConditionsHandler: handler.NewAlertConditionsHandler(
			query.NewListAlertConditions(read.NewAlertConditionsReader(pool)),
			command.NewAddAlertCondition(repo, write.NewHoldingRepository(pool)),
			command.NewDeleteAlertCondition(repo),
		),
		DevUserID:    uuid.MustParse(userID),
		AllowedHosts: []string{allowedHost},
	})
}

// addConditionBody は、条件を足す API の本文。stockCode が空なら null（全銘柄）。
func addConditionBody(kind, scope, stockCode, direction, threshold string) string {
	var code any
	if stockCode != "" {
		code = stockCode
	}
	b, err := json.Marshal(map[string]any{"kind": kind, "scope": scope, "stockCode": code, "direction": direction, "threshold": threshold})
	if err != nil {
		panic(err) // map の JSON 化は失敗しない
	}
	return string(b)
}

// postCondition は、h に条件を足す要求を、アプリの画面と同じオリジンで送る。
func postCondition(t *testing.T, h http.Handler, kind, scope, stockCode, direction, threshold string) *httptest.ResponseRecorder {
	t.Helper()
	return servePostJSON(t, h, alertConditionsPath, addConditionBody(kind, scope, stockCode, direction, threshold), sameOriginHeaders())
}

func deleteConditionPath(id string) string { return alertConditionsPath + "/" + id }

// wantConditionItem は、一覧の応答の items の1件の期待値（4.5 の形）。全銘柄の条件は stockCode・stockName・currency が null。
// adjusted が空なら adjustedThreshold は null。
type wantConditionItem struct {
	id        int64
	kind      string
	scope     string
	stockCode string
	stockName string
	currency  string
	direction string
	threshold string
	adjusted  string
	held      bool
}

func jsonStringOrNull(s string) string {
	if s == "" {
		return "null"
	}
	return fmt.Sprintf("%q", s)
}

func (w wantConditionItem) json() string {
	return fmt.Sprintf(`{"id": %q, "kind": %q, "scope": %q, "stockCode": %s, "stockName": %s, "currency": %s,
		"direction": %q, "threshold": %q, "adjustedThreshold": %s, "held": %t}`,
		idString(w.id), w.kind, w.scope, jsonStringOrNull(w.stockCode), jsonStringOrNull(w.stockName), jsonStringOrNull(w.currency),
		w.direction, w.threshold, jsonStringOrNull(w.adjusted), w.held)
}

// conditionListJSON は、一覧の応答の本文（items と heldStocks）。heldStocks は {code, name, currency} の JSON の文字列の並び。
func conditionListJSON(items []wantConditionItem, heldStocks ...string) string {
	parts := make([]string, len(items))
	for i, it := range items {
		parts[i] = it.json()
	}
	return fmt.Sprintf(`{"items": [%s], "heldStocks": [%s]}`, strings.Join(parts, ","), strings.Join(heldStocks, ","))
}

func heldStockJSON(code, name, currency string) string {
	return fmt.Sprintf(`{"code": %q, "name": %q, "currency": %q}`, code, name, currency)
}

// storedCondition は、alert_conditions の1行のうち、テストで確かめる値（threshold は 0.01 単位の整数）。
type storedCondition struct {
	id                  int64
	userID              string
	kind                string
	scope               string
	stockCode           string
	direction           string
	thresholdHundredths int64
}

func readConditions(t *testing.T, pool *pgxpool.Pool) []storedCondition {
	t.Helper()
	rows, err := pool.Query(t.Context(),
		`SELECT id, user_id::text, kind, scope, stock_code, direction, (threshold * 100)::bigint FROM alert_conditions ORDER BY id`)
	if err != nil {
		t.Fatalf("alert_conditions を読めない: %v", err)
	}
	defer rows.Close()
	var got []storedCondition
	for rows.Next() {
		var c storedCondition
		if err := rows.Scan(&c.id, &c.userID, &c.kind, &c.scope, &c.stockCode, &c.direction, &c.thresholdHundredths); err != nil {
			t.Fatalf("alert_conditions を読めない: %v", err)
		}
		got = append(got, c)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("alert_conditions を読めない: %v", err)
	}
	return got
}

func conditionCountOf(t *testing.T, pool *pgxpool.Pool, userID string) int {
	t.Helper()
	return countRows(t, pool, "SELECT count(*) FROM alert_conditions WHERE user_id = $1::uuid", userID)
}

// insertManyConditions は、利用者 userID に、7203・決めた価格・以上・1〜count の条件を count 件入れる（足す API の件数の上限の前提）。
func insertManyConditions(t *testing.T, pool *pgxpool.Pool, userID string, count int) {
	t.Helper()
	if _, err := pool.Exec(t.Context(),
		`INSERT INTO alert_conditions (user_id, kind, scope, stock_code, direction, threshold)
		 SELECT $1::uuid, 'price', 'stock', '7203', 'above', g FROM generate_series(1, $2::int) AS g`,
		userID, count,
	); err != nil {
		t.Fatalf("条件を %d 件入れられない: %v", count, err)
	}
}

// 基準21（前半。要件20）: Aが 7203「買 2,500円 100株」で、終値（直接）2026-11-10 1,875円がある状態で、同じオリジンの POST で
// 条件（全銘柄・取得価格から 20% 以上 下がったら）を足す → 201 と {"id":"<足した条件の id>"} で、条件は1件でき、通知（notifications）は0行・判定の結果（alert_judgments）も0行
// （条件を足す API が判定を呼ぶ実装で落ちる。1,875円は -25.0% で当てはまってしまう終値）。
func Test基準21_条件を足してもその場では判定せず通知は0件のまま(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertBuy(t, pool, seedUserA, "7203", 100, "2500")
	insertClosePrice(t, pool, "7203", "2026-11-10", "1875")
	h := newAlertConditionsAPI(pool, seedUserA)

	rec := postCondition(t, h, "cost", "all", "", "down", "20")

	got := readConditions(t, pool)
	if len(got) != 1 {
		t.Fatalf("alert_conditions の行数: got %d, want 1（%+v）", len(got), got)
	}
	assertJSONResponse(t, rec, http.StatusCreated, fmt.Sprintf(`{"id": %q}`, idString(got[0].id)))
	want := storedCondition{id: got[0].id, userID: seedUserA, kind: "cost", scope: "all", stockCode: "", direction: "down", thresholdHundredths: 2000}
	if got[0] != want {
		t.Errorf("足した条件: got %+v, want %+v", got[0], want)
	}
	if n := countRows(t, pool, "SELECT count(*) FROM notifications"); n != 0 {
		t.Errorf("notifications の行数: got %d, want 0（条件を足したときは判定しない）", n)
	}
	if n := countRows(t, pool, "SELECT count(*) FROM alert_judgments"); n != 0 {
		t.Errorf("alert_judgments の行数: got %d, want 0（条件を足したときは判定しない）", n)
	}
}

// 基準26（要件6）: Aの条件が100件 → 101件目の POST は 409 と {"error":"condition_limit_reached"}、件数は100のまま。
func Test基準26_条件が100件あるとき足せず_condition_limit_reachedで拒否する(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertManyConditions(t, pool, seedUserA, maxConditionsPerUser)
	h := newAlertConditionsAPI(pool, seedUserA)

	rec := postCondition(t, h, "cost", "all", "", "down", "20")

	assertJSONResponse(t, rec, http.StatusConflict, limitReachedJSON)
	if n := conditionCountOf(t, pool, seedUserA); n != maxConditionsPerUser {
		t.Errorf("Aの条件の件数: got %d, want %d（足されない）", n, maxConditionsPerUser)
	}
}

// 5.2（要件6 の境目）: 99件ある状態で POST → 201 で、件数は100（上限を99件にした実装で落ちる）。
// 別の利用者Bの条件は数えない（Bに100件あっても、Aは足せる）。
func Test補助_条件が99件あるとき足せて100件になる_他の利用者の件数は数えない(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertManyConditions(t, pool, seedUserA, maxConditionsPerUser-1)
	insertManyConditions(t, pool, seedUserB, maxConditionsPerUser)
	h := newAlertConditionsAPI(pool, seedUserA)

	rec := postCondition(t, h, "cost", "all", "", "down", "20")

	if rec.Code != http.StatusCreated {
		t.Fatalf("ステータス: got %d, want 201\n本文: %s", rec.Code, rec.Body.Bytes())
	}
	if n := conditionCountOf(t, pool, seedUserA); n != maxConditionsPerUser {
		t.Errorf("Aの条件の件数: got %d, want %d", n, maxConditionsPerUser)
	}
}

// 要件6（同時に足したとき。プラン 4.2 の利用者の行のロック）: 99件ある状態で、違う条件の POST を2つ、そろえて同時に送ると、
// 201 と 409 {"error":"condition_limit_reached"} が1件ずつで、件数は100（ロックがないと、どちらも件数99を見て、101件になる）。
// 競り合いは1回では起きないことがあるので、同じ確かめを 30 回繰り返す（毎回、足した2件を消して99件に戻す）。
func Test補助_条件が99件のとき同時に2つ足すと1つだけ足せて100件になる(t *testing.T) {
	t.Parallel()
	const rounds = 30
	pool := testdb.New(t)
	insertManyConditions(t, pool, seedUserA, maxConditionsPerUser-1)
	h := newAlertConditionsAPI(pool, seedUserA)

	for round := 1; round <= rounds; round++ {
		start := make(chan struct{})
		recs := make([]*httptest.ResponseRecorder, 2)
		var wg sync.WaitGroup
		for i, threshold := range []string{"20", "25"} {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				recs[i] = postCondition(t, h, "cost", "all", "", "down", threshold)
			}()
		}
		close(start)
		wg.Wait()

		created, limited := 0, 0
		for _, rec := range recs {
			switch rec.Code {
			case http.StatusCreated:
				created++
			case http.StatusConflict:
				limited++
				assertJSONResponse(t, rec, http.StatusConflict, limitReachedJSON)
			default:
				t.Errorf("%d 回目: 想定外のステータス: got %d\n本文: %s", round, rec.Code, rec.Body.Bytes())
			}
		}
		if created != 1 || limited != 1 {
			t.Errorf("%d 回目: 201 の数 %d・409 の数 %d: want それぞれ 1", round, created, limited)
		}
		if n := conditionCountOf(t, pool, seedUserA); n != maxConditionsPerUser {
			t.Errorf("%d 回目: Aの条件の件数: got %d, want %d（上限を超えない）", round, n, maxConditionsPerUser)
		}
		if _, err := pool.Exec(t.Context(), "DELETE FROM alert_conditions WHERE user_id = $1::uuid AND kind = 'cost'", seedUserA); err != nil {
			t.Fatalf("足した条件を消せない: %v", err)
		}
		if t.Failed() {
			return
		}
	}
}

// 基準27（要件1・要件52 のうち条件の分）: Aの条件: 全銘柄・取得価格から 20% 以上 下がったら、Bの条件: 全銘柄・取得価格から 30% 以上 下がったら。
// → Aが条件の一覧を取得すると、Aの条件1件だけが返る（Bの条件は出ない）。heldStocks はAの保有（7203）だけ（Bの保有 6758 は出ない）。
func Test基準27_条件は利用者ごとで他の利用者の条件は一覧に出ない(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertBuy(t, pool, seedUserA, "7203", 100, "2500")
	insertBuy(t, pool, seedUserB, "6758", 100, "3000")
	idA := insertAllCondition(t, pool, seedUserA, "cost", "down", "20")
	insertAllCondition(t, pool, seedUserB, "cost", "down", "30")
	h := newAlertConditionsAPI(pool, seedUserA)

	rec := serveGet(t, h, alertConditionsPath, allowedHost)

	assertJSONResponse(t, rec, http.StatusOK, conditionListJSON(
		[]wantConditionItem{{id: idA, kind: "cost", scope: "all", direction: "down", threshold: "20.0", held: true}},
		heldStockJSON("7203", "トヨタ自動車", "JPY"),
	))
}

// 5.2（4.5 の形）: 条件も保有もない利用者の一覧は {"items":[],"heldStocks":[]}（null でなく空の配列）。
func Test補助_条件も保有もないとき一覧は空の配列(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	h := newAlertConditionsAPI(pool, seedUserA)

	assertJSONResponse(t, serveGet(t, h, alertConditionsPath, allowedHost), http.StatusOK, `{"items":[],"heldStocks":[]}`)
}

// 基準28（要件52）: Bの条件が1件 → Aがその条件の削除を要求すると HTTP 404 で、Bの条件は残る。
func Test基準28_他の利用者の条件の削除は404で何も消さない(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	idB := insertAllCondition(t, pool, seedUserB, "cost", "down", "30")
	h := newAlertConditionsAPI(pool, seedUserA)

	rec := serveDelete(t, h, deleteConditionPath(idString(idB)), sameOriginHeaders())

	if rec.Code != http.StatusNotFound {
		t.Errorf("ステータス: got %d, want 404\n本文: %s", rec.Code, rec.Body.Bytes())
	}
	got := readConditions(t, pool)
	if len(got) != 1 || got[0].id != idB || got[0].userID != seedUserB {
		t.Errorf("alert_conditions: got %+v, want Bの条件 %d が残る", got, idB)
	}
}

// 基準47（要件44）: Aの条件が1件 → Aがその条件の削除を2回要求すると、どちらも 204（2回目はすでに削除されていた条件）で、条件は0件。
func Test基準47_同じ条件の削除を2回要求してもどちらも204で条件は0件(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	id := insertAllCondition(t, pool, seedUserA, "cost", "down", "20")
	insertAllCondition(t, pool, seedUserB, "cost", "down", "20")
	h := newAlertConditionsAPI(pool, seedUserA)

	first := serveDelete(t, h, deleteConditionPath(idString(id)), sameOriginHeaders())
	second := serveDelete(t, h, deleteConditionPath(idString(id)), sameOriginHeaders())

	assertNoContent(t, first)
	assertNoContent(t, second)
	if n := conditionCountOf(t, pool, seedUserA); n != 0 {
		t.Errorf("Aの条件の件数: got %d, want 0", n)
	}
	if n := conditionCountOf(t, pool, seedUserB); n != 1 {
		t.Errorf("Bの条件の件数: got %d, want 1（Aの削除でBの条件は消えない）", n)
	}
}

// 基準45（要件7・要件23）: Aの条件（全銘柄・取得価格から 20% 以上 下がったら）と、その条件の ID を conditionId にもつAの通知1件（見ていない）があるとき、
// 同じオリジンの DELETE → 204 で、条件は0件になるが、通知の行は残り、kind・threshold・close_price・details は前と同じ
// （削除で通知も消す実装・通知の中身を書き換える実装で落ちる）。
func Test基準45_条件を削除しても通知は残り中身は前と同じ(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertBuy(t, pool, seedUserA, "7203", 100, "2500")
	id := insertAllCondition(t, pool, seedUserA, "cost", "down", "20")
	insertNotif(t, pool, notifSeed{conditionID: id, tradingDate: "2026-11-10"})
	before := readNotifications(t, pool)
	if len(before) != 1 {
		t.Fatalf("前提の通知の行数: got %d, want 1（%+v）", len(before), before)
	}
	h := newAlertConditionsAPI(pool, seedUserA)

	rec := serveDelete(t, h, deleteConditionPath(idString(id)), sameOriginHeaders())

	assertNoContent(t, rec)
	if n := conditionCountOf(t, pool, seedUserA); n != 0 {
		t.Errorf("Aの条件の件数: got %d, want 0", n)
	}
	after := readNotifications(t, pool)
	if len(after) != 1 {
		t.Fatalf("notifications の行数: got %d, want 1（条件を削除しても通知は残る）\n got %+v", len(after), after)
	}
	if after[0] != before[0] {
		t.Errorf("通知の中身（kind・threshold・close_price・details など）が変わった:\n got %+v\nwant %+v", after[0], before[0])
	}
}

// 要件44・5.2: {id} が正の整数でないとき（abc・0・負の数・小数・int64 を超える数）は 404 で、条件は消えない。
func Test補助_削除のidが正の整数でなければ404で何も消さない(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertAllCondition(t, pool, seedUserA, "cost", "down", "20")
	h := newAlertConditionsAPI(pool, seedUserA)

	for _, id := range []string{"abc", "0", "-1", "1.5", "9223372036854775808"} {
		t.Run("id_"+id, func(t *testing.T) {
			t.Parallel()
			rec := serveDelete(t, h, deleteConditionPath(id), sameOriginHeaders())

			if rec.Code != http.StatusNotFound {
				t.Errorf("DELETE %s のステータス: got %d, want 404\n本文: %s", id, rec.Code, rec.Body.Bytes())
			}
			if n := conditionCountOf(t, pool, seedUserA); n != 1 {
				t.Errorf("Aの条件の件数: got %d, want 1", n)
			}
		})
	}
}

// 基準42（要件39・要件40・要件45。API の部分）: Aが 7203・6758・AAPL を保有（9984 は保有していない）。次の順に足した条件:
// AAPL・含み益が 300.00ドル 以上になったら、全銘柄・取得価格から 20% 以上 下がったら、7203・3,000円 以上になったら、
// 全銘柄・前の取引日から 2.5% 以上 動いたら（上がっても下がっても）、9984・8,000円 以上になったら。
// → items の並びは、全銘柄の条件（足した順）→ 銘柄コードの昇順（7203・9984・AAPL）。held は 9984 だけ false（全銘柄の条件は true）。
// threshold の形は % が小数1桁・円の価格が小数1桁・ドルの金額が小数2桁。heldStocks は 6758・7203・AAPL の順（9984 は出ない）。
func Test基準42_条件の一覧は全銘柄が先から銘柄コードの昇順でheldとheldStocksを返す(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertStock(t, pool, "AAPL", "Apple", currencyUSD)
	insertBuy(t, pool, seedUserA, "7203", 100, "2500")
	insertBuy(t, pool, seedUserA, "6758", 100, "3000")
	insertBuy(t, pool, seedUserA, "AAPL", 10, "150.00")
	idAapl := insertStockCondition(t, pool, seedUserA, "pnl", "AAPL", "gain", "300")
	idCost := insertAllCondition(t, pool, seedUserA, "cost", "down", "20")
	idToyota := insertStockCondition(t, pool, seedUserA, "price", "7203", "above", "3000")
	idPrev := insertAllCondition(t, pool, seedUserA, "prev", "either", "2.5")
	idSoftbank := insertStockCondition(t, pool, seedUserA, "price", "9984", "above", "8000")
	h := newAlertConditionsAPI(pool, seedUserA)

	rec := serveGet(t, h, alertConditionsPath, allowedHost)

	assertJSONResponse(t, rec, http.StatusOK, conditionListJSON(
		[]wantConditionItem{
			{id: idCost, kind: "cost", scope: "all", direction: "down", threshold: "20.0", held: true},
			{id: idPrev, kind: "prev", scope: "all", direction: "either", threshold: "2.5", held: true},
			{id: idToyota, kind: "price", scope: "stock", stockCode: "7203", stockName: "トヨタ自動車", currency: "JPY", direction: "above", threshold: "3000.0", held: true},
			{id: idSoftbank, kind: "price", scope: "stock", stockCode: "9984", stockName: "ソフトバンクグループ", currency: "JPY", direction: "above", threshold: "8000.0", held: false},
			{id: idAapl, kind: "pnl", scope: "stock", stockCode: "AAPL", stockName: "Apple", currency: "USD", direction: "gain", threshold: "300.00", held: true},
		},
		heldStockJSON("6758", "ソニーグループ", "JPY"),
		heldStockJSON("7203", "トヨタ自動車", "JPY"),
		heldStockJSON("AAPL", "Apple", "USD"),
	))
}

// 要件10・要件42・要件45（API の部分）: Aが 7203 を買って売り切り（保有していない）、6758 を保有。条件: 7203・3,000円 以上になったら。
// → items[0].held は false（売買履歴があっても、保有していなければ false）で、heldStocks は 6758 だけ（売り切った 7203 は出ない）。
func Test補助_売り切った銘柄の条件はheldがfalseでheldStocksに出ない(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertBuy(t, pool, seedUserA, "7203", 100, "2500")
	insertTrade(t, pool, seedUserA, "7203", "sell", 100, "2800", "2026-02-01")
	insertBuy(t, pool, seedUserA, "6758", 100, "3000")
	id := insertStockCondition(t, pool, seedUserA, "price", "7203", "above", "3000")
	h := newAlertConditionsAPI(pool, seedUserA)

	rec := serveGet(t, h, alertConditionsPath, allowedHost)

	assertJSONResponse(t, rec, http.StatusOK, conditionListJSON(
		[]wantConditionItem{{id: id, kind: "price", scope: "stock", stockCode: "7203", stockName: "トヨタ自動車", currency: "JPY", direction: "above", threshold: "3000.0", held: false}},
		heldStockJSON("6758", "ソニーグループ", "JPY"),
	))
}

// 基準43（要件42。API の部分）: Aが 7203 を保有、条件: 7203・8,000円 以上になったら（2026-11-02）、7203 の分割 1→3 2026-11-10
// → adjustedThreshold が "2666.7"（8,000 ÷ 3 = 2666.66…。単価の形で小数1桁）、threshold は "8000.0" のまま。
func Test基準43_分割の後の決めた価格はadjustedThresholdに割った値を返す(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertBuy(t, pool, seedUserA, "7203", 100, "2500")
	id := insertAlertConditionOn(t, pool, seedUserA, "price", "stock", "7203", "above", "8000", "2026-11-02")
	insertStockSplit(t, pool, "7203", "2026-11-10", 3)
	h := newAlertConditionsAPI(pool, seedUserA)

	rec := serveGet(t, h, alertConditionsPath, allowedHost)

	assertJSONResponse(t, rec, http.StatusOK, conditionListJSON(
		[]wantConditionItem{{id: id, kind: "price", scope: "stock", stockCode: "7203", stockName: "トヨタ自動車", currency: "JPY", direction: "above", threshold: "8000.0", adjusted: "2666.7", held: true}},
		heldStockJSON("7203", "トヨタ自動車", "JPY"),
	))
}

// 5.2（要件42 の「足した日より後」と「今日まで」。要件15）: 決めた価格の条件 7203・8,000円 以上の adjustedThreshold の境目。
// 足した日と同じ日の分割・足した日より前の分割・今日より後の分割（2099-01-05）では割らず null。足した日の翌日の分割（今日より前）は割って "4000.0"。
// 複数の分割は株数の積で割る（1→2 と 1→3 で 8,000 ÷ 6 = 1333.33… → "1333.3"）。
func Test補助_分割に合わせた値は足した日より後で今日までの分割だけで割る(t *testing.T) {
	t.Parallel()
	type split struct {
		date  string
		ratio int64
	}
	for _, tc := range []struct {
		name   string
		usd    bool // true なら AAPL・150.25ドル、false なら 7203・8,000円
		addedO string
		splits []split
		want   string // 空なら null
	}{
		{"足した日と同じ日の分割は割らない", false, "2026-11-10", []split{{"2026-11-10", 2}}, ""},
		{"足した日より前の分割は割らない", false, "2026-11-10", []split{{"2026-11-09", 2}}, ""},
		{"今日より後の分割は割らない", false, "2026-11-02", []split{{"2099-01-05", 2}}, ""},
		{"足した日の翌日の分割は割る", false, "2026-11-10", []split{{"2026-11-11", 2}}, "4000.0"},
		{"複数の分割は株数の積で割る", false, "2026-11-02", []split{{"2026-11-10", 2}, {"2026-11-12", 3}}, "1333.3"},
		// ドルの決めた価格の adjustedThreshold は小数2桁（150.25 ÷ 3 = 50.083… → "50.08"。円の価格の小数1桁にしない）。
		{"ドルの価格は小数2桁で割る", true, "2026-11-02", []split{{"2026-11-10", 3}}, "50.08"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			pool := testdb.New(t)
			code, name, currency, threshold, shownThreshold := "7203", "トヨタ自動車", "JPY", "8000", "8000.0"
			if tc.usd {
				code, name, currency, threshold, shownThreshold = "AAPL", "Apple", "USD", "150.25", "150.25"
				insertStock(t, pool, code, name, currencyUSD)
			}
			insertBuy(t, pool, seedUserA, code, 100, "2500")
			id := insertAlertConditionOn(t, pool, seedUserA, "price", "stock", code, "above", threshold, tc.addedO)
			for _, s := range tc.splits {
				insertStockSplit(t, pool, code, s.date, s.ratio)
			}
			h := newAlertConditionsAPI(pool, seedUserA)

			rec := serveGet(t, h, alertConditionsPath, allowedHost)

			assertJSONResponse(t, rec, http.StatusOK, conditionListJSON(
				[]wantConditionItem{{id: id, kind: "price", scope: "stock", stockCode: code, stockName: name, currency: currency, direction: "above", threshold: shownThreshold, adjusted: tc.want, held: true}},
				heldStockJSON(code, name, currency),
			))
		})
	}
}

// 5.2（要件45・要件52）: Bが 9984 を保有しているとき、Aの heldStocks に 9984 はなく（Aの保有 7203 だけ）、
// Aの 9984 の条件（直接入れた 9984・8,000円 以上）の held は false。Aの 9984 の POST（値を変えた 9984・9,000円 以上。同じ条件の 409 と重ねない）は
// 400 と {"error":"stock_not_held"} で、条件は増えない。
func Test補助_他の利用者の保有は自分の保有にならない(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertBuy(t, pool, seedUserA, "7203", 100, "2500")
	insertBuy(t, pool, seedUserB, "9984", 10, "3000")
	id := insertStockCondition(t, pool, seedUserA, "price", "9984", "above", "8000")
	h := newAlertConditionsAPI(pool, seedUserA)

	list := serveGet(t, h, alertConditionsPath, allowedHost)
	post := postCondition(t, h, "price", "stock", "9984", "above", "9000")

	assertJSONResponse(t, list, http.StatusOK, conditionListJSON(
		[]wantConditionItem{{id: id, kind: "price", scope: "stock", stockCode: "9984", stockName: "ソフトバンクグループ", currency: "JPY", direction: "above", threshold: "8000.0", held: false}},
		heldStockJSON("7203", "トヨタ自動車", "JPY"),
	))
	assertJSONResponse(t, post, http.StatusBadRequest, stockNotHeldJSON)
	if n := conditionCountOf(t, pool, seedUserA); n != 1 {
		t.Errorf("Aの条件の件数: got %d, want 1（足されない）", n)
	}
}

// 5.2（4.5 の表。要件10 の「保有していない」）: 1銘柄の条件で、その銘柄を保有していない（売買履歴がない・売り切った）とき、400 と {"error":"stock_not_held"}。条件は増えない。
func Test補助_保有していない銘柄の1銘柄の条件は400_stock_not_held(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertBuy(t, pool, seedUserA, "7203", 100, "2500")
	insertTrade(t, pool, seedUserA, "7203", "sell", 100, "2800", "2026-02-01") // 売り切った
	h := newAlertConditionsAPI(pool, seedUserA)

	for _, tc := range []struct {
		name  string
		stock string
	}{
		{"売買履歴がない銘柄", "9984"},
		{"売り切った銘柄", "7203"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			rec := postCondition(t, h, "price", "stock", tc.stock, "above", "3000")

			assertJSONResponse(t, rec, http.StatusBadRequest, stockNotHeldJSON)
			if n := conditionCountOf(t, pool, seedUserA); n != 0 {
				t.Errorf("Aの条件の件数: got %d, want 0（足されない）", n)
			}
		})
	}
}

// 5.2（4.5 の表）: 種類・対象・向きの組み合わせの誤りと、値の形・範囲・精度の誤りは 400 と {"error":"invalid_condition"} で、条件は増えない。
// 組み合わせ: 金額の種類・決めた価格の種類で全銘柄、最高値からで上がった、取得価格からで以上、全銘柄なのに銘柄コードがある、1銘柄なのに銘柄コードがない、知らない種類・対象・向き。
// 値: "20.005"（第3位）・"abc"・空・"0"・"-5"・% の範囲外（下がったの 100、% の精度の "20.05"）。
func Test補助_条件の組み合わせと値の誤りは400_invalid_conditionで足さない(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertBuy(t, pool, seedUserA, "7203", 100, "2500")
	h := newAlertConditionsAPI(pool, seedUserA)

	for _, tc := range []struct {
		name                                         string
		kind, scope, stockCode, direction, threshold string
	}{
		{"含み損益の金額で全銘柄", "pnl", "all", "", "loss", "100000"},
		{"決めた価格で全銘柄", "price", "all", "", "above", "3000"},
		{"最高値からで上がった", "peak", "all", "", "up", "20"},
		{"取得価格からで以上", "cost", "all", "", "above", "20"},
		{"決めた価格で下がった", "price", "stock", "7203", "down", "3000"},
		{"全銘柄なのに銘柄コードがある", "cost", "all", "7203", "down", "20"},
		{"1銘柄なのに銘柄コードがない", "price", "stock", "", "above", "3000"},
		{"知らない種類", "unknown", "all", "", "down", "20"},
		{"知らない対象", "cost", "everyone", "", "down", "20"},
		{"知らない向き", "cost", "all", "", "sideways", "20"},
		{"値が小数第3位", "cost", "all", "", "down", "20.005"},
		{"値が数でない", "cost", "all", "", "down", "abc"},
		{"値が空", "cost", "all", "", "down", ""},
		{"値が0", "cost", "all", "", "down", "0"},
		{"値が負の数", "cost", "all", "", "down", "-5"},
		{"下がったの % が100", "cost", "all", "", "down", "100"},
		{"% の精度が小数第2位", "cost", "all", "", "down", "20.05"},
		{"円の価格が小数第2位", "price", "stock", "7203", "above", "3000.25"},
		{"円の金額が小数", "pnl", "stock", "7203", "loss", "100000.5"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			rec := postCondition(t, h, tc.kind, tc.scope, tc.stockCode, tc.direction, tc.threshold)

			assertJSONResponse(t, rec, http.StatusBadRequest, invalidConditionJSON)
			if n := conditionCountOf(t, pool, seedUserA); n != 0 {
				t.Errorf("Aの条件の件数: got %d, want 0（足されない）", n)
			}
		})
	}
}

// 要件4（値の範囲と精度の両端）: 両端の内側は 201 で足せる。% は 0.1〜99.9（下がった）・0.1〜1,000（上がった）、円の金額は 1〜1,000,000,000、
// ドルの金額は 0.01〜10,000,000、円の価格は 0.1〜99,999,999.9、ドルの価格は 0.01〜99,999,999.99。外側（0 側と上限の1つ上）は 400 invalid_condition。
// 条件は重ならない組（種類・向き・値）にする。
func Test補助_要件4_値の範囲の両端の内側は足せて外側は400(t *testing.T) { //nolint:tparallel // サブテストは同じ DB で条件の件数を前と比べるので、順に動かす
	t.Parallel()
	pool := testdb.New(t)
	insertStock(t, pool, "AAPL", "Apple", currencyUSD)
	insertBuy(t, pool, seedUserA, "7203", 100, "2500")
	insertBuy(t, pool, seedUserA, "AAPL", 10, "150.00")
	h := newAlertConditionsAPI(pool, seedUserA)

	type c struct {
		name                                         string
		kind, scope, stockCode, direction, threshold string
		ok                                           bool
	}
	for _, tc := range []c{
		{"下がったの % 0.1", "cost", "all", "", "down", "0.1", true},
		{"下がったの % 99.9", "cost", "all", "", "down", "99.9", true},
		{"下がったの % 0.0", "cost", "all", "", "down", "0.0", false},
		{"下がったの % 99.95", "cost", "all", "", "down", "99.95", false},
		{"上がったの % 1000", "cost", "all", "", "up", "1000", true},
		{"上がったの % 1000.1", "cost", "all", "", "up", "1000.1", false},
		{"動いたの % 1000", "prev", "all", "", "either", "1000", true},
		{"円の金額 1", "pnl", "stock", "7203", "loss", "1", true},
		{"円の金額 1000000000", "pnl", "stock", "7203", "gain", "1000000000", true},
		{"円の金額 1000000001", "pnl", "stock", "7203", "gain", "1000000001", false},
		{"円の金額 0.5", "pnl", "stock", "7203", "loss", "0.5", false},
		{"ドルの金額 0.01", "pnl", "stock", "AAPL", "loss", "0.01", true},
		{"ドルの金額 10000000", "pnl", "stock", "AAPL", "gain", "10000000", true},
		{"ドルの金額 10000000.01", "pnl", "stock", "AAPL", "gain", "10000000.01", false},
		{"ドルの金額 0.001", "pnl", "stock", "AAPL", "loss", "0.001", false},
		{"円の価格 0.1", "price", "stock", "7203", "below", "0.1", true},
		{"円の価格 99999999.9", "price", "stock", "7203", "above", "99999999.9", true},
		{"円の価格 100000000", "price", "stock", "7203", "above", "100000000", false},
		{"円の価格 0.05", "price", "stock", "7203", "below", "0.05", false},
		{"ドルの価格 0.01", "price", "stock", "AAPL", "below", "0.01", true},
		{"ドルの価格 99999999.99", "price", "stock", "AAPL", "above", "99999999.99", true},
		{"ドルの価格 100000000", "price", "stock", "AAPL", "above", "100000000", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := conditionCountOf(t, pool, seedUserA)

			rec := postCondition(t, h, tc.kind, tc.scope, tc.stockCode, tc.direction, tc.threshold)

			wantCount := before
			if tc.ok {
				wantCount++
				if rec.Code != http.StatusCreated {
					t.Errorf("ステータス: got %d, want 201\n本文: %s", rec.Code, rec.Body.Bytes())
				}
			} else {
				assertJSONResponse(t, rec, http.StatusBadRequest, invalidConditionJSON)
			}
			if n := conditionCountOf(t, pool, seedUserA); n != wantCount {
				t.Errorf("Aの条件の件数: got %d, want %d", n, wantCount)
			}
		})
	}
}

// 要件5・5.2（4.5 の表）: 同じ条件（種類・対象・向き・値が同じ）を足すと 409 と {"error":"duplicate_condition"}。
// 値は数として比べる（直接入れた 20 に、"20.0" で足しても同じ条件）。向きや値が違えば足せる。他の利用者の同じ条件は重ならない。
func Test補助_同じ条件は409_duplicate_conditionで足せず向きや値が違えば足せる(t *testing.T) { //nolint:tparallel // サブテストは同じ DB で条件の件数を前と比べるので、順に動かす
	t.Parallel()
	pool := testdb.New(t)
	insertAllCondition(t, pool, seedUserA, "cost", "down", "20")
	insertAllCondition(t, pool, seedUserB, "cost", "up", "20")
	h := newAlertConditionsAPI(pool, seedUserA)

	for _, tc := range []struct {
		name      string
		direction string
		threshold string
		want      int
	}{
		{"値の書き方だけ違う 20.0", "down", "20.0", http.StatusConflict},
		{"同じ 20", "down", "20", http.StatusConflict},
		{"値が違う 25", "down", "25", http.StatusCreated},
		{"向きが違う 上がった 20（Bの同じ条件は重ならない）", "up", "20", http.StatusCreated},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := postCondition(t, h, "cost", "all", "", tc.direction, tc.threshold)

			if tc.want == http.StatusConflict {
				assertJSONResponse(t, rec, http.StatusConflict, duplicateConditionJSN)
			} else if rec.Code != tc.want {
				t.Errorf("ステータス: got %d, want %d\n本文: %s", rec.Code, tc.want, rec.Body.Bytes())
			}
		})
	}
	if n := conditionCountOf(t, pool, seedUserA); n != 3 {
		t.Errorf("Aの条件の件数: got %d, want 3（直接入れた1件と、足せた2件）", n)
	}
}

// 要件40・5.2（足した順）: 全銘柄・前の取引日から 5% 動いた → 全銘柄・取得価格から 20% 下がった、の順に足すと items はその順（種類で並べる実装で落ちる）。
// 7203・3,500円 以上 → 7203・3,000円 以上、の順に足すと、その順（値で並べる実装で落ちる）。足す API で足して、一覧の API で読む。
func Test補助_条件の一覧は同じ対象の中で足した順(t *testing.T) {
	t.Parallel()
	pool := testdb.New(t)
	insertBuy(t, pool, seedUserA, "7203", 100, "2500")
	h := newAlertConditionsAPI(pool, seedUserA)
	for _, c := range []struct{ kind, scope, stockCode, direction, threshold string }{
		{"prev", "all", "", "either", "5"},
		{"cost", "all", "", "down", "20"},
		{"price", "stock", "7203", "above", "3500"},
		{"price", "stock", "7203", "above", "3000"},
	} {
		if rec := postCondition(t, h, c.kind, c.scope, c.stockCode, c.direction, c.threshold); rec.Code != http.StatusCreated {
			t.Fatalf("条件 %+v を足せない: %d\n本文: %s", c, rec.Code, rec.Body.Bytes())
		}
	}

	rec := serveGet(t, h, alertConditionsPath, allowedHost)

	var list struct {
		Items []struct {
			Kind      string `json:"kind"`
			Threshold string `json:"threshold"`
		} `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatalf("一覧の本文を読めない: %v\n本文: %s", err, rec.Body.Bytes())
	}
	var got []string
	for _, it := range list.Items {
		got = append(got, it.Kind+":"+it.Threshold)
	}
	want := []string{"prev:5.0", "cost:20.0", "price:3500.0", "price:3000.0"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("items の並び（種類:値）:\n got %v\nwant %v", got, want)
	}
}

// 基準54（非機能1 のうち条件を足す・条件を削除する）: 条件を足す POST と条件を削除する DELETE を、(a) Origin: http://evil.example（Sec-Fetch-Site なし）
// (b) Sec-Fetch-Site: cross-site (c) Sec-Fetch-Site: same-site で要求すると、どれも 403 と {"error":"forbidden"} で、条件は変わらない。
// 最後に、アプリの画面と同じオリジンの組で同じ要求をすると、POST は 201、DELETE は 204 で受け付けられる。
func Test基準54_条件を足す削除するは別のオリジンからの要求を拒否し同じオリジンの要求は受け付ける(t *testing.T) {
	// サブテストを並列にしない（拒否を先に、受け付けを最後に順に送る）ので、このテスト自体も並列にしない。
	pool := testdb.New(t)
	id := insertAllCondition(t, pool, seedUserA, "cost", "down", "30")
	h := newAlertConditionsAPI(pool, seedUserA)
	body := addConditionBody("cost", "all", "", "down", "20")

	rejected := []struct {
		name    string
		headers map[string]string
	}{
		{"拒否a_Originがevil_exampleでSec_Fetch_Siteなし", map[string]string{"Origin": evilOrigin}},
		{"拒否b_Sec_Fetch_Siteがcross_site", map[string]string{"Origin": appOrigin, secFetchSiteField: "cross-site"}},
		{"拒否c_Sec_Fetch_Siteがsame_site", map[string]string{"Origin": appOrigin, secFetchSiteField: "same-site"}},
	}
	for _, tc := range rejected {
		t.Run(tc.name+"のPOSTは403で条件は増えない", func(t *testing.T) {
			rec := servePostJSON(t, h, alertConditionsPath, body, tc.headers)

			assertJSONResponse(t, rec, http.StatusForbidden, forbiddenJSON)
			if n := conditionCountOf(t, pool, seedUserA); n != 1 {
				t.Errorf("Aの条件の件数: got %d, want 1（拒否したので変わらない）", n)
			}
		})
		t.Run(tc.name+"のDELETEは403で条件は消えない", func(t *testing.T) {
			rec := serveDelete(t, h, deleteConditionPath(idString(id)), tc.headers)

			assertJSONResponse(t, rec, http.StatusForbidden, forbiddenJSON)
			if n := conditionCountOf(t, pool, seedUserA); n != 1 {
				t.Errorf("Aの条件の件数: got %d, want 1（拒否したので変わらない）", n)
			}
		})
	}

	t.Run("受け付けの組はPOSTが201", func(t *testing.T) {
		rec := servePostJSON(t, h, alertConditionsPath, body, sameOriginHeaders())

		if rec.Code != http.StatusCreated {
			t.Errorf("ステータス: got %d, want 201\n本文: %s", rec.Code, rec.Body.Bytes())
		}
		if n := conditionCountOf(t, pool, seedUserA); n != 2 {
			t.Errorf("Aの条件の件数: got %d, want 2", n)
		}
	})
	t.Run("受け付けの組はDELETEが204", func(t *testing.T) {
		rec := serveDelete(t, h, deleteConditionPath(idString(id)), sameOriginHeaders())

		assertNoContent(t, rec)
		if n := conditionCountOf(t, pool, seedUserA); n != 1 {
			t.Errorf("Aの条件の件数: got %d, want 1（足した1件だけが残る）", n)
		}
	})
}
