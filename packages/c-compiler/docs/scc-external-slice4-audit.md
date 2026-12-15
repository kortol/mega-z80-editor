# A4 Slice 4: platform・配布・完了監査

更新日: 2026-12-15

対象は固定profile `z80scc-096-sp-v1`。A4-13～16を完了し、Slice 4はS=4 / P=0 / N=0、
A4全体はS=16 / P=0 / N=0、4/4 delivery Slice（100%）とする。
[設計と契約](scc-external-interop-design.md)、[Slice 3](scc-external-slice3-audit.md)の範囲を維持する。
Small-C一般の互換性はP。外部float/variadic/aggregate ABI、SDCC、外部native object形式、
非同期・escape callback、static-frameのinbound/callbackは対象外である。

## Platform matrix

| 環境 | 組合せ | 実行数 |
| --- | --- | ---: |
| CP/M / raw | 2整数モデル × 2 ABI × 2 platform × lite/full × numeric全8選択 | 128 |
| 実物openMSX / C-BIOS MSX1 | 2整数モデル × 2 ABI × lite/full × 下記layout/exit選択 | 80 |

MSXはRAM・ROM32でnumeric none/allとhalt/return、ROM16でnumeric noneとhalt/returnを実行した。
numeric allのinternalサンプルはTEXTだけで16 KiBを超えるためROM32を使う。
ROM容量に収まらない組合せを対応済みとして数えない。expanded slot、bank switchingは本profile外。

internalは実物外部compiler生成の2 providerをnative archiveに収め、3 TUのtyped import/export、
同期・nested callback、DATA/BSS、配列・pointer relocationを照合する。
static-frameはcallbackを含まない別の実物C fixtureを使い、callback-free outboundとdata共有を検査する。
両経路で外部signed char、TS byte、引数順、値443/65535/255などの独立した期待値を確認する。
手書きASM calleeはAF/BC/DE/IX/IYを破壊し、HLの戻り値とcaller側の値を確認する。

設定付きstartupでSPを設定し、事前にA5で埋めたBSSをclearし、DATAとpointerを初期化する。
fullは予約heapの初期化も有効にする。rawは明示したI/O/exit hookを使う。
MSX returnは実際のcallerへの復帰とSP/IX/IYを確認し、cartridgeではpage 2のslot復元も照合する。
haltケースは復帰していないことをmarkerで確認する。
fixed/BCD/floatはTS側のoptional runtimeとして呼び出し、選択したproviderだけがmapに現れることを検査する。
外部Cとのfloat値の直接搬送を意味しない。

設定付きmemory linkで、旧compilerが無条件に出す未使用の`etext`/`edata`宣言が未解決参照になる問題を修正した。
profile取込みではこれらと`brkend`の宣言を除外する。実際の命令・dataからの参照や予約symbol定義は引き続き拒否する。

## 配布consumer

通常の4 package tarballをclean installし、installed APIで16 CP/M/rawケースを実行する。
縮小配布はnumeric moduleの全8選択をpack/installし、選択moduleとnoneを両整数モデル・両ABI・CP/M/rawで実行する。
none配布は8ケース、残る7配布は各16ケース、合計120ケースである。
非選択moduleを実際に取り除いたsource fixtureからのruntime再生成と、非選択asset/header/archiveの不在も検査する。

VSIXから抽出したcompiler/core/assemblerだけを読み込み、両整数モデル・両ABI・numeric none/allの8 CP/Mケースを実行する。
テスト用C/ASM fixtureは外部から渡すdataであり、workspaceのcompiler/runtimeへfallbackしない。
既存のLSP/DAP protocolと実際のextension hostの検証も維持する。

## 実測値

bridgeを1つだけ持つRELを作り、TEXT末尾とbridge entryの差を計測した。
callback thunkも含める。caller本体、外部callee、CPU helper、CRTのサイズはこの増分に含めない。

| signature例 | bridge TEXT bytes | 追加DATA | 追加BSS | 追加stack |
| --- | ---: | ---: | ---: | ---: |
| int / object pointer 1引数 | 14 | 0 | 0 | 4 |
| plain/unsigned byte 1引数 | 18 | 0 | 0 | 4 |
| C1 signed byte 1引数 | 22 | 0 | 0 | 4 |
| int 3引数 | 34 | 0 | 0 | 8 |
| int export 1引数（internal） | 14 | 0 | 0 | 4 |
| callback＋int import、1引数thunk（internal） | 58 | 0 | 2 | 8、thunk単体4 |

