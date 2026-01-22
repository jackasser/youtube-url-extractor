# YouTube URL Extractor for NotebookML

YouTube URL Extractor は、現在開いているYouTubeのタブから動画URLを一括で抽出し、NotebookMLへの入力を補助するためのChrome拡張機能です。

## 主な機能

*   **一括スキャン**: 現在のYouTubeタブ（検索結果、チャンネルの動画一覧、プレイリストなど）から動画URLを一括で抽出します。
*   **ショート動画対応**: 通常の動画だけでなく、YouTubeショートのURLも抽出・変換して保存できます。
*   **個別追加**: 現在再生中の動画を個別にリストに追加することも可能です。
*   **選択コピー**: 抽出したリストから必要な動画だけを選択し、クリップボードにコピーできます。NotebookMLに貼り付けるのに最適です。
*   **永続保存**: リストの内容はブラウザに保存されるため、タブを閉じてもデータは保持されます。
*   **多言語対応**: 日本語と英語に対応しています（ブラウザの言語設定に合わせて自動切り替え）。

## インストール方法

1.  このリポジトリ（または配布zipファイル）をダウンロードし、解凍します。
2.  Chromeブラウザで `chrome://extensions/` を開きます。
3.  右上の「デベロッパーモード」をオンにします。
4.  「パッケージ化されていない拡張機能を読み込む」をクリックし、解凍したフォルダを選択します。

## 使い方

1.  YouTubeのページ（検索結果やチャンネルページなど）を開きます。
2.  拡張機能のアイコンをクリックしてサイドパネルを開きます（またはサイドパネルからこの拡張機能を選択します）。
3.  **「タブから一括取得」** (Scan Active Tab) ボタンをクリックします。
4.  検出された動画がリストに追加されます。
5.  必要な動画にチェックを入れ、**「選択等をコピー」** (Copy Selected) ボタンをクリックします。
6.  コピーされたURLをNotebookMLなどのツールに貼り付けます。

## トラブルシューティング

*   **ボタンが反応しない場合**: YouTubeのページをリロード（再読み込み）してから、もう一度試してみてください。
*   **「接続が切れました」というエラー**: 拡張機能が更新された場合に発生することがあります。ページをリロードすると解消します（自動復旧機能も搭載されています）。

---
## For English Users

**YouTube URL Extractor for NotebookML** helps you extract video URLs from your active YouTube tab efficiently.

### Key Features
*   **Batch Scan**: Extract URLs from search results, channel videos, or playlists.
*   **Shorts Support**: Fully supports YouTube Shorts URLs.
*   **Add Current Video**: Add the video currently playing to your list.
*   **Copy Selected**: Copy checked URLs to clipboard for easy pasting into NotebookML.
*   **Persistent Storage**: Your list is saved automatically.
*   **i18n**: Supports English and Japanese.