# 部品どうしを合わせる

上の **合わせる** から、一致・同心・距離・角度・平行・接線のいずれかを選びます。別々の部品から面、辺、頂点、または基準を1つずつ選んでください。

![「合わせる」→「一致」の「合致を作る」。対象1に箱:1の「選択部品の原点」が入り、2つ目の対象を選ぶよう案内が出ている](images/mate-dialog-detail.png)

画面下には次に選ぶ対象と、まだ決まっていない動きの数が出ます。値が必要な合わせ方では式を入力し、Enterで確定します。Escを押すと作らずに戻ります。

左の **合致** で行を選ぶと、右側で種類、2つの対象、値の式、現在の状態を確認できます。両立しない合致や、対象を見つけられない合致には理由が表示されます。

## うまくいかないとき

- **この面は合致に使えません。平らな面か円筒の面を選んでください。** … 自由曲面など、平らでも円筒でもない面を選ぶと出ます。別の面を選び直してください。
- **この形からは軸が決まりません。** … 軸が定まらない辺や形を選ぶと出ます。直線・基準軸・円筒の軸など、向きが決まる要素を選んでください。
- **同じ部品どうしには合致を付けられません。別の部品を選んでください。** … 1つ目と同じ部品から2つ目の対象を選ぶと出ます。

対象を先に選んでから合わせ方を選んでも、合わせ方を先に選んでから対象を選んでも、同じ合致を作れます。確定した合致は対象・値の式・向きが組み立てに保存されますが、解いた結果の配置は保存せず、開き直すたびに解き直します。

## 組立に 3D の寸法を残す

1. 上の **3D の寸法** を押して、残す寸法を選びます。
2. 3D 画面で対象をクリックします。距離は異なる頂点 2 つか、平行な平面 2 枚です。同じ部品からも別々の部品からも選べます。原点や基準面を使うときは、左の部品一覧で部品を選び、窓の原点または基準面のボタンを押します。角度は平らな面 2 枚か直線の辺 2 本、半径は円または円弧の辺 1 本を選びます。
3. **寸法として残す** を押すと、左の **3D の寸法** に名前と値が、3D 画面に寸法線または角度弧と値の札が出ます。角度は 0〜90 度、半径は R と mm で表示します。確定前は Esc または **取消** で戻れます。

左の寸法の行を選ぶと、名前や値の札の位置を変更できます。入力は Enter か欄を離れたときに確定し、入力中の Esc で取り消せます。作成、名前や札の位置の変更、削除は、それぞれ 1 回で元に戻したりやり直したりできます。

保存した組立を開き直したときや、形や配置が変わったときは、現在の形から値を計算し直します。対象が見つからなくなったり、距離を取った 2 面が平行でなくなったりした場合は、左の一覧に寸法と理由が残り、値と寸法線は表示されません。角度や半径を追加した組立を開くには、この機能に対応した版が必要です。

### 3D dimensions in an assembly

Open **3D dimensions** (3D の寸法) in the assembly toolbar and choose a dimension type. For distance, select two distinct vertices or two parallel planar faces, on the same component or on different components. If you want to use a component origin or reference plane, select the component in the tree and choose that reference in the panel. For an angle, select two planar faces or two straight edges. For radius, select one circular edge or arc. Choose **Keep as dimension** (寸法として残す). The 3D view and model tree show the result. Angles are shown in degrees from 0 to 90, and radii are marked with R.

Select the dimension in the tree to change its name or move its label. The value updates when you reopen the assembly or change its geometry or placement. If a reference can no longer be found or the two faces of a distance dimension are no longer parallel, the tree keeps the dimension and shows the reason. Assemblies saved with angle or radius dimensions require a version that supports them.

## 対象の面や辺が見つからない・曖昧になったとき

形を編集した後に、合致で選んでいた面や辺が見つからなくなったり、似た面や辺が複数あって1つに決められなくなったりすることがあります。そのときは近い面や辺へ勝手に付け替えず、その合致を解いた結果には使いません。

- 左の **合致** のその行に「未確定」または「未解決」が出ます。行を選ぶと、右側の現在の状態が「未解決」になります。
- 行の注意の印にマウスを重ねると、「合致の対象が見つかりません。形が大きく変わったため、選び直してください。」と理由が出ます。
- 保存してある元の対象は書き換わりません。「元に戻す」「やり直す」を使っても、保存して開き直しても、未解決の状態と元の対象は変わりません。形の編集を戻して面や辺が1つに決まるようになれば、再び合致が成り立ちます。
- 付け直すときは、右側の「参照の修復」でその合致の対象の行を開き、元の参照・候補・影響先を確認します。正しい候補を選び「この参照で確定」を押し、計算後の「修復後の影響先」と合致の状態を確認してください。片側を直しても、もう片側の問題は残ることがあります。手順と制約は[図面に寸法を記入する](dimension.md)の「直せない・記入できないとき」を見てください。

ほかに両立しない合致があるときは、その理由が別に出ます。見つからない場合と曖昧な場合の考え方は[面・辺・頂点を選ぶ](select-subshape.md)にもあります。

## 穴や溝を使った締結

対応する合わせ穴を選び、ボルトで締結する窓で呼び、座金、長さと相手を確認します。同軸で向かい合う穴が一つに決まらないときは、理由を見て選び直します。同じ穴に並ぶほかの穴も選択へ足せます。フレームの溝へ締結する場合は、溝に合うブラケットの通し穴を選び、適合する溝用ナットとボルトの予告を確認してから挿入します。複数の対応する穴はまとめて指定でき、挿入は1回で元に戻せます。
