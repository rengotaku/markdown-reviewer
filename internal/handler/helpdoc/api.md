# markdown-reviewer API

Markdown ファイルへのレビューコメント付与・取得・参照のための API。
AI クライアントが API 仕様をセルフディスカバリーできるよう、このドキュメントは `GET /api/help` で配信される。

正典（最新版）の `.md` 本文は**クリーン**で、レビューコメントは本文に埋め込まれず
別管理（sidecar: `<os.UserConfigDir()>/reviewer/<root>/<path>/review.json`。macOS では
`~/Library/Application Support/reviewer/...`、`XDG_CONFIG_HOME` 設定時はその配下）に保持される。
各 `.md` の先頭には書き込み時に以下の hint が強制注入されるので、AI は API を発見できる:

```
<!-- markdown-reviewer
本文はクリーンです。レビューコメントは別管理(sidecar)で、以下から取得します。
CLI(推奨):  mr brief <このファイルのパス>   # 対応が要るコメントと返し方（mr apply）が出る。解決は人が行う
レビュー(open, 整形済): GET <base-url>/api/review/<path>?root=<root>
コメント(JSON):         GET <base-url>/api/comments/<path>?root=<root>
API 全仕様:             GET <base-url>/api/help
-->
```

## CLI: `mr`（AI 向け推奨インタフェース）

シェルから直接コメントを読み書きできる CLI。URL 組み立て・`?root=` の指定が不要で、パスは
絶対パスでも cwd 相対でもよい（設定済みルート配下であること）。HTTP ではなくサーバと同一の
内部パッケージを直接使うため、**サーバ未起動でも動作**し、Web UI と同じ sidecar を読み書きする。

```
mr inbox    [--root NAME] [--all]    # open コメントを持つファイルを更新の新しい順に一覧
mr brief    <path> [--json]          # 対応が要るコメント・該当箇所の本文・前回からの差分・返し方（--json: 別のモデルに渡す作業票）
mr comments <path> [--json] [--since ID] [--unanswered]   # コメント一覧（解決位置 / orphan）
mr review   <path> [--all] [--since ID] [--unanswered]    # open コメントを整形 Markdown で（/api/review 相当）
mr reply    <path> <id> <text> [--author NAME]   # スレッド返信（既定 author=ai。常に ai: true）
mr apply    <path> [<json-file>|-] [--author NAME] [--force]  # 本文の修正と返信を 1 回で反映
mr resolve  <path> <id>              # resolved にする（返信を読んだ人が行う）
mr reopen   <path> <id>              # resolved を open に戻す
mr comment add <path> --snippet TEXT [--heading H]... [--occurrence N] [--author NAME] [--force] <text>  # アンカー付きコメントを作る
mr open     <path> [<extra-path>...] [--comment ID] [--print [--replace-slot]]  # Web UI で開く（--print: URL のみ）
```

ルートは `REVIEW_ROOTS` 環境変数、無ければ launchd plist から自動解決する。

「人がコメントした」と言われたら **`mr inbox` でどのファイルか特定** → `mr brief <path>` で読む。返信済みや解決済みも見るときは `mr comments <path>`。前回見た以降の新規だけなら `--since <最後に見た ID>`、AI 未対応分だけなら `--unanswered` を付ける。コメント ID は `c-NNN` の単調増加なので、`mr comments` 末尾の最大 ID を控えておけば次回の `--since` に使える。

### `mr brief`（対応に要る情報を 1 回で読む）

「AI へ送信」が送るコマンド。次をまとめて出す。

- 対応が要るコメント（open で、最後の発言が AI でないものと、引き継ぎで終わっているもの）と、そのスレッド。ほかは件数だけ出す
- 前回読んでからの本文の差分。2,000 字を超えるときは、増減の行数と、差分を出す `mr diff` のコマンド
- コメントが付いた箇所の生の Markdown。直前の見出しから次の見出しの手前まで（見出しに付いたコメントは、その下の階層まで）。
  1 か所 1,500 字、合計 6,000 字までで、載せきれない箇所は行番号で示す
- 対応のしかたと、パスとコメント ID を埋めた `mr apply` の雛形

全体は 9,000 字ほどに収める。Claude Code の hook の出力は、1 万字を超えると先頭の 2KB しか文脈に入らないため。
コメントの本文は省かない。コメントが多くて収まらないときは初めの分だけを載せ、残りは、返信した後の `mr brief` で出す。読み終えると、`mr comments` と同じく `last_read` を記録する。

### `mr brief --json`（コメントへの対応を別のモデルに任せる）

ファイルを開けず、会話の経緯も知らないモデル（以下、担当）に 1 回渡して、返答を受け取るための作業票。
担当を起動するのは使う側で、`mr` はモデルを呼び出さない。

```json
{
  "how_to":   "担当への指示文",
  "path":     "/abs/doc.md",
  "document": "本文の全文（hint を除く）",
  "comments": [{"id": "c-001", "location": "## 認証 (L12)", "target": ["対象の文"], "body": "コメントの本文",
                "replies": [{"from": "ai", "body": "…"}, {"from": "human", "body": "…"}]}],
  "answer":   {"base_sha": "作業票の版", "edits": [], "replies": [{"id": "c-001", "body": ""}], "handoffs": [], "summary": ""}
}
```

