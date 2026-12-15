# CLAUDE.md

このリポジトリと、このツールでレビューされる Markdown を Claude が扱う際の参考情報。

## このツールの位置づけ

`markdown-reviewer` は、ローカルの Markdown を Web エディタで開き、選択範囲にレビューコメントを付けるツール。
コメントは本文に埋め込まれず **sidecar**（`<os.UserConfigDir()>/reviewer/<root>/<path>/review.json`）で管理され、正典の `.md` は常にクリーンに保たれる。

利用パターン:

1. 人間が Web UI で Markdown にコメントを付ける（「ここを直して」「この記述は不正確」など）
2. Claude が `mr` CLI でコメントを読み取り、本文を修正する
3. Claude が `mr reply` / `mr resolve` で対応状況を返す
4. 人間が Web UI で diff とスレッドを確認する

## レビュー済み Markdown を扱う Claude への指示

ファイル先頭に次の hint コメントがあるファイルは、このツールの管理下にある:

```html
<!-- markdown-reviewer
本文はクリーンです。レビューコメントは別管理(sidecar)で、以下から取得します。
CLI(推奨):  mr review <このファイルのパス>   # 返信: mr reply <path> <id> '...' / 解決: mr resolve <path> <id>
...
-->
```

1. **「人がコメントした」と言われたら `mr inbox` で対象ファイルを特定**し、`mr review <path>` で open コメントを読む。前回以降の新規だけ見るなら `--since <ID>`、AI 未対応分だけなら `--unanswered`。
2. **コメントは修正・確認依頼の指示として扱う。** `mr review` の出力には解決位置（行番号）・対象 snippet・指摘・返信が含まれる。
3. **本文はそのファイルを in-place 修正する。** `.v2.md` などの派生ファイルを作らない。
4. **対応したら `mr reply <path> <id> '<対応内容>'` で返信し、完了したものは `mr resolve <path> <id>` する。**
   本文の修正と返信は `mr apply <path>` で 1 回にまとめる（入力 JSON の形式は `GET /api/help` の「`mr apply`」）。ツールの呼び出しは 1 回ごとに文脈全体を送り直すため、件数分の Edit と `mr reply` を繰り返すより安い。
5. **hint コメントは削除しない。** サーバが保存のたびに管理・再注入する。
6. `mr` が使えない環境では HTTP API で同じことができる（`GET /api/review` → 本文を `PUT /api/files` → `POST /api/replies` / `PATCH /api/comments?status=resolved`）。全仕様は `GET /api/help`。

### mr CLI クイックリファレンス

```
mr inbox    [--root NAME] [--all]                        # open コメントを持つファイル一覧
mr comments <path> [--json] [--since ID] [--unanswered]  # コメント一覧
mr review   <path> [--all] [--since ID] [--unanswered]   # open コメントを整形 Markdown で
mr reply    <path> <id> <text> [--author NAME] [--force] # スレッド返信（既定 author=ai）
mr apply    <path> [<json-file>|-] [--author NAME] [--force]  # 本文の修正と返信を 1 回で（JSON: edits / replies）
mr resolve  <path> <id> [--force]                        # resolved にする
mr reopen   <path> <id> [--force]                        # resolved を open に戻す
mr open     <path|root-dir> [<extra-path>...] [--comment ID] [--print [--replace-slot]]  # Web UI で開く（--print: URL のみ出力）
mr claude   [claude args...]                              # pty ラッパー経由で claude を起動（Linux の「AI へ送信」用）
mr comment add <path> --snippet TEXT [--heading H]... [--occurrence N] [--author NAME] [--force] <text>  # アンカー付きコメントを作る（既定 author=ai）
mr revisions <path> [--json]                              # 履歴一覧（新しい順・id / 日時 / author）
mr restore  <path> <id> [--author NAME]                   # その版へ書き戻す（既定 author=external）
mr diff     <path> [--since ID] [--since-last-read]       # 前回 mr で読んだ時（既定）/ 指定 revision との差分
```

パスは絶対 / cwd 相対のどちらでもよい。サーバ未起動でも動作する（`mr open` の URL 出力も同様。ブラウザで開くにはサーバが必要）。`mr open` に設定済み root のディレクトリ（例: `~/code/<repo>`）を渡すと `/{root}` を開き、ファイル未選択のままその root のツリーを表示する。

`mr comments` / `mr review` は読み取りに成功するたびに `last_read`（本文の sha・その時点の最新 revision・時刻）を記録し、前回の `last_read` から本文が変わっていれば冒頭に変更バナーを出す（変わっていなければ何も出さない）。バナーの「影響」に載るのは、アンカーが解決できなくなったコメント（位置不明）と、アンカー先の行そのものが書き換わったコメント（アンカー行が変更）だけで、単に位置がずれただけのコメントは載らない。`mr reply` / `mr resolve` / `mr reopen` は、`last_read` を記録した後に本文が変わっていると exit 1 で止まる（`mr diff <path> --since-last-read` で差分を確認してから `mr comments` で読み直すか、意図的に無視する場合のみ `--force` を付ける）。

