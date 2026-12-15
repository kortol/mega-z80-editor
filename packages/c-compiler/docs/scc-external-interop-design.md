# A4: 外部Small-C / assembler相互運用の設計

更新日: 2026-12-15

状態: Slice 1～4（A4-01～16）完了。実装deliveryは4/4 Slice（100%）、SPNはS=16 / P=0 / N=0。
参照lock、private helper、再配置可能ASM import、schema/native object gateの証拠は
[Slice 1監査](scc-external-slice1-audit.md)に記録する。調査だけのspikeは進捗へ加算しない。
型付き双方向bridge・data共有・同期callbackの契約と証拠は[Slice 2監査](scc-external-slice2-audit.md)に記録する。
CLI/project・native archive・複数TUとmetadata/ABI検査は[Slice 3監査](scc-external-slice3-audit.md)に記録する。

platform・numeric選択・配布/VSIX・計測と最終gateは[Slice 4監査](scc-external-slice4-audit.md)に記録する。

## 決定とGoal

Goal G-A4は、参照実装を一つ固定し、TSと外部Small-C/assemblyの固定引数関数を
型・symbol・helper・register・stackの契約付きで双方向に呼び出せるようにすることである。
既定のTS ABIやC1整数モデルの意味は維持する。

最初の参照profileを`z80scc-096-sp-v1`として固定した。これは隣接examplesにあるZ80SCC / zcc 0.96系で、
z88dkの現行sccz80や一般のSmall-C全実装を意味しない。SP相対の既定出力を使い、
IX frameを選ぶ`-x`とpeephole optimizerは初期対象外とする。
公開入口はprofile付きexternal adapter、schema/reader、TS adapter/API/CLI/projectの`foreignInterfaces`登録である。
native archiveには内容hash付きのcompiler metadataを保存する。

### G-A4の完了条件

1. 参照tool/source/flag/生成物のidentityがlockされ、実物toolでfixtureを再生成・実行できる。
2. TS→外部、外部→TS、assembly→TS、TS→assemblyの固定signature呼出しが成立する。
3. int16、byte、object pointer、外部data、対応する関数pointerの値・stack・register契約を検査する。
4. C1の型付きentryとforeign名を明示bridgeで接続し、既存ABI混在検査を維持する。
5. 外部helperを独立したnamespaceと意味で提供し、TSのchar等の挙動を変更しない。
6. CLI/project、native REL/archive、CP/M/raw/MSX、install後のconsumerと文書を同期する。

この6条件を4 delivery Sliceの出口へ割り当てる。進捗は完了Slice数/4とし、
現状のインフラや一度だけ動いたprobeを加点して実装率を上げない。

## 設計時点の調査（Slice 1実装前）

| 項目 | 確認した実装・証拠 | A4で残ること |
| --- | --- | --- |
| TS ABI | [binary ABI](scc-ts-binary-abi.md)。固定引数は左から2-byte slotをpush、caller cleanup、HL return | 外部実装ごとの証明とbyte意味の差 |
| 外部compiler adapter | `src/scc/compilerAdapter.ts`のExternalSccCompilerAdapter。dcpp→sccz80→ASM変換→mz80 assemble | profile/型/foreign helperの情報がない |
| host / WSL | `externalToolchain.ts`。既存WSL Ubuntuとexamples内binで実物compile成功 | 検証toolのversion/hash/flagsと取得・build手順の固定 |
| ASM変換 | `translateAsm.ts`。globl、area、局所label、SCC形式の取込み | 実物の間接callが出す`ld hl,#$+5`を処理できない |
| object | adapterは外部ASMをmz80で再assembleし、native MZ8R v2 RELを生成 | ASxxxx等のnative objectをそのまま読むconverterではない |
| library / project | native archive、compile programのlibraries、projectのC/ASM取込みあり | foreign interfaceの検証・bridge生成・CLI/project共通設定 |
| ABI混在検査 | `abiLinkCheck.ts`は既存version付きsymbolを検査 | foreign profile/signature/helper契約の登録はない |
| C1 namespace | 型によりi16/f32 entryをversion化する | foreign compilerの8文字名と直接同一視できない |
| static-frame | 登録済みnative bridge以外の外部user callを拒否する | 明示した固定引数・callbackなしのoutbound bridgeのみ追加する |
| 既存外部adapter test | `compileProgram.test.ts`等でfakeRunnerを使用 | pipeline testの成功を実物compilerのABI証拠とは数えない |

`libraries`はlink inputであり、ABI変換機構ではない。拡張子`.rel`が一致してもobject形式の互換性は意味しない。
ASxxxx等の既存native object形式の読込みをA4へ追加しない。未知形式には利用可能なimport経路を示す診断を用意する。