- 担当は `answer` を埋めて返す。使う側は、それをそのまま `mr apply` に渡す
- `comments` は `mr brief` と同じ、対応が要るコメントだけ。字数の上限は無い
- 決定事項などの背景は入らない。応えるのに要るなら、使う側が添えて渡す
- `last_read` は記録しない。担当が直した箇所は、元のセッションが次に `mr brief` を読むとき差分に出る

### `mr apply`（本文の修正と返信をまとめる）

AI のツール呼び出しは 1 回ごとにセッションの文脈全体を送り直すので、Edit と `mr reply` を件数分
繰り返すより、1 回にまとめた方が安い。入力は JSON（ファイル、または `-` / 省略で標準入力）:

```json
{
  "edits":   [{"old": "置換前の文字列", "new": "置換後の文字列", "for": ["c-001"]}],
  "replies": [{"id": "c-001", "body": "返信本文"}]
}
```

- `edits` は先頭から順に適用する。`old` が本文（先頭の hint を除く）にちょうど 1 回現れなければエラー（0 回・2 回以上とも。重なり合う一致も 2 回と数える）
- `new` は必須。削除するときは `""` を明示する（欠落・`null` はエラー）。JSON は 1 つだけで、後ろに余分なデータがあればエラー
- `for` は、その修正がどのコメントへの対応かを表すコメント id の配列（`replies` か `handoffs` にある id だけ）。画面は、選んだコメントの分の変更だけを本文に出す。返信が 2 件以上あるときは必須で、無ければエラー。返信が 1 件以下なら省略できる。整合を取るための付随の修正にも、きっかけになったコメントの id を書く
- 書き込む前に全件を検証する。照合の失敗、存在しない ID、resolved の ID、空の返信、同じコメントへの 2 つ目の返信が 1 件でもあれば何も書かない
- `mr reply` と同じ書き込みガード（前回読んだ後に本文が変わっていれば止まる。`--force` で解除）
- 本文を書く前に、修正前の本文を revision として残し（残せなければ何も書かない）、コメントのアンカーを張り直し、書いた本文を revision（author は `--author`、既定 `ai`）として残す
- 最後に新しい本文で `last_read` を記録するので、続けて `mr reply` / `mr comments` を実行しても drift 扱いにならない
- 成功すると、直した行と、まだ返信していない open コメントの ID を出す
- resolve はしない。`edits` / `replies` はどちらかが空でもよい（両方空で `handoffs` も無ければエラー）

担当の返答（`mr brief --json` の `answer` を埋めたもの）では、次の欄も使う。返答の全体を ` ``` ` で囲んだものも読む。

- `base_sha`: 作業票の版。作業票の値をそのまま書く（中身は、本文の版と、渡したコメントごとの版）。この欄があるときは
  `last_read` と比べず、更新もしない。次のどれかなら何も書かない（`--force` で解除）
  - 作業票を作った後に、本文か、渡したコメント（やり取り・解決の状態を含む）が変わった
  - 渡したコメントのうち、`replies` にも `handoffs` にも無いものがある。後から付いたコメントは数えない
  - 作業票に無いコメントへ返している
- `handoffs` か `summary` があるのに `base_sha` が無ければエラー。元のセッションが読んだことになり、担当の直した箇所が差分に出なくなるため
- `handoffs`: 担当が応えられないコメント。`[{"id": "c-002", "note": "調べること・すること"}]` の形で書く。
  `note` は `handoff: true` の返信として残る。返信済みには数えないので、次の `mr brief` にまた出る。
  検証は `replies` と同じで、同じ id を `replies` と `handoffs` の両方に書くとエラー。
  一部だけ直して残りを引き継ぐときは、`edits` の `for` にもその id を書く
- `summary`: 対応のまとめ。結果の先頭に出すだけで、保存はしない

### `mr comment add`（アンカー付きコメントを作る）

```
mr comment add <path> --snippet TEXT [--heading H]... [--occurrence N] [--author NAME] [--force] <text>
```

- `--snippet` は対象の文（描画後テキスト）。`**x**` や `` `x` ``、`&gt;` などの記法は、そのままでは一致しない
  ときに CLI が描画後テキストへ直してから照合するので、本文の行をそのまま渡してもよい（ただし行頭のブロック記号は付けない方が安全）
- `--heading` は複数回指定でき、見出しパスを親から順に並べる。各値は **`#` 付きの描画後見出し**
  （例: `--heading '# 設計' --heading '## 認証'`）。省略すると見出しで絞らない
- `--heading` の末尾に Pandoc 風の属性ブロック（`{color="purple_bg"}` など）が付いているとエラー。
  なお本文の見出しにこの属性ブロックが付いている場合、サーバも画面も属性の文字列を含めた見出しとして
  照合するため、属性を除いた `--heading` では一致しない。その場合は何も書かずに理由を表示するので、
  `--heading` を外して `--snippet` と `--occurrence` だけで指す
