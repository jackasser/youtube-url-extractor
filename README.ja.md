# NotebookLM YouTube Companion (YouTube URL Extractor)

[English](./README.md)

## 概要
YouTubeのページ（検索結果やチャンネル動画一覧など）から動画URLを抽出し、クリップボードにコピーするためのChrome拡張機能です。NotebookLMなどのツールへの入力補助として使用します。

## 処理フロー (Process Flow)

### 1. 起動 (Startup)
- ユーザーがブラウザのツールバーにある拡張機能アイコンをクリックします。
- ブラウザの右側に**サイドパネル**が表示されます。
- サイドパネルはタブを切り替えても維持されるため、作業を中断せずに利用できます。

### 2. URL収集 (Collection)
- YouTubeの動画一覧ページ（「動画」タブや「ショート」タブなど）を開きます。
- 拡張機能のポップアップを開き、必要に応じて **「上限」** を設定します（デフォルトは50件、0は無制限）。
- **「すべて取得」** ボタンをクリックすると、ページが自動でスクロールされ、指定した件数に達するかページの最後まで動画をスキャンします。
- 検出された動画がリストに追加されます。**「Refresh」** ボタンを押すと、現在画面に見えている動画のみを素早く再スキャンします。

### 3. NotebookLMへ活用 (Usage)
- **「Open NotebookLM」** ボタンをクリックすると、新しいタブでNotebookLMが開きます。
- **「Copy Selected」** ボタンで、チェックを入れたURLをまとめてクリップボードにコピーできます。
- コピーしたURLをNotebookLMのソースとして貼り付けてください。
- ユーザーが「Copy All to Clipboard」ボタンをクリックすると、リスト内のURLが改行区切りのテキストとしてクリップボードに書き込まれます。

```mermaid
sequenceDiagram
    participant User
    participant Popup (popup.js)
    participant ContentScript (content.js)
    participant Clipboard

    User->>Popup: アイコンクリック
    Popup->>ContentScript: メッセージ送信 (getURLs)
    Note right of ContentScript: DOM解析<br/>aタグ検索<br/>URL整形
    ContentScript-->>Popup: URLリスト返却
    Popup->>User: リスト表示
    User->>Popup: "Copy All" クリック
    Popup->>Clipboard: URL書き込み (改行区切り)
    Popup->>User: "Copied!" 表示
```
