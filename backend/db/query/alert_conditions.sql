-- 価格の変動の通知の条件の API（条件の一覧・足す・削除。プラン 4.5）が使うクエリ。
-- 値（threshold）は 0.01 単位の整数（(列 * 100)::bigint）で受け取る。列は小数第2位までの CHECK があるので、100 倍すると必ず整数になる。

-- name: ListAlertConditionsOfUser :many
-- 利用者 user_id の条件を、全銘柄の条件が先 → 銘柄コードの昇順（COLLATE "C"。保有株式一覧と同じ比べ方）→ 足した順（id の昇順）に返す（要件40）。
-- 1銘柄の条件には、銘柄マスタの銘柄名と通貨を付ける（全銘柄の条件は stocks に行がないので NULL）。足した日は created_at の日本時間の日付（要件15）。
-- 索引は一意制約 (user_id, …) の先頭。
SELECT
    c.id,
    c.kind,
    c.scope,
    c.stock_code,
    s.name AS stock_name,
    s.currency AS stock_currency,
    c.direction,
    (c.threshold * 100)::bigint AS threshold_hundredths,
    to_char((c.created_at AT TIME ZONE 'Asia/Tokyo')::date, 'YYYY-MM-DD')::text AS added_on
FROM alert_conditions AS c
LEFT JOIN stocks AS s ON s.code = c.stock_code
WHERE c.user_id = sqlc.arg(user_id)
ORDER BY (c.scope = 'all') DESC, c.stock_code COLLATE "C", c.id;

-- name: CountAlertConditionsOfUser :one
-- 利用者 user_id の条件の件数を返す（100件の上限。要件6）。
SELECT count(*)::bigint
FROM alert_conditions
WHERE user_id = sqlc.arg(user_id);

-- name: InsertAlertCondition :one
-- 利用者 user_id の条件を足し、足した条件の ID を返す。threshold_hundredths は 0.01 単位の整数で、100 で割って小数第2位までの NUMERIC にする。
-- 同じ条件（一意制約。NUMERIC の比較なので 20 と 20.0 は同じ）があれば何も足さず、行を返さない（要件5）。
INSERT INTO alert_conditions (user_id, kind, scope, stock_code, direction, threshold)
VALUES (
    sqlc.arg(user_id), sqlc.arg(kind), sqlc.arg(scope), sqlc.arg(stock_code), sqlc.arg(direction),
    round(sqlc.arg(threshold_hundredths)::bigint::numeric / 100, 2)
)
ON CONFLICT (user_id, kind, scope, stock_code, direction, threshold) DO NOTHING
RETURNING id;

-- name: DeleteAlertConditionOf :execrows
-- 利用者 user_id の条件 id を消し、消えた件数を返す。判定の結果は外部キーの CASCADE で一緒に消え、通知は消えない（要件7・要件23）。
-- 判定の途中の条件を FOR KEY SHARE でロックしている処理があれば、そのトランザクションのコミットまで待つ。
DELETE FROM alert_conditions
WHERE user_id = sqlc.arg(user_id)
  AND id = sqlc.arg(id);

-- name: AlertConditionExists :one
-- 条件 id が（どの利用者のものとしても）あるかを返す。自分の条件がなかったときに、ほかの利用者の条件として残っているか（404）を見分けるために使う（要件52）。
SELECT EXISTS (SELECT 1 FROM alert_conditions WHERE id = sqlc.arg(id));
