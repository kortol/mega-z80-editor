# Feature Plan: 実現性・詳細タスク・論点台帳

更新日: 2026-12-18

[Feature Plan](scc-feature-plan.md)の残候補を、調査と実装の単位へ分解する。
基本ASM debugのDB3/DB5/T13は[詳細設計](../../../docs/spec/dual-debug-design.md)を採用し、実装は2/3 Slice（66.7%）。
内蔵は[Slice 1監査](../../../docs/spec/dual-debug-slice1-audit.md)、製品openMSX adapterは[Slice 2監査](../../../docs/spec/dual-debug-slice2-audit.md)で完了。
それ以外の最小構成・順序は提案であり、各候補の正式採用・実装開始とは別に扱う。
実現性評価は現行sourceの構造に基づく。新OS、追加CPU、外部tool、GDB、hardwareの実行成功を確認した評価ではない。

基本のdebug対象は **MSX/openMSXと内蔵Z80エミュレーター**。
SBC/FPGA/JTAGは参考構成・将来候補として保持し、基本のdebug改善に必要な機材とは扱わない。

## 1. 現在使える基盤と制約

| 根拠 | 現在確認できること | 残作業への影響 |
| --- | --- | --- |
| [project設定](../../cli/src/project.ts) | assembler/linker/compiler/runtimeの設定が分かれ、source種別はasm/c | T12は既存設定を正規化する層から開始できる。ML1はsource種別・adapterの拡張が必要 |
| [runtime選択](../src/scc/runtime.ts)、[numeric選択](../src/scc/runtimeFeatures.ts) | platformはcpm/msx-bios/raw、numericは独立したoptional module | 新OSは新たなprofileとartifactが必要。既存platformの名前だけで対応済みにしない |
| [memory/startup設計](scc-target-startup-design.md) | flat 16-bit配置、予約stack/heap、DATA copy/BSS clearの仕組みがある | flat構成を最初のOS MVPに使える。bank/far対応はA7との別設計 |
| [debug core](../../core/src/debugger/core.ts) | snapshot/restore、短いtrace、CALL/RSTのcall frame追跡、命令数counterがある | DB1は既存機能の監査から開始。全命令精度やdevice状態の完全復元は別途証明する |
| [debug session](../../core/src/debugger/debugSession.ts) | breakpoint/watchpoint型とtime情報がある。`tstateTotal`は現在`String(core.steps)`を返す | 現値は命令数であり実cycle数ではない。cycle profilerより先に計時とAPIの意味を整備する |
| [DAP adapter](../../cli/src/dap/minimalAdapter.ts) | step over/out、source breakpoint等の処理がある。変数編集のcapabilityはfalse | DB3はUI・protocol・coreそれぞれの機能表を作る。型やcaseの存在だけで動作済みと数えない |
| [source map](../../core/src/sourcemap/model.ts) | address/file/line等を持つversion 1形式。addressを16-bitへ正規化する | Cの型・scope・local位置・unwind情報は別に必要。bank対応ではaddress表現も再設計する |
| [I/O bus](../../core/src/io/IOBus.ts) | deviceへのI/Oとevent hookがある | I/O計測の接続点になる。MMIO、deviceのsnapshot、外部入力の再生は監査が必要 |
| [CI](../../../.github/workflows/ci.yml) | workspace checkと生成物検査を実行する定義がある | 専用reference/emulator commandのjob化はT1の残分。新環境での実行成功はまだ示さない |
| [A4完了監査](scc-external-slice4-audit.md) | 固定profileのtool/hash/fixture・実行・配布検証を実施済み | 他toolやCPUの検証手順の雛形として再利用できる。対応範囲は各profileへ限定 |
| [MSX実行matrix](../tools/run-msx-foreign-matrix.cjs) | openMSXを起動し、Tcl scriptでprogram実行・状態照合を行うharnessがある | debug操作連携の調査入口になる。通常のDAP/editorからopenMSXを操作する経路の完成とは別に監査する |

