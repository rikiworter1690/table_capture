# ビリヤード配置撮影 PWA

ビリヤード台の配置を、台形枠・中心線・水準器のガイド付きで撮影し、端末内（IndexedDB）に保存。
帰宅後にローカルの Python サーバーへ `multipart/form-data` で POST するための PWA です。
フレームワーク・ビルド不要の静的ファイルのみで、そのまま GitHub Pages に置けます。

## ファイル構成と役割

| ファイル | 役割 |
|---|---|
| `index.html` | 画面（カメラ / 一覧 / 設定の3タブ） |
| `style.css` | ダークテーマ・モバイルファーストのスタイル |
| `app.js` | カメラ起動、ガイド描画、傾きセンサー、撮影、IndexedDB 保存、キュー管理、POST |
| `sw.js` | Service Worker。アプリシェルをキャッシュしオフライン起動を可能にする |
| `manifest.json` | PWA マニフェスト（ホーム画面追加用） |
| `icons/` | アイコン画像（192 / 512 / apple-touch） |
| `server_sample.py` | 動作確認用の FastAPI 受信サーバー |

パスはすべて相対パス（`./sw.js`、`manifest.json` など）なので、`https://<user>.github.io/<repo>/` のサブパス配下でも動作します。

## デプロイ手順（GitHub Pages）

1. GitHub で新規リポジトリを作成（例: `billiard-capture`）。
2. このフォルダの中身（`server_sample.py` と `README.md` は任意）をリポジトリのルートに push。
3. リポジトリの **Settings → Pages → Build and deployment** で `Deploy from a branch` / `main` / `/ (root)` を選択して保存。
4. 数分後に `https://<user>.github.io/billiard-capture/` が公開されます。
5. スマホでアクセス → ブラウザメニューの「ホーム画面に追加」（iOS は Safari の共有 → ホーム画面に追加）。
6. **一度オンラインで開いて**キャッシュさせてください。以降はオフラインでも起動し、ガイド付きカメラで撮影できます。

> アプリを更新したら `sw.js` の `CACHE` 名（`billiard-capture-v1` → `v2`）を上げてください。設定タブの「更新を確認」でも再取得できます。

## 使い方

### 撮影（カメラタブ）
- 背面カメラが起動します。台の短辺側から、**台全体が枠内に入る**よう構えます。
- **枠 / 中心線 / 水平 / グリッド** はボタンで ON/OFF。⚙「ガイド設定」でプリセット、台形の幅・位置、色、線の太さを調整できます（設定は端末に保存）。
  - 中心線：長辺方向の中心線に加え、短辺方向の中央線（実線）と 1/4・3/4 の線（点線＝ヘッド/フットスポット付近の目安）。透視を考慮した位置に描画されます。
  - 水平ガイド：白い細線が基準、色の付いた線が実際の水平線。傾きが **1°未満で緑／3°未満で黄／それ以上で赤**。傾き角と俯角を左上に表示。iOS は「傾きセンサーを許可」ボタンを押してください。センサー非対応/未許可でもガイド線は表示されます。
- メモ・タグを入力してシャッター。`ImageCapture.takePhoto()`（最大解像度）→ 失敗時は video フレームの canvas 描画にフォールバック。ライブカメラが使えない場合は左下「標準カメラ」（`<input capture>`）で撮影できます。
- 保存先は IndexedDB のため、**オフラインでも撮影・保存可能**です。

### 送信（一覧 / 設定タブ）
- 設定タブで保存先（Googleドライブ / ローカルサーバー）を選びます。Googleドライブの設定は下記参照。
- ローカルサーバーの場合は送信先 URL（例 `http://192.168.0.10:8000/api/upload`）を入力して保存。「接続テスト」は同じ階層の `/health` に GET します。
- 一覧タブ：サムネイル、日時、メモ、状態（未送信 / 送信済 / エラー）を確認。個別の送信・再送・削除、選択送信、未送信一括送信、送信済み一括削除ができます。サムネイルタップで拡大表示。

## Googleドライブ連携の設定（推奨・PC不要）

設定タブで保存先を「Googleドライブ」にすると、アプリが Drive 上に専用フォルダ **「ビリヤード配置」** を自動作成し、画像（`.jpg`）とメタデータ（同名の `.json`）を保存します。撮影はオフラインでもでき、電波のある所で一覧タブから送信できます。送信先PCやサーバーは不要です。

- スコープは `drive.file` のみ。**アプリが作成したファイル/フォルダしか見えない・触れない**ため安全です。
- 再送しても同名ファイルを更新するだけで重複しません（ファイル名は `撮影時刻_uuid先頭8桁`）。
- PCでは Google ドライブ for デスクトップで「ビリヤード配置」を同期すれば、Python からローカルフォルダとして読めます。

### 初回のみ：OAuth クライアントIDの作成

1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを新規作成。
2. 「APIとサービス」→「ライブラリ」→ **Google Drive API** を有効化。
3. 「APIとサービス」→「OAuth 同意画面」：ユーザーの種類は「外部」、アプリ名・メールを入力。公開ステータスは **テスト** のまま、**テストユーザーに自分のGoogleアカウントを追加**。
4. 「認証情報」→「認証情報を作成」→ **OAuth クライアントID** → 種類「ウェブ アプリケーション」。
   - **承認済みの JavaScript 生成元** に `https://<user>.github.io` を追加（パスは含めない）。動作確認用に `http://localhost:8080` も追加可。
