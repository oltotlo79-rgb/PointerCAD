# 処理を保存し、道具として登録する

## 処理ファイルを保存する

「{{ui:script.title}}」で名前とコードを入力し、「{{ui:script.save}}」を押します。`.pcadscript`ファイルに名前、図柄、API版、コード、同梱モジュール、照合値、乱数の種、入力時刻を保存します。作成した部品そのものは、通常の「{{ui:toolbar.file.save}}」で`.pcad`へ保存してください。

処理ファイルを書き出しても、部品のCtrl+Sの保存先は変わりません。保存を取り消した場合も、編集中のコードは残ります。

## 処理ファイルを開く

「{{ui:script.open}}」で`.pcadscript`を選びます。コードと設定が編集欄に入り、**開いた時点では実行しません**。内容を確認してから「{{ui:script.run}}」を押してください。形式・版・照合値・大きさに問題があるファイルは開かず、現在のコードを残します。

## ツールバーに登録する

1. 「{{ui:script.name}}」と「{{ui:script.icon}}」を決めます。図柄は「{{ui:script.icon.code}}」「{{ui:script.icon.point}}」「{{ui:script.icon.line}}」「{{ui:script.icon.box}}」「{{ui:script.icon.gear}}」から選びます。
2. 「{{ui:script.register}}」を押します。
3. ツールバーの「{{ui:script.title}}」の一覧に、図柄と名前が表示されます。
4. 一覧の道具を選ぶと、現在の部品でその処理を実行します。再実行するときも、この一覧から道具を選びます。

登録はこの端末のアプリ領域に保存されます。別の端末やWebブラウザーへ移す場合は、処理ファイルを保存して移動してください。端末への登録は最大100件、保存内容の合計8MiBです。保存容量が不足した場合は、以前の道具を上書きせず理由を表示します。

![登録した穴あき板の道具がツールバーの一覧に表示された画面](./images/script-tool-menu-screen.png)

## 編集・削除・復元

右の「{{ui:script.tools}}」から「{{ui:script.edit}}」を押すとコードを開きます。「{{ui:script.register}}」で同じ道具の内容を更新します。別の道具と同じ名前は登録できません。「{{ui:script.example}}」は新しい道具の下書きを作り、以前の登録を上書きしません。

「{{ui:script.delete}}」は端末の一覧から道具を削除します。生成済みの部品は変わりません。「{{ui:script.restore}}」で直前に削除した道具を戻せます。同じ名前が別の道具に使われていると復元を断ります。

道具への割当を保存するときの識別子は名前とは別です。名前を変えても同じ道具を指し、削除した道具への割当は実行できなくなります。

## モジュールを分ける

「{{ui:script.modules}}」を開き、`helpers.js`などの名前を入力して「{{ui:script.moduleAdd}}」を押します。JavaScriptのファイル選択欄で、主処理`user-script.js`と各モジュールを切り替えて編集できます。モジュールは最大32個、主処理と合わせたコードのUTF-8合計は1MiBです。

`helpers.js`:

```javascript
export const width = '30';
```

`user-script.js`:

```javascript
import { width } from './helpers.js';
cad.solid.box({x: width, y:'20', z:'5'});
```

モジュール名は英数字・`_`・`-`と`.js`、必要ならフォルダー区切り`/`を使います。`../`や外部URLは使えません。モジュールを削除すると参照しているコードは実行時に失敗するため、呼出し側の`import`も編集してください。

![同梱したhelpers.jsを編集し、モジュールから箱を作った実画面](./images/script-module-created-screen.png)

## 関連項目

- [実行・中止・エラーの見方](scripts.md)
- [使えるAPIの一覧](script-api.md)
