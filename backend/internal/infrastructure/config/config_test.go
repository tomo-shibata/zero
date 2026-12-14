package config_test

import (
	"reflect"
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

// setAPIEnv は、LoadAPI が読む環境変数を毎回すべて設定する（OS の環境変数に左右されないため）。
// 空文字列は「設定しているが空」として扱われる（config は os.Getenv で読むので、未設定と空は区別されない）。
// LISTEN_HOST と ALLOWED_HOSTS は、既定を確かめるテスト以外では空にしておく。
func setAPIEnv(t *testing.T, databaseURL, devUserID, port, scheduleEnabled string) {
	t.Helper()
	setAPIEnvWithHosts(t, databaseURL, devUserID, port, scheduleEnabled, "", "")
}

// setAPIEnvWithHosts は setAPIEnv に加えて、LISTEN_HOST（要件2）と ALLOWED_HOSTS（要件1）も設定する。
func setAPIEnvWithHosts(t *testing.T, databaseURL, devUserID, port, scheduleEnabled, listenHost, allowedHosts string) {
	t.Helper()
	t.Setenv("DATABASE_URL", databaseURL)
	t.Setenv("DEV_USER_ID", devUserID)
	t.Setenv("PORT", port)
	t.Setenv("PRICE_FETCH_SCHEDULE_ENABLED", scheduleEnabled)
	t.Setenv("LISTEN_HOST", listenHost)
	t.Setenv("ALLOWED_HOSTS", allowedHosts)
}

// 仕様: ローカルサーバー（docs/plans/local-server/plan.md 4.6・5.2）。
//   - LISTEN_HOST（要件2）: 空なら 127.0.0.1。IP アドレスだけを受け付ける（ホスト名・ポート付き・ゾーン付きはエラー）。
//   - ALLOWED_HOSTS（要件1）: カンマ区切り。空なら 127.0.0.1:<PORT>・localhost:<PORT>（LISTEN_HOST に左右されない）。
//     各項目は前後の空白を除いて小文字にし、ホスト:ポート（ポートは 1〜65535）でないもの・空の項目はエラー。
func TestLoadAPI_要件2_LISTEN_HOSTと要件1_ALLOWED_HOSTS(t *testing.T) {
	const databaseURL = "postgres://127.0.0.1:5432/zero?sslmode=disable"

	tests := []struct {
		name             string
		port             string
		listenHost       string
		allowedHosts     string
		wantListenHost   string
		wantAllowedHosts []string
	}{
		{name: "要件2: LISTEN_HOST が空なら 127.0.0.1", listenHost: "", wantListenHost: "127.0.0.1", wantAllowedHosts: []string{"127.0.0.1:8080", "localhost:8080"}},
		{name: "要件2: LISTEN_HOST=0.0.0.0", listenHost: "0.0.0.0", wantListenHost: "0.0.0.0", wantAllowedHosts: []string{"127.0.0.1:8080", "localhost:8080"}},
		{name: "要件2: LISTEN_HOST=::", listenHost: "::", wantListenHost: "::", wantAllowedHosts: []string{"127.0.0.1:8080", "localhost:8080"}},
		{name: "要件1: ALLOWED_HOSTS が空・PORT=8080 なら今と同じ 127.0.0.1:8080・localhost:8080", port: "8080", wantListenHost: "127.0.0.1", wantAllowedHosts: []string{"127.0.0.1:8080", "localhost:8080"}},
		{name: "要件1: ALLOWED_HOSTS が空・PORT=8081 なら PORT から作る", port: "8081", wantListenHost: "127.0.0.1", wantAllowedHosts: []string{"127.0.0.1:8081", "localhost:8081"}},
		{name: "要件1: ALLOWED_HOSTS が空・LISTEN_HOST=0.0.0.0 でも 0.0.0.0 は入らない", port: "8080", listenHost: "0.0.0.0", wantListenHost: "0.0.0.0", wantAllowedHosts: []string{"127.0.0.1:8080", "localhost:8080"}},
		{name: "要件1: ALLOWED_HOSTS を指定すればその2つだけ（順番どおり。PORT から作った値は混ざらない）", port: "8080", allowedHosts: "localhost:18760,127.0.0.1:18760", wantListenHost: "127.0.0.1", wantAllowedHosts: []string{"localhost:18760", "127.0.0.1:18760"}},
		{name: "要件1: ALLOWED_HOSTS は前後の空白を除き、小文字にする", port: "8080", allowedHosts: " LOCALHOST:18760 ", wantListenHost: "127.0.0.1", wantAllowedHosts: []string{"localhost:18760"}},
		{name: "要件1: ALLOWED_HOSTS に IPv6 の [::1]:18760", port: "8080", allowedHosts: "[::1]:18760", wantListenHost: "127.0.0.1", wantAllowedHosts: []string{"[::1]:18760"}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			setAPIEnvWithHosts(t, databaseURL, validDevUserID, tc.port, "", tc.listenHost, tc.allowedHosts)

			got, err := config.LoadAPI()
			if err != nil {
				t.Fatalf("LoadAPI() がエラーを返した: %v", err)
			}
			if got.ListenHost != tc.wantListenHost {
				t.Errorf("ListenHost = %q, want %q", got.ListenHost, tc.wantListenHost)
			}
			if !reflect.DeepEqual(got.AllowedHosts, tc.wantAllowedHosts) {
				t.Errorf("AllowedHosts = %q, want %q", got.AllowedHosts, tc.wantAllowedHosts)
			}
		})
	}
}