- `--occurrence` は 0 始まり（既定 0）。負の値はエラー
- `--author` の既定は `ai`（`mr reply` と同じ）。作成するコメントは `scope: inline`・`status: open`
- `mr` CLI が書くコメント・返信（`mr comment add` / `mr reply` / `mr apply`）は、`--author` に何を渡しても常に `ai: true` になる
- 作成前に本文に対してアンカーを解決し、解決できなければ何も書かずに exit 1（snippet が本文に何回
  出るかを併せて表示する）。`POST /api/comments` が 422 で拒否するのと同じ基準で、行指紋
  （`line_fingerprint`）も同じ処理で付ける
- `mr reply` と同じ書き込みガード（前回読んだ後に本文が変わっていれば止まる。`--force` で解除）
- ルート外のファイルは `mr open` で anonymous スロットに入っているときだけ使える（他のサブコマンドと同じ）
- 成功すると `added c-NNN (lines 12-12)` のように作成したコメント id と解決した行範囲を 1 行で出す

### `mr open --print`（URL だけ出す）

`--print` は URL を出すだけのモードで、anonymous スロットを入れ替えない。`<path>` が設定済みルートの
外にあるときは、スロットが既に `<path>` を保持していればその URL を出し、空または別のファイルが
入っていれば何も登録せず exit 1 で止まる（エラーにスロットの中身を表示する）。入れ替えてよいときは
`--replace-slot` を付ける（`--print` を外した通常の `mr open` は従来どおり入れ替える。入れ替えると
スロット内の旧ファイルのコメントは破棄される）。

## ベース URL

サーバを起動した HTTP オリジン（例: `http://localhost:15174`）。
hint URL は環境変数 `MARKDOWN_REVIEWER_BASE_URL` で固定でき、未設定時はリクエストの Host ヘッダーから組み立てる。

## ルート

`?root=<name>` ですべてのファイル系エンドポイントが受け取るルート名。
省略時は最初に宣言されたルート (`REVIEW_ROOTS` の先頭) がデフォルト。

---

## コメントモデル（sidecar）

コメントは `review.json` に保存され、本文には埋め込まれない。各コメントは**内容由来アンカー**
（`heading_path` + `snippet` + `occurrence`）で正典に紐付く。`occurrence` は、同じ見出し配下で
同じ `snippet` が何個目に出てくるかを **0 から数える**（1 回しか出てこない文なら `0`）。ロード時に正典本文を再走査して
位置（`context.line_range`）を復元する。見つからなければ `orphan: true`（位置不明として明示）。

複数行にまたがる選択も、`anchor`（先頭ブロック）+ `anchors[]`（2 件目以降）で**全ブロックに
アンカー**する（`scope` は `inline` のまま）。`context.line_range` はその中で解決できた
アンカーの `[最小行, 最大行]`。`orphan: true` になるのは**全アンカーが解決不能なときのみ**で、
一部だけ解決できれば `orphan: false`・`line_range` はその解決分だけから算出される。
単一ブロック選択時は `anchors` が空になり、保存形・API 形とも旧来と完全に一致する。

> **アンカーを自分で作るとき（`POST /api/comments` で `anchor` を指定する／CLI で起票する）の契約**:
> `heading_path` と `snippet` は **描画後テキスト（インライン記法を除去した形）** で書くこと。
> 具体的には、コードスパン `` `x` `` → `x`、強調 `**x**`/`*x*`/`__x__`/`_x_` → `x`、
> 取り消し線 `~~x~~` → `x`、リンク `[text](url)` → `text` のように記法を剥がした文字列を使う
> （コードスパン内部は literal。例: `` `_watchlist.md` `` は `_watchlist.md` のまま）。
> バックスラッシュのエスケープも描画後の文字で書く（`\[新\]` → `[新]`）。エディタは保存時に `[` `_` `*` などをエスケープするが、照合も本文の行ではエスケープを外した形で行う。コードブロック（フェンス・インデント）の中の `\` は literal なので、そのまま書く。
> 文字参照も描画後の文字で書く（`&gt;` → `>`、`&amp;` → `&`、`&#62;` → `>`）。コードスパン・コードブロックの中は literal のまま。
> 連続する空白は 1 つにまとめて書く（エディタがまとめて表示するため。コードブロックの中を除く）。画像（`![alt](x.png)`）は文字を持たない。
> サーバは本文を CommonMark として解析し、行ごとの描画後テキストと照合する（エディタの markdown-it と同じ仕様）。
> 段落の中の改行（行末に空白を置かない改行）をまたぐ snippet は、改行を半角スペース 1 つにして書く（エディタはその改行をスペースとして表示する）。どの 1 行にも一致しないときだけ、サーバは段落の行をスペースでつないで照合し直す。このときの `occurrence` は、一致する段落が何個目かを数える。
> CLI で起票するなら `mr comment add`（記法の除去・解決の確認・行指紋の付与をまとめて行う）を使う。
> 正典本文の生 Markdown をそのままコピーすると記法が残り、**照合に失敗して `orphan` になる**。
> 見出しに記法が含まれる場合に特に注意。位置解決は行番号ベースではなく snippet 一致なので、
> 本文の軽微な編集には耐えるが、アンカーした**そのテキスト自体**が書き換わると orphan 化する。
>
> **行頭のブロック記号（`>` / `-` `*` `+` / `1.` `1)` / `#`）は付けても付けなくてもよい**。
> 記号付きの snippet は、サーバも Web UI も記号を外して照合し直す（記号は描画後テキストにも
> ProseMirror のブロックテキストにも現れない）。ただしこの照合し直しは一致が 1 箇所のときだけ成立し、
> `occurrence` は使われない。**付けない方が安全**。付けた場合、ハイライトの範囲は記号を除いた本文部分になる。

