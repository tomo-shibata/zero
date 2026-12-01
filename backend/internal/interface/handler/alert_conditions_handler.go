package handler

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/tomo-shibata/zero/backend/internal/application/command"
	"github.com/tomo-shibata/zero/backend/internal/application/query"
	"github.com/tomo-shibata/zero/backend/internal/interface/csvinput"
	"github.com/tomo-shibata/zero/backend/internal/interface/response"
)

// maxAlertConditionBody は、条件を足す本文の大きさの上限（4KiB）。本文は種類・対象・銘柄コード・向き・値だけなので、これを超える本文は読まずに拒否する。
const maxAlertConditionBody = 4 * 1024

// thresholdPattern は、条件の値の文字列の形（数字、小数点、小数第2位まで。符号・指数・空白は付けない）。範囲は domain が確かめる。
var thresholdPattern = regexp.MustCompile(`^[0-9]+(\.[0-9]{1,2})?$`)

// AlertConditionsHandler は、条件の3つの API（GET・POST /api/alert-conditions、DELETE /api/alert-conditions/{id}）を受け持つ。
type AlertConditionsHandler struct {
	list *query.ListAlertConditions
	add  *command.AddAlertCondition
	del  *command.DeleteAlertCondition
}

// NewAlertConditionsHandler は、list・add・del で条件の3つの API に応える AlertConditionsHandler を返す。
func NewAlertConditionsHandler(list *query.ListAlertConditions, add *command.AddAlertCondition, del *command.DeleteAlertCondition) *AlertConditionsHandler {
	return &AlertConditionsHandler{list: list, add: add, del: del}
}

// List は、ログイン中の利用者の条件の一覧と、条件を足すダイアログの銘柄の選択肢を返す（価格の変動の通知のプラン 4.5）。
// 失敗は 500 と {"error":"internal_error"} で、内部のエラーの内容は応答に出すと外に漏れるので、ログにだけ出す。
func (h *AlertConditionsHandler) List(w http.ResponseWriter, r *http.Request) {
	const route = "GET /api/alert-conditions"
	userID, ok := currentUserID(w, r, route)
	if !ok {
		return
	}
	list, err := h.list.Execute(r.Context(), userID, csvinput.TodayInJapan(time.Now()))
	if err != nil {
		log.Printf("api: %s: 条件を取得できません: %v", route, err)
		response.Error(w, http.StatusInternalServerError, response.CodeInternalError)
		return
	}
	body, err := newAlertConditionsResponse(list)
	if err != nil {
		// DB の値が決まりに合わないとき。黙って丸めず、誤った値を返さない。
		log.Printf("api: %s: 応答を作れません: %v", route, err)
		response.Error(w, http.StatusInternalServerError, response.CodeInternalError)
		return
	}
	response.JSON(w, http.StatusOK, body)
}

// alertConditionRequest は、POST /api/alert-conditions の本文。stockCode は全銘柄なら null。threshold は小数第2位までの数の文字列。
type alertConditionRequest struct {
	Kind      string  `json:"kind"`
	Scope     string  `json:"scope"`
	StockCode *string `json:"stockCode"`
	Direction string  `json:"direction"`
	Threshold string  `json:"threshold"`
}

// alertConditionAddedResponse は、条件を足せたときの本文。
type alertConditionAddedResponse struct {
	ID string `json:"id"`
}