5. 発行された **クライアントID**（`…apps.googleusercontent.com`）をアプリの設定タブに貼り付け →「Googleにログインして接続テスト」。
   - 「このアプリは Google で確認されていません」と出たら「詳細」→「（アプリ名）に移動」で進みます（自分専用のテストモードのため）。

### 注意

- ログイン（アクセストークン）は約1時間で切れます。送信ボタンを押したときに必要ならログイン画面が出ます。
- テスト公開のままで個人利用できます。Googleの仕様上、テスト中アプリの承認は一定期間（7日程度）で失効することがあり、その場合は再ログインで復旧します。
- `drive.file` のため、別のクライアントIDで作った古いフォルダや、手で作ったフォルダは使えません。フォルダを削除/ゴミ箱に入れた場合は次回送信時に作り直されます。
- ログイン画面のスクリプト（accounts.google.com）はオンライン時のみ読み込まれます。オフライン中は撮影と保存だけを行ってください。

## POST 仕様（ローカルサーバーを使う場合）

`POST <URL>`、`Content-Type: multipart/form-data`

| フィールド | 内容 |
|---|---|
| `image` | 画像ファイル（通常 JPEG） |
| `metadata` | JSON 文字列 |

`metadata` の例:

```json
{
  "id": 3,
  "uuid": "0b0d…",
  "capturedAt": "2026-12-05T10:23:45.123Z",
  "orientation": { "roll": 0.4, "pitch": 52.1, "alpha": 120.0, "beta": 58.2, "gamma": -0.3, "t": 1780000000000 },
  "guide": {
    "preset": "standard",
    "corners": {
      "farLeft":   { "x": 0.30, "y": 0.20 }, "farRight":  { "x": 0.70, "y": 0.20 },
      "nearRight": { "x": 0.95, "y": 0.80 }, "nearLeft":  { "x": 0.05, "y": 0.80 }
    }
  },
  "note": "9ball 配置A",
  "tags": ["9ball"],
  "frame": { "width": 3000, "height": 4000 },
  "method": "takePhoto",
  "mime": "image/jpeg", "size": 2345678,
  "userAgent": "…", "appVersion": "1.0.0", "sentAt": "…"
}
```

- `uuid` は再送しても同じ値なので、サーバー側の重複排除に使えます（`server_sample.py` はファイル名に使用）。
- `guide.corners` は台の四隅の目安（画像に対する割合）。画角が一致していれば透視変換の初期値に使えます。
- 受け取り側（FastAPI）: `image: UploadFile = File(...)`, `metadata: str = Form("{}")`。Flask なら `request.files["image"]`, `request.form["metadata"]`。

## ⚠ GitHub Pages（https）→ ローカルサーバー（http）の制限

| 問題 | 内容 | 対処 |
|---|---|---|
| **Mixed Content** | https ページから `http://192.168.x.x` へのリクエストはブロックされる（Safari/Firefox は localhost も不可の場合あり） | サーバーを **HTTPS 化**（mkcert 推奨）して `https://192.168.x.x:8000/...` を指定。mkcert のルート CA をスマホに入れて信頼設定する。または Tailscale 等の HTTPS ホスト名を使う |
| **CORS** | 別オリジンへの POST にはサーバーの許可が必要 | `server_sample.py` は `CORSMiddleware` で許可済み。本番は `allow_origins` を `https://<user>.github.io` に絞る |
| **Private Network Access** | Chrome は公開サイトから LAN/localhost へのアクセス時に許可ダイアログやプリフライトを要求する場合あり | `server_sample.py` は `Access-Control-Allow-Private-Network: true` を返す。ダイアログが出たら許可 |
| **localhost** | Chrome 系では `http://localhost` / `127.0.0.1` は https ページからも許可（PC上でこのアプリを開く場合など） | PC のブラウザで Pages を開く、またはデータを PC に移す運用も可 |

最も確実なのは **「HTTPS 化したローカルサーバー ＋ スマホにルート CA を信頼させる」** 構成です。

## 動作確認用サーバー

```bash
pip install fastapi uvicorn python-multipart
python server_sample.py --host 0.0.0.0 --port 8000
```

受信した画像とメタデータ（`.json`）は `uploads/` に保存されます。
HTTPS 起動方法は `server_sample.py` の冒頭コメントを参照してください。

## 開発メモ

- ローカル確認: `python -m http.server 8080`（`localhost` は secure context 扱いなのでカメラも動作）。
- カメラ・Service Worker・センサーは HTTPS（または localhost）が必須です。
- 傾き角は縦持ち前提で、`deviceorientation` の beta/gamma から重力ベクトルを算出しています（ほぼ水平置きでは角度が不定になるため非表示）。
- 端末のストレージ逼迫時にデータが消えないよう `navigator.storage.persist()` を要求していますが、未送信の画像は早めに送信してください。
