# Spectrum Overlay Maker Web

**1.0.0 · MIT License · cityedge**

音楽に合わせて動く矩形のスペクトラムをデザインし、動画編集用の無音MP4に書き出すブラウザアプリです。曲の好きな場所をループ試聴しながら、バー、LED、ピーク、色や動きをその場で調整できます。

![Spectrum Overlay Maker Web 1.0.0 の日本語画面。楽曲のプレビュー、書き出し欄、外観の設定](images/studio.png)

## はじめて使う

1. 公開ページを開きます。ZIP版は展開して `index.html` を開いてください。WindowsのChrome・Edgeで動作を確認しています。
2. WAV・MP3・M4Aなどの音源をプレビュー枠にドロップします。音源を選ぶ前にも、無音のデモで設定を試せます。
3. 6種の標準プリセットから外観を選び、気になる区間を試聴しながら調整します。画面表示は日本語・Englishに切り替えられます。
4. 編集先に合わせて「レイアウト」で24・30・60 fpsを選び、「MP4を書き出す」を押します。背景に合成する場合は「マットも書き出す」を有効にしてください。

詳しい操作、各設定の効き方、フロント・マット・白PNGの重ね方は **[ユーザーマニュアル（日本語）](manual.html)** にまとめています。アプリ画面の下部からも開けます。

## 入出力と保存

| 項目 | 内容 |
| --- | --- |
| 入力 | WAV、MP3（VBRを含む）、M4A/AAC。MP4はブラウザでデコードできる音声トラックが必要です。 |
| プレビュー | 音源の任意の位置から再生、区間ループ、再生中の設定変更。選んだ音源と生成映像はブラウザ内で処理します。 |
| 映像 | 黒背景のフロントMP4（H.264、音声なし）。矩形単体または任意寸法のキャンバスに配置。品質はCQP 18・20・23・26です。 |
| 合成用素材 | 同じ形とタイミングのマットMP4、全面白PNGを追加できます。元音源は編集ソフトの音声トラックに配置します。 |
| 設定 | 外観・動き・解析の設定はマイプリセットへ保存。レイアウト、書き出し、周波数範囲はブラウザが前回値を記憶します。 |

72分のWAV・VBR MP3・M4A/AACで、終盤へのシークと全編書き出しを検証しています。長尺やフルHDでは処理時間・必要な空き容量が増えます。対応解像度とH.264エンコードの可否はブラウザと端末によって異なります。

## GitHub Pagesへの配置

配布ZIPは静的なサイト一式です。既存のユーザーページに追加する場合は、ZIPの中身をそのサイトの公開元に作った専用フォルダー（例 `spectrum-overlay-maker/`）へ配置します。そのフォルダー直下に `index.html` が来る構成です。アプリとマニュアルは相対パスで動作します。

新規サイトでブランチ公開を使う場合は、公開先リポジトリの **Settings → Pages → Deploy from a branch** で公開ブランチと `/(root)` または `/docs` を選びます。既存サイトでは現在の公開元を使用します。詳細は [GitHub Pagesの公開元の設定](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) を参照してください。

開発用チェックアウトから配布ZIPを再生成するには、Windows PowerShellでプロジェクトのルートから次を実行します。

```powershell
.\web\tools\package-pages.ps1
```

生成先は `web/dist/spectrum-overlay-maker-web-1.0.0.zip` です。開発環境と過去の検証記録は開発用チェックアウトの `web/IMPLEMENTATION.md` にあります。

## ライセンス

アプリ本体とドキュメントは **MIT License · Copyright (c) 2026 cityedge** です。[ライセンス全文](LICENSE.txt)

メディアの入出力には **Browser Media I/O 0.7.1** を使用しています。配布時は同梱の通知・ライセンス・対応ソース案内も一緒に保持してください。[ライブラリのライセンス](vendor/browser-media-io/LICENSE.md) · [第三者通知](vendor/browser-media-io/THIRD_PARTY_NOTICES.md) · [対応ソースの入手方法](vendor/browser-media-io/SOURCES.md)