| scope | 意味 | anchor |
|-------|------|--------|
| `inline` / `block` | テキスト範囲への注釈 | `anchor` 必須。複数行選択時は `anchors[]`（2 件目以降）も付く |
| `cross_section` | 複数見出し横断 | `anchors[]`（複数） |
| `global` | ファイル全体 | なし（`context: null`） |

`status` は `open` / `resolved`。返信は `replies[]`。

## GET /api/comments/*path

`review.json` のコメントを構造化 JSON で返す（`?root=` 対応）。各コメントはアンカーを
解決した `context`（`global`/orphan は `null`）と `orphan` フラグを含む。

```json
{
  "file": "doc.md", "root": "rooms",
  "summary": { "total": 2, "by_scope": {"inline":1,"global":1}, "by_status": {"open":1,"resolved":1} },
  "comments": [
    { "id": "c-001", "scope": "inline", "author": "reviewer", "date": "2026-11-26", "ts": "2026-11-26T17:19:13+09:00", "body": "36 時間では？",
      "status": "open", "anchor": {"heading_path":["## トークンの期限"],"snippet":"24 時間","occurrence":0},
      "context": {"heading_path":["## トークンの期限"],"line_range":[5,5]}, "orphan": false,
      "replies": [{"author":"ai","ai":true,"date":"2026-11-26","ts":"2026-11-26T17:30:02+09:00","rev_id":"r-003","body":"直しました"}] },
    { "id": "c-002", "scope": "global", "body": "もう少し簡潔に", "status": "resolved", "context": null, "orphan": false }
  ]
}
```

`ai: true` は、そのコメント・返信を AI が書いたことを表す（人が書いたものには付かない）。
画面は `author` ではなく `ai` を見て AI の表示（アバター「AI」・赤）にし、AI のコメント・返信を
編集・削除できないようにする。`author` は表示名で、AI が書いたものでも `ai` 以外の名前でよい。
`ai` が無い時期に `author: "ai"` で保存されたコメント・返信にも、取得時は `ai: true` を付けて返す。

`handoff: true` は、コメントに応えずに引き継いだ返信を表す（`mr apply` の `handoffs` だけが付ける。
`POST /api/replies` に書いても無視する）。最後の返信がこれなら、コメントはまだ対応が要る。画面は返信に
「引き継ぎ」と付け、コメントを「AI の番」に入れる。

## POST /api/comments/*path

コメントを作成する（**ファイルが取り込み済み=review 状態であること**。draft は 409）。
ボディ: `{ scope, body, author?, ai?, date?, group_id?, anchor?{heading_path,snippet,occurrence}, anchors?[] }`。
AI が書くコメントは `"ai": true` を付ける（付けないと、`author` が何であっても人のコメントとして表示される）。
`author: "ai"` だけを送った場合も `ai: true` として保存する。
`id` はサーバが採番（`c-NNN`）、`status` は `open` 既定。`ts`（RFC3339・秒まで）もサーバが書き込み時刻で入れる（`date` は日付のみのまま。古いデータには `ts` が無いので、無いときは `date` を使う）。201 で作成コメントを返す。

アンカー付きのコメントは、作成時点の正典本文でアンカーを解決できなければ **422** で拒否され、
保存されない（複数アンカーの場合は全件が解決できないときのみ。`orphan` の定義と同じ）。
`snippet` の記法の剥がし忘れや `occurrence` のずれ（0 始まり）を疑うこと。
位置不明のまま残したいときだけ `?allow_orphan=1` を付けると、201・`orphan: true` で保存される。

## PATCH /api/comments/*path?id=<id>

status / body を更新する。ボディは `{ "status": "resolved" }`（`open`/`resolved` のみ）
または `{ "body": "新しい本文" }`、もしくは両方。いずれも未指定なら 400。
resolved なコメントの本文は変えられない（409）。同じ要求で `"status": "open"` を指定すれば、再開と本文の修正をまとめて行える。

## DELETE /api/comments/*path?id=<id>

コメントを削除する（204）。

## POST /api/replies/*path?id=<id>

コメントにスレッド返信を追加する。ボディ: `{ body, author?, ai?, date? }`。`ai` の扱いは `POST /api/comments` と同じ。返信にもサーバが `ts` を入れる。`mr apply` が本文を直したときは、同じ呼び出しで書いた返信に、その修正が作った版の id を `rev_id` に入れ、その返信の分の変更が何行目かを `edit_lines` に入れる。`edit_lines` は `[{"old": [最初の行, 最後の行], "new": [最初の行, 最後の行]}, ...]` で、`old` は直す前の本文、`new` は `rev_id` の版の本文の行（どちらも hint を除いた本文で 1 始まり）。消しただけなら `new` が、足しただけなら `old` が無い。対応する修正が無い返信には、どちらも無い。`edit_lines` が無い古い返信は、版の変更のどれが自分の分か分からない。
resolved なコメントには追加できない（409。先に `?status=open` で reopen する）。

