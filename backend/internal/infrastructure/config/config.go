// Package config は、コマンドが使う設定を環境変数から読む。
// 必要な環境変数はコマンドごとに違う（プラン 4.3「コマンドごとの環境変数」）ので、コマンドごとに読む関数を分ける。
package config

import (
	"errors"
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"

	"github.com/google/uuid"
)

const (
	// defaultListenHost は、LISTEN_HOST がないときに cmd/api が待ち受けるアドレス。
	// 認証のない API を同じ LAN の他人に公開しないため、このマシンの中からだけ接続できる 127.0.0.1 にする（プラン 4.6）。
	defaultListenHost = "127.0.0.1"
	// defaultPort は、PORT がないときに cmd/api が待ち受けるポート。
	defaultPort = 8080
	// minPort・maxPort は、PORT に指定できるポート番号の範囲。
	minPort = 1
	maxPort = 65535
)

// API は、cmd/api の設定。
type API struct {
	Port        int    // 待ち受けるポート。PORT。既定は 8080。1〜65535
	ListenHost  string // 待ち受けるアドレス（IP アドレスだけ）。LISTEN_HOST。既定は 127.0.0.1
	DatabaseURL string // 接続先の DB。DATABASE_URL。必須
	// AllowedHosts は、/api/ 以下で受け付ける Host ヘッダー（小文字の「ホスト:ポート」）。
	// ALLOWED_HOSTS（カンマ区切り）。既定は 127.0.0.1:<PORT>・localhost:<PORT>
	AllowedHosts []string
	DevUserID    uuid.UUID // ログイン中の利用者として扱う開発用利用者。DEV_USER_ID。必須（プラン 6章の判断5）
	// PriceFetchScheduleEnabled は、価格の取得処理を毎日 18:00（日本時間）に実行するか（要件 FR-15）。
	// PRICE_FETCH_SCHEDULE_ENABLED。既定は true（プラン 4.3）
	PriceFetchScheduleEnabled bool
}

// LoadAPI は、cmd/api の設定を読む。
func LoadAPI() (API, error) {
	port, err := loadPort()
	if err != nil {
		return API{}, err
	}
	listenHost, err := loadListenHost()
	if err != nil {
		return API{}, err
	}
	allowedHosts, err := loadAllowedHosts(port)
	if err != nil {
		return API{}, err
	}
	databaseURL, err := LoadDatabaseURL()
	if err != nil {
		return API{}, err
	}
	devUserID, err := loadDevUserID()
	if err != nil {
		return API{}, err
	}
	scheduleEnabled, err := loadPriceFetchScheduleEnabled()
	if err != nil {
		return API{}, err
	}
	return API{
		Port:                      port,
		ListenHost:                listenHost,
		AllowedHosts:              allowedHosts,
		DatabaseURL:               databaseURL,
		DevUserID:                 devUserID,
		PriceFetchScheduleEnabled: scheduleEnabled,
	}, nil
}

// loadPriceFetchScheduleEnabled は、PRICE_FETCH_SCHEDULE_ENABLED（価格の取得処理を定時実行するか）を読む。なければ既定の true。
// E2E の API サーバーは false で起動する（プラン 4.5）。テストの途中で価格が書き換わらないようにするため。
// strconv.ParseBool で読めない値（"no" など）はエラーにする。既定の true とみなすと、止めたつもりの定時実行が動き続けるため。
func loadPriceFetchScheduleEnabled() (bool, error) {
	s := os.Getenv("PRICE_FETCH_SCHEDULE_ENABLED")
	if s == "" {
		return true, nil
	}
	enabled, err := strconv.ParseBool(s)
	if err != nil {
		return false, fmt.Errorf("環境変数 PRICE_FETCH_SCHEDULE_ENABLED は true か false にしてください（PRICE_FETCH_SCHEDULE_ENABLED=%q）", s)
	}
	return enabled, nil
}

// loadPort は、PORT（cmd/api が待ち受けるポート）を読む。なければ既定の 8080。
// PORT が 1〜65535 の整数でなければエラーにする。確かめないと、誤った値でも起動してしまい
// （0 なら空いている適当なポートで待ち受ける）、どこで待ち受けているのか分からなくなるため。
//
// 制約: PORT=80 では /api/ に届かない（すべて 403）。ブラウザは HTTP の既定のポート 80 を Host ヘッダーに付けない
// （"127.0.0.1" だけを送る）が、/api/ の Host の許可リストは "127.0.0.1:80" のようにポート付きで比べるため
// （loadAllowedHosts、プラン 6章の判断12）。80 は拒まずに起動する（/healthz は応答する）ので、80 以外を使う。
func loadPort() (int, error) {
	s := os.Getenv("PORT")
	if s == "" {
		return defaultPort, nil
	}
	port, err := strconv.Atoi(s)
	if err != nil || port < minPort || port > maxPort {
		return 0, fmt.Errorf("環境変数 PORT は %d〜%d の整数にしてください（PORT=%q）", minPort, maxPort, s)
	}
	return port, nil
}

