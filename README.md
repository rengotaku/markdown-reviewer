# markdown-reviewer

ローカルの Markdown を Web エディタで開き、選択範囲にレビューコメントを付けて AI（Claude 等の LLM）と人間でレビューサイクルを回すツール。

- **正典の `.md` はクリーンなまま** — コメントは本文に埋め込まず、sidecar（`~/Library/Application Support/reviewer/` 等のユーザー設定ディレクトリ）で管理する
- **AI は `mr` CLI でコメントを読み書き** — `mr brief <path>` で対応が要る指摘と該当箇所の本文を読み、`mr apply` で本文の修正と返信をまとめて返す
- 保存時にファイル先頭へ HTML コメントの hint が注入され、AI がファイルを開いた瞬間に API / CLI をセルフディスカバリーできる
- リビジョン履歴を自動スナップショットし、Web UI 上で版間 diff を確認できる

## 仕組み

```
人間: Web UI で .md を開く → 範囲選択してコメント → （コメントは sidecar に保存）
AI:   mr inbox でコメントされたファイルを発見 → mr brief <path> で対応が要る指摘を読む
      → mr apply で本文の in-place 修正と返信をまとめて返す
人間: Web UI で diff とスレッドを確認 → 解決するか、再コメント
```

- **Go server** (`:8080`) — 設定ルート配下の `.md` の list / read / write + コメント・リビジョン API
- **React SPA** — TipTap ベースの WYSIWYG エディタ（build 時は Go バイナリへ embed され単一バイナリで動く）
- **`mr` CLI** — サーバと同じ内部パッケージで sidecar を直接読み書きする。**サーバ未起動でも動作**
- ローカル運用専用。認証なし。Path traversal は設定ルート配下に制限することで防ぐ

## インストール

### Homebrew

```bash
brew install rengotaku/tap/markdown-reviewer
```

`markdown-review-server`（Web UI + API サーバ）と `mr`（CLI）がインストールされる。

### ソースから

Go 1.24+ / Node.js 22+（`frontend/.node-version` 参照）が必要。

```bash
git clone https://github.com/rengotaku/markdown-reviewer.git
cd markdown-reviewer
make install   # Go モジュール + フロントエンド依存の取得
make build     # SPA を embed した単一バイナリを bin/ に生成（mr も同時にビルド）
```

## 起動

レビュー対象のディレクトリを **`REVIEW_ROOTS`**（JSON 配列、複数指定可）で指定する。
単一ディレクトリなら **`REVIEW_ROOT`** でもよい。両方未指定の場合、ファイル系 API は 500 を返す。

```bash
# 単一ルート
REVIEW_ROOT=$HOME/notes markdown-review-server

# 複数ルート: サイドバーにルートタブが並び、UI 上で切り替えられる
REVIEW_ROOTS='[{"name":"works","path":"'"$HOME"'/works"},{"name":"notes","path":"'"$HOME"'/notes"}]' \
  markdown-review-server
```

ブラウザで `http://localhost:8080` を開く。

| 環境変数 | デフォルト | 用途 |
|----------|-----------|------|
| `REVIEW_ROOTS` | (なし) | レビュー対象ルートの JSON 配列 `[{"name":..., "path":...}]`。各エントリに `"allow_symlink_hub": true` を付けるとそのルートは hub モード（下記） |
| `REVIEW_ROOT` | (なし) | 単一ルート指定（`name` は basename になる） |
| `REVIEW_ALLOW_SYMLINK_HUB` | `false` | 単一 `REVIEW_ROOT` を hub モードにする。ルート直下の**第一階層の symlink 子**を implicit sub-root として信頼し、その配下（外に出るリンク先）を開けるようにする。より深い階層の symlink 経由の外部脱出は依然として拒否 |
| `PORT` | `8080` | listen ポート |
| `HOST` | なし（`127.0.0.1` と `::1` だけ） | 待ち受けるアドレス。API に認証が無いので、ほかの端末から使うときだけ指定する |
| `MARKDOWN_REVIEWER_BASE_URL` | (リクエストの Host から導出) | hint に埋める base URL の固定 |

`name` は API の `?root=<name>` クエリとサイドバーのタブ名に使われる。`/` 等のパス区切りは含められない。

## 使い方

1. ブラウザで対象 `.md` を開き、「取り込み」でレビュー管理下に置く（`draft` → `review`）
2. 本文のコメントしたい範囲を選択し、コメントを追加（sidecar に保存され、本文は汚れない）
3. AI にレビュー対応を依頼する。AI は `mr` CLI で指摘を読み、本文を修正して返信する
4. Web UI でコメントを選ぶと、AI の返信が変えた箇所が本文に前の文と並んで出る。確かめたら解決する（`E` で解決して次へ、`R` で返信欄へ、`J` / `K` で前後のコメントへ）