## GET /api/review/*path

open コメントを **AI 向けに整形した Markdown** で返す（`?status=all` で resolved も含む）。
各コメントの解決位置（行番号 / orphan）・対象 snippet・指摘・返信を 1 リクエストで読める。

### Errors（コメント系共通）

| Status | 条件 |
|--------|------|
| 400 | path が `.md` 以外 / traversal / 未知 root / 必須項目欠落 |
| 404 | ファイル無し / コメント id 無し |
| 409 | 未取り込み（draft）への作成・更新 / resolved コメントへの返信・本文編集（先に reopen が必要） |
| 422 | `POST /api/comments` でアンカーを解決できない（`?allow_orphan=1` 無し） |
| 500 | files API 未設定 |

---

## GET /api/files

選択ルート配下の `.md` ファイル一覧（再帰）。

## GET /api/files/*path

ファイル内容を返す（先頭の AI hint コメント込み）。レスポンスには `sha`（返した `content` の
生バイト列の sha256 hex ダイジェスト、64 文字小文字）が含まれる。この値を次の `PUT` の
`If-Match` にそのまま渡せる。

## PUT /api/files/*path

ファイルを保存する。リクエストボディは `{ "content": "..." }`。
**サーバが先頭の AI hint コメントを強制注入**し、保存・レスポンスとも hint 込みになる。
保存は tmp ファイル + rename によるアトミック書き込み。レスポンスには `state`（`"draft"` | `"review"`）と
`sha`（実際に書き込んだ最終バイト列の sha256 hex）が含まれる。

**保存はリビジョン履歴を作らない。** 未 ingest のファイルはここで ingest される（`review` へ遷移する）が、
スナップショットは取らない。リビジョンは AI への受け渡しの記録なので、作成は
`POST /api/revisions/*path`（Web UI が `mr brief` コマンドを送るとき・コピーするときに叩く）と
AI の外部編集の取り込み（`SyncExternalEdit`）に限られる。

### 競合検知（任意・`If-Match`）

`GET /api/files` または `GET /api/stat` で取得した `sha` をリクエストヘッダー
`If-Match: <sha256hex>`（ダブルクオート囲みも許容）として送ると、書き込み直前のディスク上の
内容がその値と一致する場合のみ保存する。ヘッダーを付けなければ従来どおり last-write-wins
（`mr` CLI 等の既存呼び出し元は無変更で動作する）。

| Status | 条件 |
|--------|------|
| 412 | `If-Match` を指定したが、ディスク上の現在内容の sha が一致しない（対象ファイルが未存在の場合も含む）。ボディ: `{ "error": "...", "sha": "<現在の sha（未存在時は空文字）>", "modified": "<現在の mtime>" }`。書き込みは行われない |

## GET /api/stat/*path

ファイルの mtime / ctime / `sha`（現在のディスク上バイト列の sha256 hex）と
`state`（`"draft"` | `"review"`）を返す（外部更新検知用、`content` は含まない）。
mtime は秒精度のため、同一秒内の 2 回の保存を区別できない — `sha` はそれでも変化するため、
同一秒内の外部更新（同時編集競合）を検知する手段として使う。

## POST /api/stat/batch

複数ファイルの `state` と `hasOpenComments` を 1 リクエストでまとめて返す。
タブごとに `GET /api/stat/*path` を並列発行するとブラウザの同時接続上限（1オリジン 6 本）を
使い切り、他のリクエストが詰まるため用意されている。

リクエスト:

```json
{ "files": [ { "root": "works", "path": "a.md" }, { "root": "rooms", "path": "b.md" } ] }
```

`root` は省略・空文字で既定ルートを指す（`?root=` と同じ規則）。1 リクエストあたり最大 500 件。
超過すると 400。

レスポンス:

```json
{ "results": [
  { "root": "works", "path": "a.md", "state": "review", "hasOpenComments": true },
  { "root": "rooms", "path": "b.md", "hasOpenComments": false, "error": "not_found" }
] }
```

`root` / `path` はリクエストの値をそのまま返すので、順序に依存せず突合できる。
個々の失敗は HTTP ステータスではなく要素の `error` で返す（`not_found` | `bad_request` |
`internal`）。1 件の失敗で他の結果を落とさないため。

**`sha` と mtime / ctime は含まない。** これらを返すには全ファイルの内容を読む必要があり、
数百件のバッチでは本末転倒になるため。単一ファイルで `sha` が要る場合は
`GET /api/stat/*path` を使う。

## GET /api/events

`text/event-stream`。ファイル変更を `data: <json>\n\n` で push する（一定間隔ごとに
`:keep-alive` コメント行も送る）。各イベント: `{ "kind": "tree"|"file"|"comments", "root": "...",
"path": "...", "mtime"?: "...", "sha"?: "..." }`。`sha` は `kind:"file"` のときのみ、変更後ファイルの
sha256 hex（読み取り失敗時は省略）。`kind:"tree"` には `sha` を含めない。
サーバ起動直後、ファイル監視（fsnotify）の初期登録が完了するまでこのエンドポイントへの接続は
レスポンスヘッダーも含めて何も返さない（接続はブロックされる）。クライアントが切断すればその
まま何も送らずに終了する。この待ち合わせにより、監視開始前に発生した変更を push で見逃す窓を
塞いでいる。