## 2. 作業パッケージと最小delivery

規模の「小/中/大」は実装・公開API・検証環境への広がりの相対評価であり、工数見積りではない。
「調査先行」は必要な仕様・実物環境を確保するまで実装規模を確定できないもの。

| WP | 対象ID | 最小delivery案 | 依存・規模 | 出口で必要な証拠 |
| --- | --- | --- | --- | --- |
| WP01 | T12/T4 | 既存Z80/CP/M・MSX BIOS・raw設定の正規化と不正組合せの診断 | 中。既存CLI/YAMLを後方互換で読む | API/CLI/projectが同じprofileへ解決。未知CPU/OS/ABIを黙って既定値へ落とさない |
| WP02 | T14/T6/T1 | version/hash付きreference manifestと最小corpus、headless CI job | 中。tool/imageの準備を先行 | fresh環境のbuild・実行・期待値照合、失敗logと成果物。必須tool欠落は明示失敗 |
| WP03 | L3 | 整数/文字列のflags・固定width/precisionと既存printf/sprintfの互換 | 中。既存variadic契約を維持 | 独立した期待文字列、buffer境界、両整数モデル/対応ABI、code sizeとpack consumer |
| WP04 | L2/H2/T15 | error分類・heap統計・module別使用量の個別増分 | 小～中。3機能を独立opt-inで採用 | 既存heap_check/debugを維持し統計の整合性と計測負荷を確認。推定/実測を区別 |
| WP05 | CPU1/CPU2/AS1/AS2 | 1 CPUまたは8080構文subsetのassembler対応とlisting改善 | 中。参照ISA/toolを固定 | 命令byteとoperand診断のvector、relocation後の値、選んだ実行環境での確認 |
| WP06 | CPU3/CPU4 | R90/R900の正式名称・製品・ISA資料の特定 | 調査先行 | 出典、address幅、Z80との関係、必要なbackend変更を記録。特定できるまで実装へ進めない |
| WP07 | OF1 | M80 REL readerとnative内部表現への取込み | 大・調査先行。bitstream/recordの仕様とfixtureが必要 | 複数module・external chain・再配置を2 originで照合。不明recordを拒否。writer/libraryは後続 |
| WP08 | T9/T10/L8 | MSX-DOS 1のconsole/startup、続いてDOS 2の独立profile | 中・環境調査。T12とT14を利用 | OSからload→出力→復帰、BSS/DATA・stack・引数・終了status。version固有APIを別確認 |
| WP09 | T7/T11/L8 | 1機種/monitor、または1版のS-OSに絞ったconsole/startup | 中・調査先行 | loaderが読む実行image、文字コード、予約memory、OS/monitor復帰をemulator/実機で確認 |
| WP10 | T8/L8 | CP/M 3上での既存program実行と追加OS APIの採用判断 | 中・環境調査。flatなapplication構成から開始 | OS versionとmemory構成を固定し既存CP/M結果と比較。追加APIは専用testで確認 |
| WP11 | L5/L4 | まず1 OSの最小file stream。scanfはstream後に再判断 | 大。L2/L8とownership/error契約が必要 | open/read/write/close、EOF、短いread/write、失敗とresource解放。OS横断対応は段階追加 |
| WP12 | DB1/DB5/DB3/T13 | Slice 1/2の内蔵制御・CLI/DAP、製品openMSX adapter/XML/Windows helperを完了。残りは両経路の設定・editor統合 | 中。addressベースのopenMSX実物操作は成功。project・CLI/DAP選択とsource表示をSlice 3で統合 | 両監査の証拠を維持し、両経路のUI操作、source/profile整合とinstalled consumerを残る1 Sliceで照合 |
| WP13 | DB2/DB1 | Z80 emulatorのaddress/symbol別実行回数profiler | 中。cycleは後段、hook負荷を測る | 同じprogramの既知のloop回数、集計/reset/export、buffer上限と無効時の挙動 |
| WP14 | A8/T5/AS2/DB3 | C source位置とscalar localの表示から開始 | 大。compilerがdebug位置情報を出す必要 | C行breakpoint、scope別変数、stack/static-frameの位置を実行中の値と照合 |
| WP15 | DB6 | 後続候補として、emulatorへ接続する最小RSP server | 中～大・採用時にGDB buildを確認 | 実物GDBでregister/memory、continue/step、stopを操作。既存probe向けclientは別delivery。基本debugの前提にしない |
| WP16 | DB4/DB5/DB6 | 参考構成を採用する場合に、FPGA core調査→HDL simulation→実機接続 | 大・将来検討。hardware調査が必要 | CPU停止・状態取得・step・memoryアクセスを実証。SBC/JTAGの未実施は基本の2経路の完了を妨げない |
| WP17 | C2/ML1 | 32-bit整数、または追加言語1つの最小subsetを個別採用 | 大。別々の設計・deliveryにする | 型/値の表現・ABI・runtime所有を固定し、同一の小programを実行・配布まで再現 |
| WP18 | A1拡張/A2/A3/A5/A7/C4～C8/F2/F3 | 以下の前提待ち項目を1契約ずつ再評価 | 大または調査先行 | 利用program、正式仕様、範囲・拒否診断を固定してから設計済みへ進める |