### `mr` CLI（AI 向け推奨インタフェース）

```
mr inbox    [--root NAME] [--all]                        # open コメントを持つファイル一覧（更新の新しい順）
mr brief    <path> [--json]                              # 対応が要るコメント・該当箇所の本文・前回からの差分・返し方（--json: 別のモデルに渡す作業票）
mr comments <path> [--json] [--since ID] [--unanswered]  # コメント一覧
mr review   <path> [--all] [--since ID] [--unanswered]   # open コメントを整形 Markdown で表示
mr reply    <path> <id> <text> [--author NAME]           # スレッド返信（既定 author=ai）
mr apply    <path> [<json-file>|-]                       # 本文の修正と返信を 1 回で（書式は mr apply --help）
mr resolve  <path> <id>                                  # resolved にする（返信を読んだ人が行う）
mr reopen   <path> <id>                                  # resolved を open に戻す
mr open     <path|root-dir> [<extra-path>...] [--print]   # Web UI で開く（--print: URL のみ出力）
mr claude   [claude args...]                              # pty ラッパー経由で claude を起動（Linux の「AI へ送信」用）
```

パスは絶対 / cwd 相対のどちらでもよい。ルートは `REVIEW_ROOTS` 環境変数、無ければ launchd plist から自動解決する。

`mr brief --json` は、コメントへの対応を、ファイルを開けない別のモデルに任せるための作業票を出す。返答はそのまま `mr apply` に渡せる。本文だけで応えられないコメントは「引き継ぎ」として残り、次の `mr brief` にまた出る。

```zsh
mr brief doc.md --json |
  claude -p --model sonnet --system-prompt '作業票の how_to に従い、JSON だけを返す。' \
    --tools '' --setting-sources '' --strict-mcp-config --disable-slash-commands --no-session-persistence |
  mr apply doc.md
```

`mr claude` は claude を pty ラッパー経由で起動し、Web UI の「AI へ送信」を端末エミュレータに依存せず届ける（Linux 向け。macOS の既存 iTerm2 経路も並行して使える）。ラッパーは tty ごとに `$XDG_RUNTIME_DIR/markdown-reviewer/*.sock` を立て、サーバがそこへコマンド文字列と Enter を送る。`claude` を直接起動したセッションには送れず、従来どおりコマンドのコピーにフォールバックする。

`mr open` は渡されたパスから Web UI の `/{root}/{path}` deeplink を組み立てるので、手で作る必要はない。設定済み root のディレクトリそのもの（例: `mr open ~/code/<repo>`）を渡すと `/{root}` を開き、ファイル未選択のままその root のツリーを表示する。接続先は `MARKDOWN_REVIEWER_BASE_URL` → `PORT` → launchd plist の `PORT` → サーバ既定ポート（`8080`）の順に解決する。

`<path>` の後ろに追加パスを渡すと、それらは `?open=<rel>` として積まれ、背景タブとして開いた状態の URL になる（アクティブなのは `<path>` のみ）。追加パスは `<path>` と同じルート配下に限られる。別ルート・存在しないパスは警告のうえ無視され、他のファイルは開き続ける。ルート外（anonymous スロット行き）のパスは `<path>` 自身を含めて全体で1つまでで、2つ目以降を渡すと `mr open` はエラーで終了する。

### ルート外のファイルを単発でレビューする

設定ルートのどこにも属さないパスを `mr open` に渡すと、サーバの一時ルート `anonymous` に登録して開く。`REVIEW_ROOTS` を書き換える必要はない。

```zsh
mr open ~/some-other-repo/draft.md      # → http://localhost:8080/anonymous/draft.md
```

枠は1つだけで、別のファイルを開くと前のファイルは枠から降りる（そのとき前のファイルの sidecar も消える）。同じファイルを開き直す間はコメントは残る。登録はどこにも永続化しないので、サーバを再起動すれば枠は空になる。

読み書きできるのは渡した1ファイルだけ。同じディレクトリの他のファイルは `anonymous` からは触れない。`anonymous` を開いている間はファイルツリーも出ない（1本しかないため）。

サーバが起動していないと登録できないので、この経路は `mr open` が URL だけ出して終わることができない。

登録した後は `mr brief` / `mr comments` / `mr review` / `mr reply` / `mr resolve` も同じパスで通る。

```zsh
mr open ~/some-other-repo/draft.md      # 先に登録する
mr comments ~/some-other-repo/draft.md  # 登録済みなので読める
```

枠に入れられるのは `mr open` だけで、読み書き側のコマンドは枠を差し替えない。差し替えると、そのとき枠に入っていた別ファイルのコメントが黙って消えるため。未登録のパスを渡すと、先に `mr open` するよう案内して止まる。