## 実物toolによる調査結果

参照候補のローカル配置は`C:\Workspace\work\mega-z80-examples\Z80SCC`。
PATH上では見つからなかったが、このbinをWSL経由で実行できた。
READMEはzcc 0.96、生成bannerはCoder 2.4（86/11/14）、Front End 2.7（84/11/28）。
調査時はsource packageとbannerの観測だった。現在はSlice 1監査に記載した32-bit source buildと同一ASM再生成も成功している。

| file | 調査時SHA-256 |
| --- | --- |
| bin/sccz80 | FC8E105F95F8CB1E0E33E94CDC4D208B6C43393855DF816FD9C8E6C78E2C3902 |
| bin/dcpp | AF76CA057E4B9F1717A32C4A972506609BE63467A83A9BFC62A0EBA38CB70F22 |

参照sourceの`SCC/DEFS.H`はNAMESIZE=9で、8文字の識別子制限を前提にする。
明示return型付きの関数定義を調査probeへ入れるとcompileが失敗した。
参照用Cは次のimplicit-int / K&R形式を使う。TS側のC89型付きprototypeまで旧構文に変える必要はない。

```c
extpair(a,b,c) int a,b,c; { return a+a+a+a+b+b+c; }
extbyte(value) char value; { return value; }
extread(p) int *p; { return *p; }
extcb(value) int value; { return ts_cb(value); }
```

TS callerから`extpair(100,20,3)`、`extbyte(255)`、`extread(&word)`（word=2345）、
`extcb(40)`を呼び、TSの`ts_cb(x)`はx+1を返す。
非対称の重み付き加算で引数順序を判別する。結果はCP/MのBDOS 0終了とmemoryで確認した。

| 接続方法 | TS model | pair | byte | pointer | 外部→TS |
| --- | --- | ---: | ---: | ---: | ---: |
| 現行adapter＋TS CRTのhelperを共有 | legacy16 | 443 | 255 | 2345 | 41 |
| 同上 | c89-16 | 443 | 255 | 2345 | 41 |
| 一時ASMだけで外部gcharを分離 | legacy16 | 443 | 65535 | 2345 | 41 |
| 同上 | c89-16 | 443 | 65535 | 2345 | 41 |

byte列の65535はword表現の-1。`extbyte`はbyte parameterを読むint-return関数であり、
この結果を外部compilerのchar-return関数ABIの検証済み証拠とは扱わない。
prototypeのword return、char parameter、helperによるsign extensionを区別する。

### 発見1: helper名が同じでも意味が異なる

参照`TEST/0CRT.ASM`の`.gchar`はbyteをsign extendする。
TSの`runtime/platform/cpm-lite.scc.asm`はzero extendする。
したがって「linkできて動いた」だけでは互換性の証明にならない。
外部moduleだけ`.gchar`を別名のsigned helperへ接続した一時ASMで255→-1の差を確認した。
本体のruntime/translator/adapterはこの調査では変更していない。

参照compilerのheaderが列挙する28 helperを棚卸しする。memory load/store、signed/unsigned比較、
shift、乗除算、bool、switch等を含む。特に`.div`のquotient/remainderや`.case`の制御移譲は、
一般関数のHL return契約だけで置き換えない。helperごとに必要なregister/flag/stackの契約を確定する。
使用helperをprivate namespaceへtoken単位で変換し、string literalやcommentを書き換えない。

### 発見2: 間接callの現在位置式が未対応

参照対応の`extind(cb,x) int *cb; int x; { return cb(x); }`から、次のASMが出る。

```asm
ld hl,#$+5
ex (sp),hl
jp (hl)
```

現行adapterは`Unsupported LD form 'HL,#$+5'`で停止する。
調査用ASMだけで現在のinstruction位置にlabelを置き、`label+5`へ置換すると、
C1/internal caller→外部の間接call→TS callbackで41を取得しBDOS 0終了した。
これは実装案の成立確認であり、汎用の現在位置式・relocation対応は未実装。
旧compilerのpointer-call構文の対応範囲も固定し、未検証の宣言形を一般化しない。

## 採用する契約の範囲