## ファイル間の相対リンク

Web UI（Tiptap エディタ）は、本文中の Markdown リンク `[text](href)` の `href` を、開いている
ファイルの root-relative パスを基準に解決し、**同一レビュールート配下の他ファイルを指すリンク**
だけを「内部リンク」として扱う。内部リンクはクリックで対象ファイルを別タブとして開き、ホバー
すると内容プレビューを表示する。それ以外の `href` はアイコン付きで新規タブに開く外部リンクと
して扱われ、`#heading` のようなページ内アンカーは何もしない。

解決規則:

- `./` / `../` から始まる相対パスは、リンクを書いたファイル自身の場所を基準に解決する
- `/` から始まるパスはレビュールートの先頭からの絶対パスとして解決する
- `?query` と `#fragment` は解決前に切り落とす（対象ファイルの特定にのみ使う）
- パーセントエンコード（`%20` 等）はデコードしてから解決する

次の場合は内部リンクにならず、外部リンク扱いになる:

- スキーム付き URL（`https:`, `mailto:` 等）
- プロトコル相対 URL（`//host/...`）
- `#` のみで始まるページ内アンカー
- `..` でレビュールートの外に出るパス

**AI 向けの推奨**: 同一ルート配下の関連ファイルに触れるときは、ファイル名を文字列で書くのでは
なく相対リンク（`[text](./path.md)` 等）で書く。Web UI 上でクリック遷移・ホバープレビューが
効くようになる。

## GET /api/dirs

選択ルート配下の即時子要素（dirs + `.md` files）を遅延ロード用に返す。

## GET /api/config

設定済みルート一覧 (`review_roots`) と legacy デフォルトを返す。

---

## マネージド・レビューセッション

正典（最新版）の `.md` は元フォルダにそのまま残し、レビュー状態（コメント / リビジョン履歴）は
正典フォルダの外 — ユーザー設定ディレクトリ `<os.UserConfigDir()>/reviewer/<root>/<相対パス>/`（macOS: `~/Library/Application Support/reviewer/...`）— に分離して保持する。
DB には置かない（本番 DB は `:memory:` で再起動消失するため）。

- `review.json` … コメント（schema は後続作業）
- `history.jsonl` … リビジョンの全文スナップショット（diff 用）

ライフサイクル: `draft`（管理外）→ **取り込み** → `review`（履歴・コメント管理下）。

## POST /api/ingest/*path

正典を `draft` → `review` に遷移させる（`~/.config/reviewer` 配下に管理エントリを生成）。
**正典バイト列は動かさない**。冪等（再取り込みは既存エントリを保持）。

Response: `{ "path": "doc.md", "root": "rooms", "state": "review" }`

| Status | 条件 |
|--------|------|
| 404 | 正典ファイルが存在しない |

## GET /api/revisions/*path

`id` クエリの有無で 2 通り:

- **`id` なし** … リビジョン一覧（新しい順、本文なし）
  `{ "path": "...", "root": "...", "revisions": [ { "id": "r-002", "ts": "...", "author": "ai" }, ... ] }`
- **`id=<rev>`** … 単一リビジョンの本文（hint 除去済み）
  `{ "id": "r-001", "ts": "...", "author": "human", "content": "# ..." }`

diff はクライアント側で計算する（サーバは版の中身を返すだけ）。
`review` 状態でない / 履歴のないファイルは空リストを返す。

| Status | 条件 |
|--------|------|
| 404 | `id` 指定だが該当リビジョンなし |

## POST /api/revisions/*path

ディスク上の**現在の本文**を新しいリビジョンとして記録する（hint 除去済み）。未 ingest なら先に ingest する。

Query: `author`（既定 `human`）

Response: `{ "path": "...", "root": "...", "created": true, "revision": { "id": "r-003", "ts": "...", "author": "human" } }`

前回のリビジョンと内容が同じ場合は追加せず `{ "created": false }` を返す。

**リビジョンは保存の記録ではなく、AI への受け渡しの記録である。** `PUT /api/files` は
リビジョンを作らない（自動保存が数秒ごとに走るため、保存ごとに積むと上限 20 件を
すぐ使い切り、diff の基準＝AI が最後に読んだ状態が押し出されて消える）。
Web UI は `mr brief` コマンドを送るとき・コピーするときに、このエンドポイントを叩く。
AI が直接編集した内容は従来どおり自動で取り込まれる（`SyncExternalEdit`）。

| Status | 条件 |
|--------|------|
| 404 | 正典ファイルが存在しない |

## POST /api/revisions/*path?id=\<rev\>&action=restore

指定した revision の本文（hint 除去済み）を正典へ書き戻す（issue #282）。`PUT /api/files` と
同じパスロック・atomic write を使い、書き込み後に `RecordAppWrite` する（自動保存を外部編集と
誤検知させないため）。

