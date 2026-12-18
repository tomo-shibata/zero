// サーバーの秘密（deploy/local/server.env）を読み書きする共通の部品。
// with-server-db.mjs と server-setup.mjs が使う（この PC をサーバーにするプランの 4.4・4.9）。
//
// server.env は git に入れない（.gitignore の /deploy/local/）。中身は次の2行（KEY=値）。
//   POSTGRES_PASSWORD  サーバーの DB のパスワード（16進の乱数 64文字。URL にそのまま使える）
//   DEV_USER_ID        サーバーが「ログイン中の利用者」として扱う利用者の UUID
// 値は、標準出力・ログ・エラーの文言に出さない。

import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const serverEnvPath = resolve(dirname(fileURLToPath(import.meta.url)), "..", "local", "server.env");

const passwordPattern = /^[0-9a-f]{64}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// server.env がなければ作る（あれば何もしない。作り直しのときも同じ値を使うため。新しいパスワードにすると、ボリュームの中のデータに入れなくなる）。
// 作ったときだけ true を返す。
export function initServerEnv() {
  if (existsSync(serverEnvPath)) {
    return false;
  }
  mkdirSync(dirname(serverEnvPath), { recursive: true });
  const body = `POSTGRES_PASSWORD=${randomBytes(32).toString("hex")}\nDEV_USER_ID=${randomUUID()}\n`;
  // flag wx: 同時に作られても上書きしない。
  writeFileSync(serverEnvPath, body, { flag: "wx", mode: 0o600 });
  return true;
}

// server.env を読んで { POSTGRES_PASSWORD, DEV_USER_ID } を返す。形が違えば、値を出さずに理由だけで失敗する。
export function readServerEnv() {
  if (!existsSync(serverEnvPath)) {
    throw new Error("deploy/local/server.env がありません。先に task server:install を実行してください");
  }
  const values = {};
  // 先頭の BOM（メモ帳などが付ける）と、行末の CR（CRLF）は除く。
  const text = readFileSync(serverEnvPath, "utf8").replace(/^\uFEFF/, "");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }
    const eq = trimmed.indexOf("=");
    if (eq < 1) {
      throw new Error("deploy/local/server.env の形が違います（KEY=値 の行だけを書く）");
    }
    values[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  if (!passwordPattern.test(values.POSTGRES_PASSWORD ?? "")) {
    throw new Error("deploy/local/server.env の POSTGRES_PASSWORD は、16進の 64文字にしてください");
  }
  if (!uuidPattern.test(values.DEV_USER_ID ?? "")) {
    throw new Error("deploy/local/server.env の DEV_USER_ID は、小文字の UUID にしてください");
  }
  return { POSTGRES_PASSWORD: values.POSTGRES_PASSWORD, DEV_USER_ID: values.DEV_USER_ID };
}