// loadListenHost は、LISTEN_HOST（cmd/api が待ち受けるアドレス）を読む。空（未設定と同じ）なら既定の 127.0.0.1。
// IP アドレスだけを受け付ける。ホスト名・ポート付き・ゾーン付き（"::1%eth0"）は net.ParseIP が nil を返すのでエラーにする。
// コンテナの中では、Traefik から届くように LISTEN_HOST=0.0.0.0 にする（プラン 4.6）。
// 空を既定にするのは、PORT などと同じ決まりにするため。空でも 127.0.0.1 の側に倒れるだけで、外に開くことはない。
func loadListenHost() (string, error) {
	s := os.Getenv("LISTEN_HOST")
	if s == "" {
		return defaultListenHost, nil
	}
	if net.ParseIP(s) == nil {
		return "", fmt.Errorf("環境変数 LISTEN_HOST は IP アドレスにしてください（ホスト名・ポート付き・ゾーン付きは不可。LISTEN_HOST=%q）", s)
	}
	return s, nil
}

// loadAllowedHosts は、ALLOWED_HOSTS（/api/ 以下で受け付ける Host ヘッダー。カンマ区切り）を読む（プラン 6章の判断12）。
// 空（未設定と同じ）なら、このサーバーを指す名前（127.0.0.1 と、ブラウザで開くときの localhost）に port を付けたもの。
// LISTEN_HOST には左右されない（0.0.0.0 は Host に現れないため）。
// ブラウザは既定以外のポートを Host に必ず付けるので、ポートまで含めて比べられる。
// 各項目は前後の空白を除いて小文字にし、「ホスト:ポート」（ホストが空でなく、ポートが 1〜65535 の数字）でなければエラーにする。
// 空の項目（末尾のカンマなど）もエラーにする。許可リストの書き間違いに気づけるようにするため。
func loadAllowedHosts(port int) ([]string, error) {
	s := os.Getenv("ALLOWED_HOSTS")
	if s == "" {
		p := strconv.Itoa(port)
		return []string{net.JoinHostPort(defaultListenHost, p), net.JoinHostPort("localhost", p)}, nil
	}
	items := strings.Split(s, ",")
	hosts := make([]string, 0, len(items))
	for _, item := range items {
		host := strings.ToLower(strings.TrimSpace(item))
		if !isHostPort(host) {
			return nil, fmt.Errorf("環境変数 ALLOWED_HOSTS は「ホスト:ポート」（ポートは %d〜%d）のカンマ区切りにしてください（ALLOWED_HOSTS=%q）", minPort, maxPort, s)
		}
		hosts = append(hosts, host)
	}
	return hosts, nil
}

// isHostPort は、s が「ホスト:ポート」（ホストが空でなく、ポートが 1〜65535 の数字）か。
// ポートは書き方も確かめる（先頭の + や 0 は、ブラウザが送る Host と一致しないので拒む）。
// 角かっこは IPv6（"[::1]:18760"）だけに許す。net.JoinHostPort は IPv6 のホストにだけ角かっこを付けるので、
// 組み直した結果が s と同じでなければ（"[localhost]:18760" など）拒む。
func isHostPort(s string) bool {
	host, portStr, err := net.SplitHostPort(s)
	if err != nil || host == "" {
		return false
	}
	port, err := strconv.Atoi(portStr)
	if err != nil || port < minPort || port > maxPort || portStr != strconv.Itoa(port) {
		return false
	}
	return net.JoinHostPort(host, portStr) == s
}

// LoadDatabaseURL は、DATABASE_URL（接続先の DB）を読む。cmd/migrate・cmd/api・cmd/fetch-prices が使う。
// 既定値を持たないのは、意図しない DB にマイグレーションや seed を流したり、意図しない DB のデータを返したりしないため。
func LoadDatabaseURL() (string, error) {
	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		return "", errors.New("環境変数 DATABASE_URL が設定されていません")
	}
	return databaseURL, nil
}

// loadDevUserID は、DEV_USER_ID（ログイン中の利用者として扱う開発用利用者の UUID）を読む。
// 既定値を持たないのは、どの利用者のデータを返すかを、設定した人が必ず決めるようにするため。
func loadDevUserID() (uuid.UUID, error) {
	s := os.Getenv("DEV_USER_ID")
	if s == "" {
		return uuid.UUID{}, errors.New("環境変数 DEV_USER_ID が設定されていません")
	}
	id, err := uuid.Parse(s)
	if err != nil {
		return uuid.UUID{}, fmt.Errorf("環境変数 DEV_USER_ID は UUID にしてください（DEV_USER_ID=%q）", s)
	}
	return id, nil
}