書き戻し前に**現在の本文を新しい revision として自動で積む**（`POST /api/revisions` と同じ
`AppendRevision`）。これで復元自体を取り消せるし、履歴も失わない。コメントの anchor は
「書き戻し前の本文 → 復元後の本文」で再解決する（`ReanchorReview`。解決できないものは orphan
のまま残る）。正典先頭の hint ブロックは保持する（revision の本文には hint が無いので、書き戻し
時に現在の本文の hint を前置する）。

Query: `id`（必須・書き戻す revision）、`author`（既定 `human`。書き戻し前に積む revision の author）

`mr restore` はこのエンドポイントの薄いラッパーではなく `internal/reviewstore.Restore` を直接呼ぶが、
挙動は同じ。ただし author の既定値は異なる: CLI 経由の復元はディスク上の現在の本文を誰が書いたか
（Web UI の保存か、外部エディタか、AI か）を判別できないため、既定を `external`（`SyncExternalEdit`
と同じラベル）にしている。Web UI からの復元は直前の本文を人が保存しているのが通常なので、この
エンドポイントの既定は `human` のままでよい。

Response は `PUT /api/files` と同じ形: `{ "path": "...", "content": "...", "modified": "...", "created": "...", "root": "...", "state": "review", "sha": "..." }`

| Status | 条件 |
|--------|------|
| 400 | `id` 未指定 |
| 404 | 正典ファイルが存在しない、または `id` に該当する revision がない（未 ingest・履歴なしを含む） |

---

## エディタが描画できる記法

Web UI のエディタ（TipTap + `tiptap-markdown`）が描画し、保存時に Markdown へ書き戻せる記法。
実装で確認できたものだけを挙げる。ここに無い記法は、描画されずソースの文字として見えるか、
書き戻しで形が変わることがある。

| 記法 | 書き方 | 備考 |
|------|--------|------|
| 見出し・段落・強調・取り消し線・インラインコード | `#` 〜 `######` / `**x**` / `*x*` / `~~x~~` / `` `x` `` | StarterKit |
| 引用・箇条書き・番号付きリスト・水平線・改行 | `>` / `-` / `1.` / `---` | StarterKit |
| 表 | GFM のパイプ表 | 列幅のドラッグ変更はできない |
| タスクリスト | `- [ ] x` / `- [x] x` | 入れ子可 |
| コードブロック | ```` ```言語 ```` のフェンス | 言語付きは色付け（下記） |
| mermaid の図 | ```` ```mermaid ```` のフェンス | 下記 |
| リンク | `[text](url)` / `<https://…>` / 素の `https://…` | 素の URL は書き戻しでもそのまま残る |
| frontmatter | ファイル先頭の `---` で囲んだ YAML | 本文には入らず、エディタの上に読み取り専用の表で表示。保存時はそのまま戻す |
| 生の HTML | `<br/>`・HTML コメント・`<div>…</div>` など | 描画はされず、ソースの文字として表示し、そのまま書き戻す（意図的） |

**mermaid**: ```` ```mermaid ```` のフェンスに図のソースを書く（フェンス内を空にすると "Empty mermaid block"）。

````
```mermaid
graph TD
    A[Start] --> B[End]