| 境界 | 初期A4の方針 |
| --- | --- |
| integer / pointer | int16・byte・flat 16-bit pointer。callerが左からword slotをpushし、callee入口では最後の引数がSP+2 |
| return | int/pointerはHL。byteはprofileで定義した拡張規則をbridgeへ反映。assembly実装と外部Cで実際に表現できるものを分けて証明 |
| cleanup / registers | caller cleanup、SPは完全復元。一般関数の汎用registerはA6と同じcaller-clobbered。helper固有規約は別表で固定 |
| char | 外部charのsigned意味を維持。C1のplain char/unsigned charと無条件に同一視しない。必要なsigned-char facadeや明示castを用意 |
| 名前 | 外部公開名は参照の8文字制限を守り、case folding、短縮衝突、予約helper名を診断。長いTS名とは明示mapping |
| helper | 外部profile専用namespace。TS/native runtimeや他のimport moduleと衝突しない所有・link単位を定義 |
| CRT / OS | startup・platform I/O・heapは既存TS structured runtimeを使う。外部0CRTやOS library全体の差替えは含めない |
| data | 単純なscalar/byte buffer・pointer relocation。初期DATAはTS/ASM所有も使用し、外部compilerの未対応initializerを要求しない |
| callback | internalのみ、既知の固定signatureと明示export bridge。直接再呼出しと関数pointerを別々に検証 |
| static-frame | callbackなしの固定引数outboundのみ。foreign側からのinbound、indirect/callback経路は診断 |
| object | 外部C→生成ASM→mz80 translator/assembler→MZ8R v2 REL/archive。外部native `.rel`は初期対象外 |
| 非対応 | 外部variadic、Aレジスタの引数数に依存するprintf等、aggregate by-value/return、float/double ABI、SDCC、banked/far、ISR/naked |

最小probeの外部callerは`ld a,#1`も出したが、TSの通常callerは引数数をAへ設定しない。
固定引数の観測成功から外部variadicの互換性を推測しない。
静的symbol検査だけで、任意の手書きASMの正しさを証明できるとは主張しない。
完了時は参照profileの検証済み状態を追加し、一般的な`smallc` familyのPを一括でSへ変更しない。

## 明示interface / bridge案

foreign宣言を通常のuser関数から暗黙に除外したり、C1のversion化を全面解除したりしない。
local facadeには既存の型・version付きentryを維持し、rawの外部名との間にbridgeを生成する。
既存の手書きnative REL取込みを壊さず、A4として管理するmoduleにはprofile/signature情報を要求する。

API案はcompile/link optionの`foreignInterfaces`、CLIの`--foreign-interface`、projectの
`cc.foreignInterfaces`をSlice 3で公開した。
Slice 1でschema v1とreader、Slice 2でper-TU bridge、Slice 3でprogram scopeの複数TUと設定・archive統合を実装した。
interfaceと内容hashで結び付くmodule metadataには少なくとも次を含める。

- schema version、参照ABI profile ID、対象native REL/archiveと内容hash。
- local/external symbol mapping、引数/return型、data型、import/exportの方向。
- fixed引数数、callback有無・許可signature、static-frameで許容するeffect。
- helperの所有moduleと必要集合、生成bridgeのprofile/version。

たとえばC1の`legacy_byte(signed char)`を外部`extbyte`へ対応させ、
TSの`ts_callback(int)`を外部から見える8文字以内の`ts_cb`へexportする。
typed local名をそのままforeign compilerに通して短縮させない。
manifest/hashの不一致、型違い、同名profile混在、未提供helper、未対応callbackをlink前に診断する。
入力が既存の未注記native ASM moduleの場合は従来契約で扱い、A4検証済みmoduleとは区別する。
callback/effect情報はinterface作成者の契約であり、任意binaryの振舞いを逆解析して証明するものではない。
effect不明のforeign callをstatic-frameへ許可せず、internalまたは明示した検証済み境界を使う。

## 詳細タスクとdelivery Slice

### Slice 1: 参照ABI・import基盤

完了: A4-01～04はS=4 / P=0 / N=0（100%）。実物binaryとsource rebuildの各4 CP/M実行を含む。

| ID | タスク | 成果物 / 完了判定 |
| --- | --- | --- |
| A4-01 | reference lock、取得/build/実行手順、flagsを固定 | tool/source hash、banner、WSL/host起動方法。欠落toolは必須reference checkで失敗 |
| A4-02 | 生成ASMと元runtimeから型・引数・return・helper規約を確定 | scalar/byte/pointer・28 helperの契約表。8文字名、sign extension、Aの用途も明記 |
| A4-03 | token-aware namespaceと現在位置式/relocation取込み | `$+5`等のTEXT再配置を検査。helper/data/literal/局所labelが混線しない |
| A4-04 | interface schema、native object format gate、診断を固定 | malformed/未知profile/外部native formatを明確に拒否。compile失敗時の旧RELを使用しない |

出口: 実物生成物をprivate helper込みでimportし、TSのchar等の既存意味を変えず、
異なるoriginへ再配置して動作する。schemaとscopeの決定を終える。