func TestLoadAPI_要件2_LISTEN_HOSTと要件1_ALLOWED_HOSTSの不正な値はエラー(t *testing.T) {
	const databaseURL = "postgres://127.0.0.1:5432/zero?sslmode=disable"

	tests := []struct {
		name         string
		listenHost   string
		allowedHosts string
	}{
		{name: "要件2: LISTEN_HOST がホスト名（localhost）", listenHost: "localhost"},
		{name: "要件2: LISTEN_HOST が IP アドレスとして不正（999.1.1.1）", listenHost: "999.1.1.1"},
		{name: "要件2: LISTEN_HOST にポートがある（0.0.0.0:80）", listenHost: "0.0.0.0:80"},
		{name: "要件2: LISTEN_HOST にゾーンがある（::1%eth0）", listenHost: "::1%eth0"},
		{name: "要件1: ALLOWED_HOSTS にポートがない（localhost）", allowedHosts: "localhost"},
		{name: "要件1: ALLOWED_HOSTS のポートが空（localhost:）", allowedHosts: "localhost:"},
		{name: "要件1: ALLOWED_HOSTS のホストが空（:18760）", allowedHosts: ":18760"},
		{name: "要件1: ALLOWED_HOSTS のポートが 0（下限の1つ下）", allowedHosts: "localhost:0"},
		{name: "要件1: ALLOWED_HOSTS のポートが 70000（上限を超える）", allowedHosts: "localhost:70000"},
		{name: "要件1: ALLOWED_HOSTS のポートが数字でない（localhost:abc）", allowedHosts: "localhost:abc"},
		{name: "要件1: ALLOWED_HOSTS に空の項目が途中にある（a:1,,b:1）", allowedHosts: "a:1,,b:1"},
		{name: "要件1: ALLOWED_HOSTS の末尾にカンマがある（localhost:18760,）", allowedHosts: "localhost:18760,"},
		{name: "要件1: ALLOWED_HOSTS のポートに先頭の +（localhost:+18760。ブラウザの Host と一致しない）", allowedHosts: "localhost:+18760"},
		{name: "要件1: ALLOWED_HOSTS のポートに先頭の 0（localhost:018760。ブラウザの Host と一致しない）", allowedHosts: "localhost:018760"},
		{name: "要件1: ALLOWED_HOSTS の角かっこは IPv6 のときだけ（[localhost]:18760）", allowedHosts: "[localhost]:18760"},
		{name: "要件1: ALLOWED_HOSTS が空白だけ（空ではないので既定にならずエラー）", allowedHosts: "  "},
		{name: "要件2: LISTEN_HOST の前に空白（ \" 0.0.0.0\"。PORT と同じ決まりでエラー）", listenHost: " 0.0.0.0"},
		{name: "要件2: LISTEN_HOST の後ろに空白（\"0.0.0.0 \"）", listenHost: "0.0.0.0 "},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			setAPIEnvWithHosts(t, databaseURL, validDevUserID, "", "", tc.listenHost, tc.allowedHosts)

			got, err := config.LoadAPI()
			if err == nil {
				t.Fatalf("LoadAPI() がエラーを返さなかった: %+v", got)
			}
			if !reflect.DeepEqual(got, config.API{}) {
				t.Errorf("エラーのときは零値を返す。got %+v", got)
			}
		})
	}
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
			if !reflect.DeepEqual(got, config.API{}) {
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