// Add は、ログイン中の利用者の条件を足し、201 と {"id":"<足した条件の id>"} を返す（要件4〜要件6）。足したときは判定しない（要件20）。
// 本文が JSON でない・知らない項目がある・大きすぎる、または値が小数第2位までの数の文字列でない・組み合わせや範囲が違うときは 400 {"error":"invalid_condition"}、
// 1銘柄の条件でその銘柄を保有していなければ 400 {"error":"stock_not_held"}、同じ条件があれば 409 {"error":"duplicate_condition"}、
// 100件あれば 409 {"error":"condition_limit_reached"}。それ以外の失敗は 500（ログにだけ出す。ログには本文を入れず、固定の文言にする）。
func (h *AlertConditionsHandler) Add(w http.ResponseWriter, r *http.Request) {
	const route = "POST /api/alert-conditions"
	userID, ok := currentUserID(w, r, route)
	if !ok {
		return
	}
	in, ok := readAlertConditionRequest(w, r)
	if !ok {
		response.Error(w, http.StatusBadRequest, response.CodeInvalidCondition)
		return
	}
	id, err := h.add.Execute(r.Context(), userID, in)
	switch {
	case err == nil:
		response.JSON(w, http.StatusCreated, alertConditionAddedResponse{ID: strconv.FormatInt(id, 10)})
	case errors.Is(err, command.ErrInvalidAlertCondition):
		response.Error(w, http.StatusBadRequest, response.CodeInvalidCondition)
	case errors.Is(err, command.ErrAlertStockNotHeld):
		response.Error(w, http.StatusBadRequest, response.CodeStockNotHeld)
	case errors.Is(err, command.ErrDuplicateAlertCondition):
		response.Error(w, http.StatusConflict, response.CodeDuplicateCondition)
	case errors.Is(err, command.ErrAlertConditionLimitReached):
		response.Error(w, http.StatusConflict, response.CodeConditionLimitReached)
	default:
		log.Printf("api: %s: 条件を足せません: %v", route, err)
		response.Error(w, http.StatusInternalServerError, response.CodeInternalError)
	}
}

// readAlertConditionRequest は、本文を読んで、条件を足す入力にする。本文が決まりに合わなければ ok を false にする。
func readAlertConditionRequest(w http.ResponseWriter, r *http.Request) (in command.AddAlertConditionInput, ok bool) {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxAlertConditionBody))
	dec.DisallowUnknownFields()
	var req alertConditionRequest
	if err := dec.Decode(&req); err != nil {
		return command.AddAlertConditionInput{}, false
	}
	// JSON の値の後ろに、空白以外の何かがあるとき（2つ目の値、本文の大きさの超過）は誤り。
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return command.AddAlertConditionInput{}, false
	}
	hundredths, ok := parseThresholdHundredths(req.Threshold)
	if !ok {
		return command.AddAlertConditionInput{}, false
	}
	in = command.AddAlertConditionInput{Kind: req.Kind, Scope: req.Scope, Direction: req.Direction, ThresholdHundredths: hundredths}
	if req.StockCode != nil {
		in.StockCode = *req.StockCode
	}
	return in, true
}

// parseThresholdHundredths は、値の文字列（"20"・"2.5"・"150.25"）を 0.01 単位の整数にする。数字と小数点だけで、小数第3位以下や int64 を超える値は ok を false にする。
// 範囲と精度（種類ごとの）は domain が確かめる。
func parseThresholdHundredths(text string) (int64, bool) {
	if !thresholdPattern.MatchString(text) {
		return 0, false
	}
	whole, frac, _ := strings.Cut(text, ".")
	// 小数第2位までに桁をそろえる（"2.5" は "250"）。
	frac += strings.Repeat("0", 2-len(frac))
	hundredths, err := strconv.ParseInt(whole+frac, 10, 64)
	if err != nil {
		return 0, false
	}
	return hundredths, true
}

// Delete は、ログイン中の利用者の条件を削除し、204（本文なし）を返す（要件44）。すでに削除されていた条件も 204。
// {id} が正の整数でないとき、またはほかの利用者の条件のときは、何も消さずに 404 と {"error":"not_found"} を返す（要件52）。
// それ以外の失敗は 500（ログにだけ出す。ログにはパスを入れず、固定の文言にする）。
func (h *AlertConditionsHandler) Delete(w http.ResponseWriter, r *http.Request) {
	const route = "DELETE /api/alert-conditions/{id}"
	userID, ok := currentUserID(w, r, route)
	if !ok {
		return
	}
	text := chi.URLParam(r, "id")
	id, err := strconv.ParseInt(text, 10, 64)
	if err != nil || id <= 0 || strconv.FormatInt(id, 10) != text {
		response.Error(w, http.StatusNotFound, response.CodeNotFound)
		return
	}
	if err := h.del.Execute(r.Context(), userID, id); err != nil {
		if errors.Is(err, command.ErrNotFound) {
			response.Error(w, http.StatusNotFound, response.CodeNotFound)
			return
		}
		log.Printf("api: %s: 条件を削除できません: %v", route, err)
		response.Error(w, http.StatusInternalServerError, response.CodeInternalError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