両整数モデル・両ABIの[bridge別計測](scc-external-bridge-measurements.json)を保存する。
data alias自体はコード・storageを増やさず、実体のglobal storageは所有moduleに残る。
callbackはbindingあたりpointer 2 bytesを使い、再入時は以前のbindingをstackへ退避する。
追加stackは各bridgeをZ80 coreで実行し、callee入口で直ちにreturnさせて測ったentry SPからの減少量。
転送引数とcalleeのreturn addressを含み、callerが既に置いた引数・return address、callee本体の使用量は含めない。
callback thunkは別に測り、nested callでは存続中の各frameとforeign側のstack量も加算する必要がある。

[CP/M/raw全128例](scc-external-host-measurements.json)ではTEXT 987～17,719、DATA 12～125、
BSS 38～75 bytes、main開始から終了までの実行時stack使用は22～102 bytesだった。
これはサンプルのcaller・callee・runtimeを含む実行値であり、任意programの上限ではない。
[MSX全80例](scc-external-msx-measurements.json)はTEXT 961～17,751、DATA 12～125、BSS 38～75 bytes。
RAM imageは分離配置のgapを含み、ROM imageは16/32 KiBへpadされるため、image長とTEXT量を区別する。

## 再現コマンドと最終gate

runtimeの再build/packと、同じartifactを読み込む実行testは同時に実行しない。

```text
pnpm --filter @mz80/c-compiler run test:foreign-platforms -- --measure --write
pnpm --filter @mz80/c-compiler run test:msx-foreign -- --write
pnpm --filter @mz80/c-compiler run measure:foreign -- --write
pnpm --filter @mz80/c-compiler run test:numeric-builds
pnpm run check
pnpm --filter @mz80/c-compiler run test:foreign-program
pnpm --filter @mz80/c-compiler run test:foreign-program-rebuild
pnpm --filter @mz80/c-compiler run test:foreign-scalars
pnpm --filter @mz80/c-compiler run test:foreign-scalars-rebuild
```

実物toolの所在・source hash・32-bit rebuild条件は[Slice 1](scc-external-slice1-audit.md)と共通。
scalar fixtureは元binary/source rebuildの各4 CP/M実行、program fixtureは各12 CP/M実行で照合する。
固定fixtureの通常unit testに加え、実物compiler由来の生成物が同一であることを必須reference checkで確認する。

最終gateの結果:

| 検査 | 結果 |
| --- | --- |
| A4-13: platform | CP/M/raw 128、実物openMSX 80ケース成功 |
| A4-14: 配布 | numeric全8配布の追加120ケース、通常配布16ケース、抽出VSIX 8ケース成功 |
| A4-15: 計測 | 22個のsignature/model/ABI構成のTEXT/DATA/BSS・bridge単体stack、platform全例のサイズとhostの実行時stackを保存 |
| A4-16: workspace最終gate | `pnpm run check`を先頭から最後まで実行し成功。build/typecheck/version/boundary/docs/test/pack/VSIXを含む |
| core | 16 suites / 85 tests成功 |
| assembler | 47 suites / 574 tests成功。既存の13 skippedを維持 |
| compiler | 37 suites / 2,080 tests成功。新規platform matrix 129 testsを含む |
| CLI | 7 suites / 31 tests成功 |
| 合計 | 107 suites / 2,770 tests成功、13 skipped |
| 実物reference / source rebuild | program各12 CP/M、scalar各4 CP/M、合計32実行。生成ASMとlock/fixtureの内容hashを照合 |
| 文書・差分 | 文書リンク・`git diff --check`成功 |

VSIXのExtension Hostには、既存cacheの`.tmp/vscode-test/vscode-win32-x64-archive-1.150.0/Code.exe`を
`MZ80_VSCODE_EXECUTABLE`で指定した。同梱LSPのdiagnostics/semantic tokens、DAPのlaunch/stopを確認した。
最終版のbridge計測toolを実行し、構文検査・文書リンク・差分検査も行った。
通常packが作るruntime artifactを復元した状態で、最後に実物referenceを再確認した。
