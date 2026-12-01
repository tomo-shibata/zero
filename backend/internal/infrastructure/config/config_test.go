package config_test

import (
	"testing"

	"github.com/google/uuid"

	"github.com/tomo-shibata/zero/backend/internal/infrastructure/config"
)

// 仕様: イシュー #3（config の単体テストがない）。要件は変えず、config.go の今の振る舞い（特徴づけ）を表で確かめる。
//   - DATABASE_URL: 必須。空ならエラー。
//   - DEV_USER_ID: 必須。空・UUID でない値はエラー。
//   - PORT: 未設定なら 8080。1〜65535 の整数だけ受け付け、0・65536・数字でない値・空白つきの値などはエラー。
//   - PRICE_FETCH_SCHEDULE_ENABLED: 未設定なら true。strconv.ParseBool が読める値（1・t・T・TRUE・true・True・0・f・F・FALSE・false・False）だけ受け付け、
//     読めない値（no など）はエラー（既定の true にしない）。
//
// 環境変数を変えるので t.Setenv を使う。t.Setenv は t.Parallel と併用できないため、並列にしない（テストは小さく速い）。

const validDevUserID = "00000000-0000-0000-0000-00000000000a"

// setAPIEnv は、LoadAPI が読む4つの環境変数を設定する。空文字列は「設定しているが空」として扱われる
// （config は os.Getenv で読むので、未設定と空は区別されない）。
func setAPIEnv(t *testing.T, databaseURL, devUserID, port, scheduleEnabled string) {
	t.Helper()
	t.Setenv("DATABASE_URL", databaseURL)
	t.Setenv("DEV_USER_ID", devUserID)
	t.Setenv("PORT", port)
	t.Setenv("PRICE_FETCH_SCHEDULE_ENABLED", scheduleEnabled)
}

func TestLoadAPI_正しい値と既定値(t *testing.T) {
	const databaseURL = "postgres://127.0.0.1:5432/zero?sslmode=disable"
	wantUserID := uuid.MustParse(validDevUserID)

	tests := []struct {
		name            string
		port            string
		scheduleEnabled string
		wantPort        int
		wantSchedule    bool
	}{
		{name: "PORT と PRICE_FETCH_SCHEDULE_ENABLED が空（os.Getenv で読むので未設定と同じ扱い）なら既定（8080・true）", port: "", scheduleEnabled: "", wantPort: 8080, wantSchedule: true},
		{name: "PORT の下限 1", port: "1", scheduleEnabled: "", wantPort: 1, wantSchedule: true},
		{name: "PORT の上限 65535", port: "65535", scheduleEnabled: "", wantPort: 65535, wantSchedule: true},
		{name: "PORT 8081", port: "8081", scheduleEnabled: "", wantPort: 8081, wantSchedule: true},
		{name: "PRICE_FETCH_SCHEDULE_ENABLED=false", port: "", scheduleEnabled: "false", wantPort: 8080, wantSchedule: false},
		{name: "PRICE_FETCH_SCHEDULE_ENABLED=true", port: "", scheduleEnabled: "true", wantPort: 8080, wantSchedule: true},
		{name: "PRICE_FETCH_SCHEDULE_ENABLED=0", port: "", scheduleEnabled: "0", wantPort: 8080, wantSchedule: false},
		{name: "PRICE_FETCH_SCHEDULE_ENABLED=1", port: "", scheduleEnabled: "1", wantPort: 8080, wantSchedule: true},
		{name: "PRICE_FETCH_SCHEDULE_ENABLED=F", port: "", scheduleEnabled: "F", wantPort: 8080, wantSchedule: false},
		{name: "PRICE_FETCH_SCHEDULE_ENABLED=T", port: "", scheduleEnabled: "T", wantPort: 8080, wantSchedule: true},
		{name: "PRICE_FETCH_SCHEDULE_ENABLED=FALSE", port: "", scheduleEnabled: "FALSE", wantPort: 8080, wantSchedule: false},
		{name: "PRICE_FETCH_SCHEDULE_ENABLED=True", port: "", scheduleEnabled: "True", wantPort: 8080, wantSchedule: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			setAPIEnv(t, databaseURL, validDevUserID, tc.port, tc.scheduleEnabled)

			got, err := config.LoadAPI()
			if err != nil {
				t.Fatalf("LoadAPI() がエラーを返した: %v", err)
			}
			if got.Port != tc.wantPort {
				t.Errorf("Port = %d, want %d", got.Port, tc.wantPort)
			}
			if got.DatabaseURL != databaseURL {
				t.Errorf("DatabaseURL = %q, want %q", got.DatabaseURL, databaseURL)
			}
			if got.DevUserID != wantUserID {
				t.Errorf("DevUserID = %v, want %v", got.DevUserID, wantUserID)
			}
			if got.PriceFetchScheduleEnabled != tc.wantSchedule {
				t.Errorf("PriceFetchScheduleEnabled = %v, want %v", got.PriceFetchScheduleEnabled, tc.wantSchedule)
			}
		})
	}
}