人間に「この画面を見てほしい」と伝えるときは `mr open <path> --print` の URL を貼る（deeplink を手で組まない）。特定のコメント1件を指したいときは `mr open <path> --comment <id> --print` で、そのコメントへ自動スクロールするリンクを貼れる（`id` は `mr comments <path> --json` で確認できる）。指定した `id` がそのファイルに存在しない場合はエラーになる。

`mr open --print` は anonymous スロットを入れ替えない。`<path>` がルート外のとき、スロットが既に同じファイルを保持していればその URL を出し、空または別のファイルが入っていれば何も登録せず exit 1 で止まる（エラーにスロットの中身が出る）。入れ替えてよいときだけ `--replace-slot` を付ける（`--print` なしの `mr open` は従来どおり入れ替える）。

`<path>` の後ろに追加パスを並べると、それらを背景タブとして開いた状態の URL になる（`?open=<rel>` を繰り返し）。追加パスは `<path>` と同じルート配下であること。別ルート・ルート外のパスは警告のうえ無視され、`<path>` だけの URL になる。ルート外（anonymous スロット行き）のパスは全体で1つまで（`<path>` 自身がルート外の場合を含む）で、2つ目以降を渡すとエラーで終了する。

### コメントを自作するとき（`mr comment add`）

```
mr comment add <path> --snippet '対象の文' [--heading '## 見出し']... [--occurrence N] [--author NAME] '<コメント本文>'
```

anchor は `heading_path` と `snippet` を**描画後テキスト**（`` `x` `` → `x`、`**x**` → `x` のようにインライン記法を剥がした形）で持つ。`mr comment add` は記法を自分で剥がし、作成前に本文へ解決できるか確かめ、解決できなければ何も書かずに exit 1 で止まる（snippet が本文に何回出るかも表示）。

- `--heading` は `#` 付きで、親から順に複数回指定する（例: `--heading '# 設計' --heading '## 認証'`）。末尾に `{color="..."}` のような属性ブロックがあるとエラー。本文の見出しに属性ブロックが付いているときは、属性の文字列も見出しの一部として照合されるので `--heading` を外して `--snippet` と `--occurrence` で指す
- `--occurrence` は 0 始まり（既定 0）。同じ見出し配下で同じ snippet が何個目か
- 書き込みガード・`--force` は `mr reply` と同じ。成功すると `added c-NNN (lines N-M)` を出す
- HTTP で作るなら `POST /api/comments` でも同じ契約（詳細は `GET /api/help`）

### エディタが描画できる記法

mermaid（```` ```mermaid ```` フェンス）・表・タスクリスト・言語付きコードブロックの色付け・frontmatter など、描画できる記法の一覧は `GET /api/help` の「エディタが描画できる記法」を参照。

## このリポジトリで作業する Claude へ

- Go: `internal/`, `cmd/server/`（API サーバ）, `cmd/mr/`（CLI）, `cmd/migrate/`
- Frontend: `frontend/src/`
- コメント sidecar の実装: `internal/reviewstore/`（review.json / history.jsonl / anchor 解決）
- コメント・レビュー API: `internal/handler/comments.go`, `review.go`, `hint.go`
- ファイル API / path traversal 防止: `internal/handler/files.go`, `internal/files/safepath.go`
- API 仕様の SoT: `internal/handler/helpdoc/api.md`（`GET /api/help` で配信）
- 設定: `internal/config/config.go`, `internal/server/server.go`
- 動作確認は `make run`（要 `REVIEW_ROOTS` または `REVIEW_ROOT`）。CI は `make ci`。
- サーババイナリは必ず `make build`（SPA ビルドを含む）で作る。`go build ./cmd/server` だけだと `internal/static/dist` の古い SPA を embed する。起動時に埋め込み SPA の `build-stamp.json` とビルド時の revision（`-ldflags` で注入）を照合し、不一致・スタンプ欠落・`make build` 経由でないビルドは起動を拒否する。
- 複数ルート対応の env 形式: `REVIEW_ROOTS='[{"name":"works","path":"/abs/works"},{"name":"rooms","path":"/abs/rooms"}]'`。単一ルートのみ使う場合は引き続き `REVIEW_ROOT=<dir>` でよい（その場合 `name` は basename になる）。
- リリース: `v*` タグ push で GoReleaser が Releases + homebrew-tap を更新（`.goreleaser.yaml` / `.github/workflows/release.yml`）。実行手順は `/release` スキル（`.claude/skills/release/SKILL.md`）に従うこと。
