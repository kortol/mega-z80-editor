# A6 + L1: レジスタ契約と検索・ソート

更新日: 2026-12-08
状態: 全3 slice完了、3/3（100%）。完了は以下の3 sliceを等分して算出する。

1. 契約・qsort/bsearchの実装、full archive/source-runtime統合。
2. CP/M/rawでcomparator、重複、空配列、packed要素、再入・レジスタ破壊を実行検証。
3. 配布consumer、build/typecheck/回帰と文書同期。

## A6 contract

対象はts-internalの通常C関数・callbackとts-static-frameのdirect call。
AF/BC/DE/HL/IX/IYはcaller-clobbered。値を跨いで保持するassembly callerは自分で保存する。
戻り値はHL（float/aggregateは既存のdestination pointer契約）。SPはcalleeが自身のframeを解放し、
RETでreturn addressをpopした状態へ戻す。stack引数領域のcleanupはcaller側。
static-frameの引数は既存A1.1のBSS配置を維持する。
alternate register、I/R、interrupt mode/IFFは一般C関数の受渡しAPIに使わない。
startupのBIOS caller-context保存とnumeric helper固有のIX/IY保存条件は別契約として維持する。
Small-C/SDCC object互換、ISR/nakedはこの作業で対応済みとはしない。

## L1 contract

full profileのstdlib.hに標準形のqsort/bsearchを提供する。liteには提供しない。
size_tはlegacy16ではsigned int alias、c89-16ではunsigned int。count/widthは0..32767、総byte数は32767以下の有効なobjectを使う。
実装は上限と積を検査し、上限超過はqsortが処理せず戻り、bsearchがNULLを返す。
これらのobject/size条件は呼出し側の前提であり、runtimeが範囲外入力を検証するAPIではない。
count=0ではcomparatorとbaseを参照しない。width=0はno-op / NULLとする拡張。
nonemptyでは有効なbase、key、comparatorが必要。comparatorは負/0/正を返し、total orderを定める。
comparatorが対象要素を変更する使い方は対象外。bsearchは同じorderでsort済み配列を前提とし、
重複時は一致するいずれかの要素を返す。未発見はNULL。

qsortはin-place Shell sort（gapを半減、最終gap=1）、不安定、最悪O(n²)、heap不要。
bsearchは半開区間のbinary search、比較O(log n)。要素addressは16-bit整数の範囲内で計算する。
共有可変workspace・再帰・heap allocationを使わず、comparator内で別配列をsort/searchできる。
comparator ABIはts-internal限定。static-frameではcallback対応の追加設計まで診断する。

## 実装と検証

`lib/search.c` を整数Cでbootstrapし、search専用CPU helperと共にfull archiveの末尾2 memberへ追加した。
既存5 memberの順序を維持する。source-runtimeも同じ生成assemblyを使う。
numeric moduleへ依存せず、利用時にheap memberを抽出しない。

searchRuntime.test.tsの15 testsでCP/M/raw、source-runtime、空/単一/重複/整列済み/逆順/固定corpus、
packed record、comparatorからの別配列への再入sort、検索の先頭/末尾/未発見を確認した。
comparatorがAF/BC/DE/HL/IX/IYを破壊してもcallerの局所値が保持され、-32768/+32767の比較結果も扱える。
static-frameからの呼出しは診断する。
この検証で見つけたglobal int配列の負数初期値が0になる不具合も、word定数式の評価で修正した。

全体回帰は26 suite / 1,300 testsを実行。archive memberの期待値1件を更新し、runtime関連suiteを再実行した。
CLI全5 suite / 16 tests、root build/typecheck、通常check:packが成功。
clean-install consumerでもqsort/bsearch callbackを実行し、文書リンク・versions・boundaries・diffを検査した。
Small-C/SDCC、ISR/naked、unsigned size_t拡張、static-frame callbackはこの100%の分母に含めない。