func TestLoadAPI_不正な値はエラー(t *testing.T) {
	const databaseURL = "postgres://127.0.0.1:5432/zero?sslmode=disable"

	tests := []struct {
		name            string
		databaseURL     string
		devUserID       string
		port            string
		scheduleEnabled string
	}{
		{name: "DATABASE_URL が空", databaseURL: "", devUserID: validDevUserID},
		{name: "DEV_USER_ID が空", databaseURL: databaseURL, devUserID: ""},
		{name: "DEV_USER_ID が UUID でない", databaseURL: databaseURL, devUserID: "not-a-uuid"},
		{name: "DEV_USER_ID が1文字足りない UUID", databaseURL: databaseURL, devUserID: "00000000-0000-0000-0000-00000000000"},
		{name: "PORT が 0（下限の1つ下）", databaseURL: databaseURL, devUserID: validDevUserID, port: "0"},
		{name: "PORT が 65536（上限の1つ上）", databaseURL: databaseURL, devUserID: validDevUserID, port: "65536"},
		{name: "PORT が負の数", databaseURL: databaseURL, devUserID: validDevUserID, port: "-1"},
		{name: "PORT が数字でない", databaseURL: databaseURL, devUserID: validDevUserID, port: "abc"},
		{name: "PORT が小数", databaseURL: databaseURL, devUserID: validDevUserID, port: "80.5"},
		{name: "PORT に空白がある", databaseURL: databaseURL, devUserID: validDevUserID, port: " 8080"},
		{name: "PRICE_FETCH_SCHEDULE_ENABLED が no（既定の true にしない）", databaseURL: databaseURL, devUserID: validDevUserID, scheduleEnabled: "no"},
		{name: "PRICE_FETCH_SCHEDULE_ENABLED が yes", databaseURL: databaseURL, devUserID: validDevUserID, scheduleEnabled: "yes"},
		{name: "PRICE_FETCH_SCHEDULE_ENABLED が tRUE（ParseBool が読めない大文字小文字）", databaseURL: databaseURL, devUserID: validDevUserID, scheduleEnabled: "tRUE"},
		{name: "PRICE_FETCH_SCHEDULE_ENABLED が 2", databaseURL: databaseURL, devUserID: validDevUserID, scheduleEnabled: "2"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			setAPIEnv(t, tc.databaseURL, tc.devUserID, tc.port, tc.scheduleEnabled)

			got, err := config.LoadAPI()
			if err == nil {
				t.Fatalf("LoadAPI() がエラーを返さなかった: %+v", got)
			}
			if got != (config.API{}) {
				t.Errorf("エラーのときは零値を返す。got %+v", got)
			}
		})
	}
}

func TestLoadDatabaseURL(t *testing.T) {
	tests := []struct {
		name    string
		value   string
		want    string
		wantErr bool
	}{
		{name: "設定されていればそのまま返す", value: "postgres://127.0.0.1:5432/zero?sslmode=disable", want: "postgres://127.0.0.1:5432/zero?sslmode=disable"},
		{name: "空ならエラー（既定値を持たない）", value: "", wantErr: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("DATABASE_URL", tc.value)

			got, err := config.LoadDatabaseURL()
			if tc.wantErr {
				if err == nil {
					t.Fatalf("LoadDatabaseURL() がエラーを返さなかった: %q", got)
				}
				if got != "" {
					t.Errorf("エラーのときは空文字列を返す。got %q", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("LoadDatabaseURL() がエラーを返した: %v", err)
			}
			if got != tc.want {
				t.Errorf("LoadDatabaseURL() = %q, want %q", got, tc.want)
			}
		})
	}
}