```
````

図の種類はエディタ側で制限していない。ソースをそのまま `mermaid`（`^11.14`）に渡して SVG にするので、
その版が対応する図が描ける。構文エラーのときは図の代わりにエラー文を表示する。ブロックの
ホバーで図とソースを切り替えて編集できる。

**コードブロックの色付け**: 言語名が次のものだけ色が付く。それ以外の言語名・言語なしは色の無い
コードブロックとして描画する。
`bash` `css` `diff` `dockerfile` `go` `ini` `javascript` `json` `markdown` `python` `ruby` `sql`
`typescript` `xml` `yaml`、および別名 `sh` `shell` `zsh` `console`（bash）/ `js` `jsx`（javascript）/
`ts` `tsx`（typescript）/ `py` / `rb` / `yml` / `html`（xml）/ `toml` `hcl` `tf` `terraform` `dotenv`（ini）/
`md` / `patch` / `psql` `mysql` / `docker`。

画像（`![alt](url)`）を描画する拡張は登録されていない。見出しの属性ブロック `{...}` も解釈せず、
見出しの文字列の一部として扱う。

## AI 向けの使い方

正典本文にレビューマーカーは無い。**推奨は CLI `mr`**: `mr brief <path>` で対応が要るコメントと該当箇所の本文を読み、
`mr apply` で本文の in-place 更新と返信を 1 回で返す。解決は、返信を読んだ人が行う。CLI が使えない環境では HTTP API（`GET /api/review` → 本文を `PUT /api/files`
→ `POST /api/replies`）で同じことができる。`.vN.md` 等の派生ファイルは作らない。

## AI セッションへの引き継ぎ

### `POST /api/agents/register/*path?root=<name>`

`mr open` が呼ぶ best-effort 登録。本文は `{"agent_id":"claude","pid":123,"session_id":"..."}`。
公開セッション JSON と実プロセスを照合できた場合のみ `{"registered":true}`。
ファイルとセッションの対応は sidecar と同じ保存先の `agent-owners.json` にも書き、
サーバ起動時に読み戻す。読み戻す時点で終了が確認できたセッション（PID が変わったものを含む）の対応は捨てる。
確認が失敗・時間切れになった対応は残す（生きていないセッションの対応は送り先の選択で使われない）。
ファイルが無い・壊れている場合は対応なしで起動する。
追加パスにも登録する。サーバ停止中や旧版でも `mr open` 自体は継続する。

### `POST /api/agents/send/*path?root=<name>`

本文なし。サーバで解決した絶対パスから `mr brief '<path>'` を生成する。
任意コマンドは受け付けない。応答は `{"sent":true,"command":"...","session_name":"..."}`。
送れなければ `sent:false` と `reason`（`no_session` / `busy` / `no_terminal` / `send_failed` /
`unsafe_path`: パスに改行などの制御文字がある）。
クライアントは保存・revision 作成後に呼び、失敗時はコマンドをクリップボードへコピーする。
保存失敗時は直接送信せずコピーのみ。自動再送はしない。
エディタは押してから応答が返るまで、ボタンをスピナー表示にして押せなくする。

send 1 回ごとに、サーバのログへ `agent: send` を 1 行出す。項目は `sent`・`reason`・`agent`・
`total_ms` と、終わった工程ごとの所要時間（`choose_ms`: 送り先の選択、`verify_ms`: 送信直前の再照合、
`write_ms`: 端末への書き込み）。送らずに終わった場合、終わっていない工程の項目は出ない。

送り先は `mr open` 元の生存セッションを優先し、無ければファイルを含む最深 cwd の
生存セッション。同じ深さなら session ID 順。作業中の送り先を別セッションへ置き換えない。
`CLAUDE_CONFIG_DIR`（未設定なら `~/.claude`）の `sessions/<pid>.json` のみ読み、
`status=idle` または `shell`、PID・session ID・起動時刻を送信直前にも照合する。不明な状態は送信しない。
`shell` は応答完了後にバックグラウンドのシェル処理が残る場合を含む。
観測例: https://github.com/herdrdev/herdr/issues/3414
認証キーと内部ソケットは読まない。
ブラウザから API を呼べるのは、サーバと同じホスト・同じポートで開いたページだけ。ほかの Origin は 403 になる。

### `GET /api/agents/status/*path?root=<name>`

`send` と同じ選び方で決まる送り先の状態を返す。送信はしない。
応答は `{"state":"busy","session_name":"...","agent_id":"claude"}`。
`state` は `none`（送り先なし）/ `idle`（入力待ち）/ `busy`（応答中）/
`background`（応答は終わり、バックグラウンド処理だけ残っている。送信は可能）。
`none` のときは `session_name` と `agent_id` を省く。
エディタはこれを数秒おきに取得し、ヘッダーとコメント欄に応答状況を表示する。
Origin の制限は登録・送信と同じ。

macOS の iTerm2 AppleScript の `tty` / `write text` を使用する。
本文は `newline NO` で入力し、0.2秒後に Enter に対応する CR（ASCII 13）を別に送る。
本文と同じ入力に含む改行が Claude の入力欄内の改行として扱われることを避ける。
初回は macOS の Automation 許可が必要で、拒否・タイムアウト時もコピーへ戻す。
AppleScript 実行は最大5秒。許可後は次のクリックから再試行できる。
状態確認と端末入力は原子的ではないため、確認直後に作業開始・手入力があった場合の競合は残る。
仕様出典: https://github.com/rengotaku/markdown-reviewer/issues/343
AppleScript: https://iterm2.com/documentation-scripting.html

### AI 連携の構成

`internal/agent` が共通の登録・送り先選択・コマンド生成・結果を担当する。
`agent.Adapter` は `ID`・`Sessions`・`Send` を実装し、セッション ID・cwd・表示名・
送信可能状態を共通型に変換する。ネイティブ状態の解釈・プロセス照合・送信直前の再確認は
各アダプターが担当する。セッション ID は `agent_id` と組にして識別する。
登録先が作業中でも別の AI に振り替えない。cwd が同じ場合は agent ID、session ID 順。

現在の構成は Claude のみ。Claude 固有の JSON と環境変数は `internal/claudeterm`、
iTerm2 の入力は `internal/terminal/iterm` に分離する。
対応先を追加する際はアダプターを実装し、`internal/agentsetup` にアダプターの生成と
CLI の起動元検出を一組登録する。HTTP ハンドラーと画面に AI 固有の条件分岐は追加しない。

### `GET /api/summaries/*path?root=<name>`

`send` のあと、送り先セッションの応答が終わると、その回の最後の応答文（会話ログの本文そのまま）を
sidecar の `summaries.jsonl` に追記する（最大 50 件、古いものから捨てる）。追記は `GET /api/agents/status`
を呼んだとき（エディタが数秒おきに呼ぶ）に行う。pending（どこへいつ送ったか）はメモリだけに持ち、サーバ再起動で消える。
このエンドポイントは保存済みの要約を新しい順に返す: `{"summaries":[{"id":"s-1788000000000","sent_at":"...","done_at":"...","agent_id":"claude","session_name":"...","text":"..."}]}`。
ファイルが無ければ空配列。`claude` 以外のアダプタは要約を返さない。