### 最小構成の切り方

**L3**: まず既存の16-bit整数・文字・文字列を対象とする。`-`/`0`などのflags、width、整数/文字列precisionの
採用集合と優先順位を固定し、`*`指定を含めるか決める。`h`のpromotion、`l`とC2、`%f`とC4/F2は別判断。
`snprintf`相当はC89標準外の拡張APIとして採否を決め、採用時は容量0、切詰め、終端、戻り値の契約を先に固定する。

**新OS**: consoleの1文字入力/出力、mainの呼出しと復帰、DATA/BSS、予約stackを最初の出口にする。
file stream、directory、bank切替、全BIOS/BDOS serviceを最初の達成条件へ一括追加しない。
DOS 2のhandle I/Oは専用の採用集合として切り出す。
[MSX-DOS 2 Function Specification](https://map.grauw.nl/resources/dos2_functioncalls.php)でAPIとerrorを確認する。
CP/M 3は[Programmer's Guide](https://bitsavers.org/pdf/digitalResearch/cpm_plus/CPM_Plus_Programmers_Guide_Apr83.pdf)の
banked/nonbanked構成を区別し、まずapplication側のflatな可視memoryを固定する。A7は独立の拡張である。

**CPU/構文**: 命令をparseできること、正しいbyteを出せること、その命令をdebug coreで実行できること、
compilerが選択できることを別gateにする。
[GNU asのZ80 CPU選択](https://www.sourceware.org/binutils/docs/as/Z80-Options.html)はZ180/R800も含み、
比較用toolの候補になる。CPUの正式仕様とtool versionを固定してからvectorを採用する。
Intel 8080構文の受理と8080向けC codegenは別deliveryとし、後者にはcompiler/runtimeのZ80命令依存監査が必要。

**M80/L80**: byte列を独自RELとして読ませるのではなく、外部format用readerを設ける。
[Microsoft RELについての記録](https://archive.computerhistory.org/resources/access/text/2016/12/102762484-05-01-acc.pdf#page=21)と
[MRASの実装資料](https://www.tim-mann.org/trs80/doc/mras.html)を調査入口とする。
後者はbitstreamであることと対応制限を記載しており、chain等を含む完全仕様の代用にはしない。
absolute/relocatable data、chain解決、segment、長さ・切断入力を最初の検証対象にする。
foreign CのABI/型metadataが無いobjectは、format互換とA4の型付きABI検証を別に扱う。

**Profiler**: 第1段は命令実行回数とaddress別hotspot、第2段はsymbol/call graph、第3段は検証済みcycleモデル。
CALL/RST追跡だけで全tail call・間接jump・割込みの関数境界を復元できるとは数えない。
実機のsamplingや停止による観測はemulatorの全命令traceと計測方式を区別し、精度と負荷を表示する。

**GDB/JTAG**: まず既存emulatorに対するRSP serverを、実物GDBから操作する。
[GDB target description仕様](https://www.sourceware.org/gdb/current/onlinedocs/gdb.html/Target-Description-Format.html)の
architecture名はGDBが受け付けるものから選ぶ。target.xmlを送るだけで未対応CPUのdebug処理が追加されるとは扱わない。
次に既存GDB serverへ接続するclient、最後にprobe/FPGA bridgeとの接続を個別検証する。
SBC＋FPGA Z80/JTAGは参考構成として保持する。採用する場合に、board/probeとHDLを調査する。
基本のMSX/openMSX・内蔵Z80 emulatorでのdebugは、GDB/JTAGの導入を前提にしない。

### 前提待ち項目を実装へ移す条件

| 対象 | 先に決める契約・小さな検証 |
| --- | --- |
| A1.2/A1.3/A1.4 | aggregate一時領域、callback時の同時activation、複数TUのcall graph metadataをそれぞれ設計。再入によるframe破壊を拒否できること |
| A2/A3 | ISRの保存register・割込みmode・nested policy、nakedのassembly責任範囲。宣言方式と禁止callを固定 |
| A5 | 参照SDCC version/flags、引数・戻り値・helper規約を実物caller/calleeで照合。まずscalar/pointerのみ |
| A7 | 最初の機種、bank window、共通memory、pointer表現、call trampolineを固定。link/debug address形式の変更も含める |
| C2 | int16/long32のlayout・literal・conversion・return/variadic搬送、演算helper、`%ld`等を1契約にまとめる。両ABIと既存型の互換を確認 |
| C4/F2残分 | doubleの幅・表現・演算精度・ABI・default promotionを先に選ぶ。現float専用APIと`printf %f`を分離 |
| C5/C7 | 動的stackの復元・overflowとaggregate lifetime/一度評価を設計し、現在のproducer/consumer境界との整合を確認 |
| C6 | bit-fieldの配置順・storage単位・signedness、flexible arrayのsizeof/初期化/割当契約を別々に決定 |
| C8 | variadic macro、pragma、line-control、header探索を個別に採用。診断source位置と既存preprocessorの再現性を確認 |
| F3 | 最初の関数、入力域、誤差上限、例外値、ROM/stack上限と独立oracleを選ぶ。math.h全体は一括採用しない |
| L4 | L5または最小console reader上で入力失敗/部分変換/終端の契約を決める。最初の変換集合を固定 |
| ML1 | 最初の言語と実用program、integer/文字列/aggregateの表現、memory所有、C呼出しを固定。初期は既存ASM/RELへの出力を比較候補とし、共通IR化の必要性を検証 |

## 3. 未決事項・検討台帳

全行が未決または要実測。推奨案は決定ではない。「阻害する着手」はその範囲の実装に必要な判断を示し、
既存target上の独立作業まで停止する条件ではない。

| Q | 対象 | 疑問・検討事項 | 推奨する調査/暫定案 | 阻害する着手 |
| --- | --- | --- | --- | --- |
| Q01 | CPU3/4 | R90/R900の正式名称・製品・ISAは何か | 指定者の資料/製品名を照合し、他CPU名へ推測で置換しない | 各CPUの命令/実行対応 |
| Q02 | T7/T11 | 最初のMZ機種・monitor、S-OS版はどれか | 実行可能なimage・emulator/実機を1組選び、console probeを試す | CRTのaddress/復帰処理 |
| Q03 | T9/T10/T8 | OS versionと最初の実行環境は何か | DOS 1/2、CP/M 3でそれぞれ1環境の起動とsample実行を保存 | 各OSの実行完了判定 |
| Q04 | T12 | CPU/OS/機種/ABI/formatの設定優先順位はどうするか | 既存YAML→正規化profile→CLI overrideを設計。profile ID/schema versionと不正組合せ表を作る | 新profileの公開API |
| Q05 | DB1/2 | `tstateTotal`の命令数代入をどう移行するか | instruction countと検証済みcycleを別field/qualityで表し、API version・旧consumerへの影響を調査 | cycle/timingの公開 |
| Q06 | DB2 | 計測粒度、call境界、counter上限、overheadの許容値は | loop probeと再帰/割込みprobeを使い計測。instruction/call graph/cycleを段階採用 | profilerの完了条件 |
| Q07 | DB1 | snapshotが復元すべきdevice・file・外部入力は何か | CPU/memoryとdevice/OS side effectを一覧化。再生可能な入力だけで最初のreplayを検証 | reverse step / replay |
| Q08 | DB3/5 | breakpoint/watchpoint条件はどの層で評価するか | core/RPC/DAP/UIの現行機能をtest単位で監査。readの副作用とhardware制限も明示 | 共通capabilityとUI |
| Q09 | A8/T5 | C変数の型・scope・位置・lifetimeをどこへ出すか | source span＋scalar localを最初のdebug schemaへ。stack/static frame、inline/helperを区別 | C-level変数/step |
| Q10 | DB6 | 対象CPUを扱えるGDB build/versionを確保できるか | 実物GDBでarchitecture確認→register packet→最小stepを試す | GDB互換を名乗るgate |
| Q11 | DB6 | RSP serverと既存probe向けclientのどちらを先に作るか | emulator向けserverを先行。clientは実際のserver/probe選定後 | 接続方向ごとの実装 |
| Q12 | DB6/A8 | GDBへsymbol/debug情報をどのformatで渡すか | native REL/source mapからの変換可否を調査。symbolのみと型/line/unwindを別gateにする | source-level GDB |
| Q13 | DB4 | 将来SBC＋FPGA Z80を採用する場合のboard/接続構成・core/probeは何か | 参考構成として保存。採用時に機材とHDLを調査し、halt/step/register accessをsimulationで実証 | 将来のhardware/probe実装のみ |
| Q14 | DB4/5 | busを止めた際のdevice・割込み・memory read副作用は | debug状態機械、reset/timeout/切断を仕様化し実機で観測 | 安定した実機操作 |
| Q15 | OF1 | 対象M80/L80 version、REL recordとlibrary variantは | 仕様と小さな実物fixtureを確保。chain、複数module、未対応recordの一覧を作る | reader/相互link |
| Q16 | OF1 | import/export両方向を最初から要求するか | reader/取込み→library→writer/実物L80でのlinkの順を提案 | 各directionのscope |
| Q17 | AS1/CPU1/2 | どの構文/命令集合を最初に保証するか | opcode表と独立vectorを選定。assembler、debug実行、C codegenを分離 | CPU別の対応表 |
| Q18 | L3 | flags/width/precision/`*`/lengthの採用集合とROM上限は | 16-bitで使うformat例を固定。size差分と最大出力長を測定 | 書式API契約 |
| Q19 | L2/L5/L8 | errno/OS errorの保持・対応表、stream ownershipは | error分類とresource寿命を先に固定。EOFとerror、短いread/writeを分ける | error/stream API |
| Q20 | H2/T15 | heap統計は何を常時計測し、何をopt-inにするか | 使用量/最大使用量/空きblockを候補にし、fragmentationと負荷を実測 | 統計/使用量report |
| Q21 | C2/C4/F2 | long/doubleのlayout、ABI、promotionの選択は | 既定8/16-bitを保ちopt-in設計。runtime code sizeと実用例を比較 | 新型・`%ld`/`%f` |
| Q22 | ML1 | 最初の言語と移植したいprogramは何か | 候補言語で同じ小programを表現し、frontend/ABI/runtimeの必要量を比較 | 言語採用・共通IR判断 |
| Q23 | T1/T14 | CIで必要なtool/imageとhardware試験をどう供給するか | reference manifestとjob別必須条件を作る。未実行理由と失敗を区別し、mockを実物成功に加算しない | CIの対応保証 |
| Q24 | T12/A7/DB5 | bank/複数address空間を共通型へいつ導入するか | flat profileのまま初回を閉じ、bank導入時にlink/map/debug schemaをまとめてversion化 | far/banked target |
| Q25 | 全体 | MSX/openMSX・内蔵Z80 emulatorで最初にdebugするprogramと不足操作は | 代表的なC/ASM programでbreakpoint・step・register/memory・source表示の必要範囲を選び、現状を確認 | 次のdebug milestoneの採用 |
| Q26 | DB3/5/T13 | openMSXの起動・接続・制御方式と、内蔵coreとの操作差分は何か | 既存Tcl harnessと利用可能な制御interfaceを調査。機種/image/slot、停止通知、address指定とcapabilityを固定 | openMSXの通常debug操作連携 |

## 4. 各deliveryの共通gate

1. **調査**: 正式仕様、source上の拡張箇所、最小sample、必要tool/target、残る疑問を記録する。
2. **設計**: 採用subset・公開設定・ABI/format・error・非対応診断と、完了判定を固定する。
3. **実装**: source、CLI/API、header/runtime/metadataの必要部分を同じdeliveryで接続する。
4. **実行**: 対応すると宣言するprofileを実行し、独立した期待値、再配置・memory/stack・終了状態を照合する。
5. **配布/文書**: installed consumer、必要な縮小配布/VSIX、schema移行、再現手順と根拠を更新する。

新CPU/OSを加えるたびに全候補の直積を対応済みにしない。
検証matrixにはCPU・機種・OS・ABI・integer model・numeric・format・backendを記録し、
実行した構成、未対応、環境不足による未検証を区別する。
既存targetへの変更は影響範囲に応じた回帰を行い、runtimeの再buildと同じartifactを使う実行testは直列化する。

## 5. 次に採用判断できるまとまり

基本は **MSXをopenMSXでdebugする経路と、内蔵Z80 emulatorでdebugする経路** の改善である。
採用済みの[基本ASM debug MVP](../../../docs/spec/dual-debug-design.md)は、Goal・16実装タスク・3 Sliceと
直接操作probeの証拠を固定した。次はSlice 1の内蔵制御・通信から実装する。
WP12で2経路の既存機能・不足操作・接続方式を監査し、WP01/WP02で必要なtarget設定・再現手順・corpusを整える。
次に起動/停止・breakpoint・step・register/memory操作をCLI/DAP/editorへ接続する。
WP13の命令数profiler、WP14のC source debugは、それぞれの情報・計測基盤を確認して段階採用する。
WP15のGDB互換とWP16のSBC/JTAGは将来候補で、基本経路の完成条件には含めない。
L3は独立した利用価値のある増分としてWP03を選べる。新OSを優先する場合はQ02/Q03の実行環境を最初に確保する。
全候補の設計を一度に完了させず、選んだまとまりについてGoalと3前後のdelivery Sliceを具体化する。

この文書で新規に実施したのはsource/設定の読取りと計画整理、参照資料の確認、文書検査である。
実装変更、emulator/GDB/OS/hardwareの新規実行、工数の実測は含まない。

## 6. 関連する参考資料

[Z80用OSの参考資料](scc-z80-os-references.md)に、Z-System/ZSDOS、MP/M II、TurboDOS、SymbOS、
UZI/FUZIX、TRS-80系、Spectrum系、Zeal 8-bit OS、NostOSの参照先と調査観点を記録する。
既存のT7～T11以外のOSは、この資料への掲載だけでは採用済み候補へ追加しない。

[SBC向けBIOS・monitor・実行環境とFPGA Z80参考構成](scc-sbc-environment-references.md)には、
RomWBW/HBIOS、SCMonitor、UNA、CamelForth、Agon MOSの参照先と、将来検討用のFPGA/host/runtimeの分担を記録する。