## コメントモデル（sidecar）

- コメントは `<ユーザー設定ディレクトリ>/reviewer/<root>/<path>/review.json` に保存され、本文には埋め込まれない
- 各コメントは内容由来アンカー（`heading_path` + `snippet` + `occurrence`）で正典に紐付き、本文の軽微な編集に耐える。アンカー先が消えると `orphan` として明示される（AI の返信がその文を変えた・消したときは、一覧の元の場所に残る）
- リビジョン履歴は同ディレクトリの `history.jsonl` に保存（直前と同一内容は dedupe、上限 20 件）
- 保存されるファイル先頭には次の hint が強制注入される（HTML コメントなのでレンダリング時は不可視）:

```html
<!-- markdown-reviewer
本文はクリーンです。レビューコメントは別管理(sidecar)で、以下から取得します。
CLI(推奨):  mr brief <このファイルのパス>   # 対応が要るコメントと返し方（mr apply）が出る。解決は人が行う
レビュー(open, 整形済): GET http://localhost:8080/api/review/doc.md?root=notes
コメント(JSON):         GET http://localhost:8080/api/comments/doc.md?root=notes
API 全仕様:             GET http://localhost:8080/api/help
-->
```

## API

API 全仕様は `GET /api/help` が `text/markdown` で配信する（`internal/handler/helpdoc/api.md` を `go:embed`。仕様の SoT はこの 1 ファイル）。主要エンドポイント:

| Method | Path | 用途 |
|--------|------|------|
| `GET` | `/api/help` | API 仕様（AI セルフディスカバリー用） |
| `GET` | `/api/files` | 選択ルート配下の `.md` 一覧 |
| `GET/PUT` | `/api/files/*path` | ファイル読み書き（保存はアトミック、hint 注入 + リビジョン記録） |
| `POST` | `/api/ingest/*path` | `draft` → `review` への取り込み |
| `GET/POST/PATCH/DELETE` | `/api/comments/*path` | コメントの取得・作成・更新・削除 |
| `POST` | `/api/replies/*path?id=` | スレッド返信 |
| `GET` | `/api/review/*path` | open コメントを AI 向けに整形した Markdown |
| `GET` | `/api/revisions/*path` | リビジョン一覧 / 単一リビジョン本文 |

## macOS で常駐 (launchd)

`service` サブコマンドで launchd エージェントとして登録できる。brew でインストールしたバイナリでも、ソースから `make build` した `bin/markdown-review-server` でも同じ。

```bash
# 単一ルート（名前はディレクトリ名になる）
markdown-review-server service install --root ~/notes

# 複数ルート + ポート指定（name=path 形式で名前を明示できる）
markdown-review-server service install --port 15174 \
  --root ~/works --root notes=~/notes

# 状態確認 / 解除
markdown-review-server service status
markdown-review-server service uninstall
```

### 更新（brew upgrade 後の反映）

引数なしの `service install` は**既存 plist の設定（ルート・ポート）を引き継いで再ロード**する。

```bash
brew upgrade markdown-reviewer
markdown-review-server service install   # 設定そのままで新バイナリに入れ替え
```

- ルート指定の優先順位: フラグ > env（`REVIEW_ROOTS` / `REVIEW_ROOT`）> 既存 plist
- JSON 形式の `--review-roots '[{"name":...,"path":...}]'` / `--review-root DIR` も後方互換で使える
- ラベル: `com.user.markdown-reviewer`（`--label` で変更可）
- ポート: デフォルト `15174`
- 待ち受け: 自分の PC（`127.0.0.1` と `::1`）だけ。`service install` で登録した常駐では変更できない
- ログ: `~/Library/Logs/markdown-reviewer/markdown-reviewer.{out,err}.log`

## 開発

```bash
make run        # Go (air ホットリロード) + Vite を並列起動 → http://localhost:5174
make check      # lint + test（Go + frontend）
make ci         # CI 相当（カバレッジゲート付き）
make stop       # dev サーバ停止
```

詳細は `make help`。

## リリース（メンテナ向け）

`v*` タグを push すると GitHub Actions（GoReleaser）が darwin / linux × amd64 / arm64 のバイナリを GitHub Releases に公開し、[rengotaku/homebrew-tap](https://github.com/rengotaku/homebrew-tap) の Cask を自動更新する。

```bash
git tag v0.1.0 && git push origin v0.1.0
```

前提確認・バージョン決定基準・検証・失敗時リカバリを含む実行手順は [`.claude/skills/release/SKILL.md`](.claude/skills/release/SKILL.md) に定義されている。Claude Code からは `/release` で呼び出せる。

## ライセンス

[MIT](LICENSE)