### Slice 2: 双方向bridgeとcallback

完了: A4-05～08はS=4 / P=0 / N=0（100%）。両整数モデル・2 originの実物CP/M検証を含む。

| ID | タスク | 成果物 / 完了判定 |
| --- | --- | --- |
| A4-05 | TS→外部/ASMのtyped import bridge | legacy16/c89-16のscalar、byte、pointer、0/1/3+引数とboundary値をCP/M実行 |
| A4-06 | 外部/ASM→TSのexport bridgeとdata共有 | localのversion付き名と8文字foreign名、戻り値、DATA/BSS/relocationを検査 |
| A4-07 | internalの間接call/callback・再入 | 既知signatureのfunction pointer、nested call、呼出し中にcaller localsが生存。SP sentinelを照合 |
| A4-08 | static-frame outboundと禁止経路 | callbackなしの明示bridgeだけ許可。inbound/indirect/recursion等の禁止を維持し、既存ABI混在検査も成功 |

出口: 全方向のpositive/negative matrixが成立し、名前・型・signednessを誤って接続しない。
外部に渡すpointerのconst/element型、byte returnのnarrowingも仕様化する。

### Slice 3: API・CLI/project・library統合

完了: A4-09～12はS=4 / P=0 / N=0（100%）。実物binary/source rebuildの各12 CP/M実行を含む。

| ID | タスク | 成果物 / 完了判定 |
| --- | --- | --- |
| A4-09 | compile/link API、CLI、project共通設定 | manifest path解決、target override、ABI profile診断。未設定時の従来動作は維持 |
| A4-10 | native archive・複数TU・helper所有権 | import/export bridgeと必要helperのarchive抽出、重複symbol・異なるprofileの衝突診断 |
| A4-11 | scalar演算とregister/stackの独立probe | 0/1/127/128/255/256/32767/32768/65535、負値、非対称引数。AF/BC/DE/HL/IX/IY破壊とSP復元 |
| A4-12 | 外部toolを含む再生成と診断corpus | 原C→実物compiler→ASM→REL→実行。固定fixtureとの差分、失敗時成果物、短縮/case衝突、未知形式を確認 |

出口: 公開入口からlibrary付きmixed buildを再現でき、fakeRunnerのみの成功で終了しない。
一般unit testは固定fixtureで走り、実物toolの必須reference commandを別に用意する。

### Slice 4: platform・配布・完了監査

完了: A4-13～16はS=4 / P=0 / N=0（100%）。CP/M/raw 128ケース、実物MSX 80ケースと配布consumerを検証した。

| ID | タスク | 成果物 / 完了判定 |
| --- | --- | --- |
| A4-13 | CP/M/raw/MSX RAM/ROM matrix | supported方向・profile・integer model、DATA/BSS、halt/return、call contextを実行 |
| A4-14 | numeric選択との共存とinstall consumer | numeric none/allで最低限全bridge、選択/非選択helper分離。native archive・通常/縮小配布・VSIX |
| A4-15 | code/data/BSS/stack計測と文書同期 | bridge単位の増分とscopeを公開。Feature Plan/ABI/Subset/runtime guideに根拠を添付 |
| A4-16 | 全体回帰とreference再生成の最終gate | build/typecheck/tests/docs/pack/VSIXと実物tool検証を実行し、4 Sliceの完了を監査 |

出口: このprofileと契約の範囲で4/4（100%）。Small-C一般、SDCC、元の外部object形式、
外部aggregate/float/variadicまで対応済みにしない。

## 検証と実装の配置案

主要変更候補は`compilerAdapter.ts` / `externalToolchain.ts` / `translateAsm.ts`、
`tsFrontendLowering.ts` / `tsProgram.ts`、`abiLinkCheck.ts` / `compileProgram.ts`、
runtime library manifest、CLIの`mz80-cc.ts` / `project.ts` / `index.ts`。
object format診断が必要な部分だけcore側へ置き、foreignのC型契約はcompiler側に所有させる。

新規テストはforeign ABI専用unit/runtime/reference suiteに分ける。
fixtureには元C・生成ASM・使用flags・tool/source hash・期待memory/register値を残す。
signed charの期待値をTSの同じhelperから計算せず、独立したbit/数学値を基準とする。
原binaryを新たなnpm必須依存として同梱する設計にはせず、取得先・由来を固定してreference runnerが呼ぶ。

Slice 1～4のimport基盤、typed bridge/data/callback、CLI/project・archive/複数TU、
platform・numeric選択・配布/VSIXと計測・完了監査を完了した。
一般的なSmall-C互換はPを維持する。
