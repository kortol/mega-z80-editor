# SCC Feature Plan

更新日: 2026-12-18

## 残作業サマリー

既存のC Subset・内部ABIと、採用済みの主要milestoneは完了している。
今後は **共通設定・検証基盤 → 利用価値のある小さな拡張 → 新CPU/OS・debug接続** の順に範囲を閉じる。
DB3/DB5/T13の基本ASM debug MVPは[共通設計](../../../docs/spec/dual-debug-design.md)を採用した。
内蔵制御のSlice 1とopenMSX adapter/XML/Windows helperのSlice 2を完了し、実装deliveryは2/3 Slice（66.7%）。
証拠と制限は[Slice 1監査](../../../docs/spec/dual-debug-slice1-audit.md)・[Slice 2監査](../../../docs/spec/dual-debug-slice2-audit.md)。それ以外の提供順序は提案として扱う。

基本のdebug対象は **MSXをopenMSXで動かす経路と、内蔵Z80エミュレーターで動かす経路** の2つ。
DB1/DB3、A8/T5、DB2をこの2経路の実用性向上として検討し、必要な共通操作をDB5/T13で整理する。
SBC＋FPGA Z80/JTAGは参考構成・将来候補とし、機材選定や実機対応を通常のdebug改善の前提にしない。

全体Feature Listの集計（2026-12-18、65行）:

| 区分 | 行数 | 残分の扱い |
| --- | ---: | --- |
| 完了 | 14 | C0/C1/C3、A0/A4/A6、R0/H1/L1、N1/F1、T0/T2/T3。各契約の完了を維持 |
| 限定MVP完了 | 1 | A1.1は100%。A1.2～1.4は別の拡張として未着手 |
| 一部実装済み | 1 | F2の専用buffer変換は完了。`%f`とdouble/promotion契約が残る |
| 進行中 | 3 | DB3/DB5/T13の基本ASM debug MVP。Slice 1/2完了、残り1 Slice |
| 候補 | 31 | 採否、最小subset、依存、実物検証方法を決める |
| 保留 | 11 | 前提機能または利用目的が定まってから再評価 |
| 他項目へ統合 | 1 | N2はN1へ統合済み |
| 現行対象外 | 3 | C9/L6/L7。採用する場合は独立proposal |

これは表の状態集計であり、全体の実装率ではない。C3/F1など同じ実装への参照があり、候補の規模も異なる。
残候補を既存milestoneの未完了として数え直さず、採用したdelivery Sliceだけを進捗率の母数にする。
新規に列挙した項目は実装済みと扱わない。

| 残作業のまとまり | 対象ID | 最初に実現するもの | 着手条件 |
| --- | --- | --- | --- |
| 共通基盤・品質 | T12/T4/T14/T6/T1 | 既存targetの正規化、診断分類、再現可能な実行corpus | 既定設定と既存CLIの互換性を固定 |
| 表示・library | L3/L2/H2、F2残分 | 16-bit整数/文字列の書式拡張、最小error契約、heap統計 | `%f`・long・streamを独立gateにする |
| CPU・assembler・object | CPU1～4/AS1/AS2/OF1 | 1 CPUのencoding検証、8080構文subset、M80 RELの読込み | 正式仕様・実物tool・対応方向を固定 |
| 機種・OS | T7～T11、L8/L5 | 1機種/1 OSのconsole・startup・復帰 | OS/image/monitorと実行環境を確保 |
| debug・計測 | DB1～6/A8/T5/T13/T15 | 既存機能監査、命令数profiler、共通backend、GDB接続 | 命令数/cycleとASM/C debug情報を区別 |
| 言語・ABI拡張 | C2/C6/C8/ML1、A1拡張/A3 | 1言語または1型/ABI拡張の最小program | 表現・memory所有・ABIと実行例を決定 |
| 前提待ち | C4/C5/C7/A2/A5/A7/L4/F3 | 調査と採用判断 | double、動的stack、bank、OS等の前提を先に解消 |

具体的な作業単位、変更規模、調査の出口、未決事項は
[実現性・詳細タスク・論点台帳](scc-feature-feasibility.md)を参照する。
特に先に確認する事項は、R90/R900の正式名称、最初のMZ/S-OS構成、GDBの対象CPU対応、JTAG用board/core、
profilerの計時精度、最初の追加言語である。

追加OSの調査入口は[Z80用OSの参考資料](scc-z80-os-references.md)にまとめる。
将来候補のBIOS/monitorとSBC＋FPGA Z80は[SBC向け実行環境・JTAG参考構成](scc-sbc-environment-references.md)を参照する。
参考資料への掲載とFeatureの正式採用・実装進捗は分けて管理する。

## 基準状態

固定 `char`（8-bit）/ `int`（16-bit）の C Subset と内部 TS ABI は完了している。bundled runtime
は CP/M、MSX BIOS、raw を `lite` / `full` profile で提供する。以下はこの完了判定を取り替える
ものではなく、その後の拡張計画である。

- 既定の `ts-internal` stack-frame ABI は維持する。これはリエントラントで、再帰と callback を支援する。
- platform 非依存 library code を CRT および platform I/O から分離する。
- header、runtime、配布 artifact、source-path CP/M 実行証跡を同じ変更で追加する。宣言だけでは
  対応済み feature と見なさない。
- 固定 8/16-bit data model を暗黙に広げない。新しい number type と ABI は明示的な opt-in profile とする。

## 作業ストリームと依存関係

```mermaid
flowchart TD
  Profile["T12: Target profile"] --> ISA["CPU / AS1 / OF1"]
  Profile --> OS["T7-T11: 機種・OS"]
  Profile --> Backend["DB5: 共通debug backend"]
  Repro["T14 / T6: 再現環境・corpus"] --> CI["T1: 実行CI"]
  Backend --> UI["DB3 / T13: 操作・起動"]
  Backend --> MSX["基本経路: MSX / openMSX"]
  Backend --> Z80["基本経路: 内蔵Z80エミュレーター"]
  Backend -.-> RSP["将来候補 DB6: GDB RSP"]
  Backend -.-> Probe["参考構成 DB4: JTAG実機"]
  Audit["DB1: 実行core監査"] --> Count["DB2: 命令数集計"]
  Audit --> Timing["DB1: cycleモデル"]
  Timing --> Cycles["DB2: cycle集計"]
  DebugInfo["A8: 型・位置・frame情報"] --> CView["T5: C-level debug"]
```

矢印は主要な設計依存を示す。T12/DB5の完成まで全機能を止めるのではなく、既存Z80/CP/M上の
L3、診断監査、corpus整備、命令数の計測は独立して進められる。
R0/A1.1/H1/N1/F1/A6/L1/T2/T3/C1/A4の完了履歴は後半に残す。

## 全体 Feature List

この一覧は「ISO C 全体を無条件に実装する」backlog ではない。各項目は採用時に C Subset matrix、
binary ABI、runtime guide、実行証跡までを同時に更新する。状態の意味は次のとおり。

| 状態 | 意味 |
| --- | --- |
| `完了` | 現行の fixed 8/16-bit scope で実装・文書化・実行検証済み |
| `候補` | 実装価値はあるが、採否または contract の決定が必要 |
| `設計済み` | 採用と contract/task 分解を完了。delivery slice の実装・検証は未完了 |
| `進行中` | 採用済みで、一部 delivery slice の実装・検証が完了 |
| `保留` | 依存する feature / platform contract の後に検討する |
| `対象外` | 現行 product scope では採用しない。必要になれば独立 proposal とする |

### 1. 言語フロントエンドと型モデル

| ID | Feature | 状態 | 主な依存 / 判断 |
| --- | --- | --- | --- |
| C0 | fixed `char` / `int`、pointer、aggregate、fixed array、function pointer、preprocessor subset | 完了 | 現行 C Subset の正本 |
| C1 | 完全な signedness / integer conversion rule | 完了: 100%（4/4 slice） | [C1 design](scc-integer-design.md)。Slice 1の型・設定・搬送、Slice 2の整数演算・promotion/UAC・変換・一度評価を両ABIで検証済み。[演算監査](scc-integer-slice2-audit.md)。Slice 3のfloat・size_t・variadic・library連携も完了。[連携監査](scc-integer-slice3-audit.md)。Slice 4のCP/M/raw・MSX RAM/ROM・numeric全8選択・配布総合検証も完了。[platform監査](scc-integer-slice4-audit.md) |
| C2 | `long` / `unsigned long` | 候補 | 32-bit arithmetic helper、layout、format、ABI が必要 |
| C3 | IEEE binary32 `float` | 完了: 100% | F1 Slice 1/2/3/4完了。optional型・演算・比較・整数変換・文字列変換、両TS ABI |
| C4 | `double` | 保留 | binary32 の code size / ABI 実績後に別判断 |
| C5 | VLA | 保留 | dynamic stack と frame ABI の設計を要する |
| C6 | bit-field / flexible array member | 候補 | layout contract と object model を先に定義する |
| C7 | aggregate lvalue の一般値化 | 保留 | 現在の producer/consumer model を拡張するか判断 |
| C8 | variadic macro、pragma、line-control、system header discovery | 候補 | preprocessor を hosted C へ近づけるか判断 |
| C9 | `_Static_assert`、`inline`、C99/C11 extension | 対象外 | C89-oriented fixed ABI の外。必要時は個別 proposal |

### 2. ABI と低水準コード生成

| ID | Feature | 状態 | 主な依存 / 判断 |
| --- | --- | --- | --- |
| A0 | `ts-internal` stack-frame ABI | 完了 | 再帰、callback、aggregate、internal variadic を含む |
| A1 | `ts-static-frame` 非リエントラント ABI | A1.1限定MVP完了: 100%（3/3 slice） | [A1.1 design](scc-ts-static-frame-abi-design.md)。単一TU内のscalar/pointer direct call、static frame、CLI/project設定、ABI混在検出を実装・検証済み。A1.2以降のaggregate call、callback/indirect call、cross-module direct callは別scope |
| A2 | `ts-isr` interrupt ABI | 保留 | register save、nesting、runtime call policy、target interrupt model |
| A3 | `ts-naked` ABI | 候補 | prologue/epilogue 無しの assembly boundary を定義する |
| A4 | Small-C external object / assembler interoperability | 完了: 100%（4/4 slice） | 固定profile `z80scc-096-sp-v1`。[A4 design](scc-external-interop-design.md)、[Slice 4監査](scc-external-slice4-audit.md)。typed bridge/data/callback、CLI/project・archive・複数TU、CP/M/raw/MSX・numeric選択・通常/縮小配布・VSIXを検証。Small-C一般はP |
| A5 | SDCC `__sdcccall(0)` profile | 保留 | argument / return / aggregate rule と interop toolchain が必要 |
| A6 | register preserved / clobbered contract | 完了: 100% | [A6/L1 design](scc-search-design.md)。通常TS Cのcaller-clobbered/SP契約。external object / ISRは別scope |
| A7 | banked-memory / far pointer ABI | 保留 | 対象機種と linker memory model を先に選ぶ |
| A8 | debug ABI（function name、stack trace、C source location） | 候補 | debug symbol format と CLI/debugger integration を決める |

### 3. Runtime、library、memory model

| ID | Feature | 状態 | 主な依存 / 判断 |
| --- | --- | --- | --- |
| R0 | runtime source / artifact repository organization | 完了 | platform / legacy / lib / include と manifest に整理済み |
| H1 | configured arena と `malloc` / `free` / `calloc` / `realloc` | 完了 | 3/3 slice（100%）。CP/M/raw、openMSX、tarball clean-install で検証 |
| H2 | custom heap diagnostics / statistics | 保留 | H1 の allocator と opt-in debug 検査を基礎とする |
| L1 | `qsort` / `bsearch` | 完了: 100% | [A6/L1 design](scc-search-design.md)。full、ts-internal callback、heap不要、size_t signed16範囲。static-frame callbackは対象外 |
| L2 | `strerror` / minimal `errno` / panic hook | 候補 | global / profile-local / 未提供の error model を決める |
| L3 | `printf` / `sprintf` の width、precision、integer length | 候補 | code size 上限と integer width policy を決める |
| L4 | `scanf` family | 保留 | stream / input error / conversion contract が必要 |
| L5 | file / stream I/O | 保留 | CP/M BDOS、MSX BIOS、raw の共通 abstraction が必要 |
| L6 | locale、multibyte / wide character | 対象外 | fixed ASCII runtime の scope 外 |
| L7 | `setjmp` / `longjmp`、signal、time、environment | 対象外 | target startup / OS contract が未定義 |
| L8 | OS / monitor service wrapper | 候補 | CP/M BDOS、MSX BIOS/DOS、MZ/S-OSの採用APIをtarget別に定義。portable streamはL5で設計 |

### 4. 数値機能

| ID | Feature | 状態 | 主な依存 / 判断 |
| --- | --- | --- | --- |
| N1 | optional fixed point / BCD library type | 完了: 100% | Slice 1/2/3/4 完了。全数値 API、両 ABI、3 platform、縮小配布を検証済み |
| N2 | BCD decimal library type | N1 へ統合 | 独立 opt-in module として N1 Slice 1/3/4 で実装・検証する |
| F1 | IEEE-754 binary32 `float` | 完了: 100% | [F1 design](scc-float-design.md)。型・搬送・演算・比較・整数変換・文字列/利用例・platform総合検証完了（4/4） |
| F2 | float formatting / parsing、`%f` | 一部実装済み | 専用buffer API（F2.1）はF1 Slice 3で完了。`%f` はdouble/promotion契約後まで保留 |
| F3 | `math.h` elementary functions | 保留 | F1 と numerical accuracy policy 後 |

### 5. Target、toolchain、開発体験

| ID | Feature | 状態 | 主な依存 / 判断 |
| --- | --- | --- | --- |
| T0 | CP/M、MSX BIOS、raw runtime | 完了 | lite / full profile と MSX exit mode |
| T1 | platform実行・互換性テストのCI化 | 候補 | openMSXを起点にCPU別opcode、OS別実行、実物外部toolとの相互運用を自動確認。runner・実行環境・固定corpusを整備 |
| T2 | target memory / stack / heap size configuration | 完了: 100% | T2/T3 共通3/3 slice。16-bit flat配置、予約・重複/範囲検査、ROM DATA、memory report |
| T3 | target startup customization（entry、BSS、data copy、stack reservation） | 完了: 100% | TS両ABI、entry/heap、MSX16/32KiB cartridge/caller復元、配布consumer実行済み |
| T4 | compiler / assembler / linker診断の整備 | 候補 | warning level / `-Werror`、診断categoryと安定したIDを定義。型変換、未対応命令、ABI不一致、memory配置の診断をCLI・editorへ接続 |
| T5 | C source map と debugger C-level view | 保留 | A8 と debug file format が必要 |
| T6 | example program / compatibility corpus | 候補 | CP/Mの小規模programを起点に、CPU・OS・言語・外部形式ごとの固定入力・独立した期待値・実行例を整備。T1へ接続 |
| T7 | SHARP MZ系 target / runtime | 候補 | 最初の対象機種・monitor環境を選定。T2/T3を基礎にmemory配置、CRT、console I/O、文字コード、実行形式と検証環境を定義 |
| T8 | CP/M 3 target / runtime | 候補 | 対象version・機種・memory構成を固定。既存CP/M runtimeの再利用範囲とOS固有API、起動・終了、実行形式を検証 |
| T9 | MSX-DOS 1 target / runtime | 候補 | 対象環境とOS APIを固定し、DOS向けCRT、console I/O、引数・終了処理、memory配置、CLI/project設定を定義 |
| T10 | MSX-DOS 2 target / runtime | 候補 | DOS 1との共通層とDOS 2固有機能を整理し、必要versionの検査、OS API・error model、独立した実行検証を定義 |
| T11 | S-OS target / runtime | 候補 | 対象版・機種・参照仕様を固定し、OS呼出し、CRT、console I/O、文字コード、memory配置と実行形式を定義 |
| T12 | Target profileの共通化と組合せ検査 | 候補 | CPU・機種・OS・構文・object形式・ABIの対応関係を定義。CLI/projectで共有し、未対応の組合せを早期診断 |
| T13 | build / run / debugの共通入口 | 進行中（基本ASM debug MVP） | [DB3/DB5/T13設計](../../../docs/spec/dual-debug-design.md)。2/3 Slice（66.7%）。内蔵CLI/DAPと製品openMSX adapterまで完了、project・両backend/editor統合はSlice 3。実機・他OS等の拡張は後続候補 |
| T14 | toolchain / 実行環境の再現性 | 候補 | compiler、emulator、OS / monitor imageのversion・hash・取得/構築手順を記録。reference環境の再構築と成果物の照合を検証 |
| T15 | リソース使用量の可視化 | 候補 | 既存memory reportを拡張し、module別code/data/BSS、空きRAM、stack/heap使用量、budget超過を表示。静的値・推定値・実測値を区別 |

#### T7 — MZ系サポートの候補範囲

最初に対象機種とmonitor環境を1構成へ固定し、その後に機種別profileを追加する。

- 起動・終了、DATA/BSS初期化、stack/heap予約とmonitorへの復帰を定義する。
- console入出力、改行・制御文字、機種別文字コード変換をplatform層へ実装する。
- load/entry addressと実行ファイル形式、CLI/projectのtarget選択を接続する。
- 共通runtime・optional numeric moduleとの連携を確認し、emulatorまたは実機で実行する。検証した機種・構成を対応範囲として記録する。

#### T8～T11 — OS別runtimeの候補範囲

CP/M 3、MSX-DOS 1、MSX-DOS 2、S-OSを独立したtarget / runtime候補として管理する。
既存のCP/M・MSX BIOS・rawの検証結果と、新規OSでの検証結果を個別に記録する。

- 対象OS version・機種・CPU・実行形式とload/entry addressを固定する。
- OS予約領域、使用可能RAM、stack/heap、DATA/BSS初期化、起動とOSへの復帰を定義する。
- console入出力、文字コード、command-line引数、終了status、error modelの対応範囲を決める。
- file I/OはL5の共通stream設計とL8のOS固有service wrapperを整理し、OSごとに採用APIを定義する。
- CLI/projectのOS選択、header・CRT・library artifactの配布、サンプルとclean-install consumerを接続する。
- emulatorまたは実機で両整数モデル・対応ABI・numeric選択を検証する。MSX-DOS 1 / 2は共通機能とversion固有機能を別々に確認する。

### 6. 複数言語フロントエンド

ここでの多言語は、C以外のプログラミング言語を扱うcompiler frontendの追加を指す。

| ID | Feature | 状態 | 主な依存 / 判断 |
| --- | --- | --- | --- |
| ML1 | C以外のプログラミング言語への対応 | 候補 | 対象言語と最小subsetを選定。共通IR / ASM / RELの統合層、型・memory model、ABI、言語固有runtimeを設計 |

#### ML1 — 採用時に決める範囲

- 実際に動かしたいprogramを基準に最初の言語を選び、構文・型・制御構造の最小subsetを固定する。
- 既存assembler/linker・target設定・runtimeの再利用範囲と、frontendを接続する層を決める。
- 値の表現、memoryの所有・寿命、error model、Cとの関数・data連携に必要なABI契約を定義する。
- CLI/projectの言語選択、診断・source位置情報、実行サンプル、配布consumerを同じmilestoneに含める。

ML1の進捗は言語ごとの採用subsetと検証範囲で管理し、既存C Subsetの完了率とは別に扱う。

### 7. CPU / ISA、assembler構文、object形式の互換性

| ID | Feature | 状態 | 主な依存 / 判断 |
| --- | --- | --- | --- |
| CPU1 | Z180サポート | 候補 | CPU profile、命令・operand・encoding、診断、disassembler/debugger、compiler/runtimeの対応範囲を定義 |
| CPU2 | R800サポート | 候補 | CPU profileと参照仕様を固定し、命令・encoding・実行上の差異、MSX targetとの接続を検証 |
| CPU3 | R90サポート | 候補（仕様要確認） | 指定名で仮登録。正式名称・対象製品・参照ISA仕様を確認してから範囲を決定 |
| CPU4 | R900サポート | 候補（仕様要確認） | 指定名で仮登録。正式名称・対象製品・参照ISA仕様を確認してから範囲を決定 |
| AS1 | Intel 8080ニーモニック / ソース形式 | 候補 | Intel形式の命令・operand・directiveを定義。CPU選択と構文選択を分け、CLI/project・LSP・診断へ接続 |
| AS2 | listing / 逆アセンブル / symbol情報の整備 | 候補 | 既存機能を監査し、source・展開macro・address・生成byteの対応とsymbol / relocation情報を出力。CPU別表示と互換性調査へ接続 |
| OF1 | M80 / L80バイナリ形式との相互運用 | 候補 | 外部object / REL・library形式と対応tool versionを固定し、reader/writer、再配置、symbol解決、library抽出を設計 |

#### CPU拡張の採用範囲

- 各CPUの正式仕様と対応命令表を固定し、共通命令・追加命令・非対応命令をprofile別に検査する。
- assemblerの受理・encoding、disassembler/debuggerの解釈、compilerの命令選択、runtime最適化を別々に進捗管理する。
- CLI/projectでCPUと構文を明示選択できるようにし、opcodeの独立vectorと対応環境での実行を検証する。
- R90 / R900は名称・仕様の確認を設計開始条件とする。

#### AS1 / OF1の互換性と検証

AS1の「Intel形式」は8080ニーモニックとassemblerソース構文を対象とする。
対応する命令・数値表記・symbol規則・directiveと、8080向けcompiler code generationの採否を設計時に決める。

OF1はM80 / L80の実物生成物と読み込み結果を基準にする。既存のmz80独自REL/archiveとは別のformatとして識別する。
import / exportの対応方向を段階ごとに固定し、再配置、public / external symbol、複数module、library抽出、
不正・未対応recordの診断を検証する。実物toolとの相互link、実行結果、固定fixtureと配布consumerを完了条件に含める。
既存のM80系ソース構文の受理範囲と、バイナリ形式の互換性は別に管理する。

### 8. エミュレーター、デバッガ、プロファイラー、実機接続

| ID | Feature | 状態 | 主な依存 / 判断 |
| --- | --- | --- | --- |
| DB1 | デバッグ用エミュレーターの改善 | 候補 | CPU実行・flags・割込み・timingの精度、device / memory map、再現可能な実行とsnapshot / trace、実行性能を整備 |
| DB2 | プロファイラーサポート | 候補 | address / symbol / source別の実行回数・cycle、関数のinclusive / exclusive集計、call graph、memory / I/Oアクセスとstack high-waterを計測・表示・export |
| DB3 | デバッガ機能拡張 | 進行中（基本ASM debug MVP） | [共通設計](../../../docs/spec/dual-debug-design.md)。2/3 Slice（66.7%）。内蔵CLI/DAPとopenMSXの基本操作・停止通知・実物回帰を完了。条件/watchpoint・変数編集・C-level等は後続候補 |
| DB4 | JTAG経由の実機デバッグ | 候補（将来検討・参考構成） | SBC＋FPGA Z80を参考構成として保存。採用時にcore・board・probe等を選定し、停止・step・register/memory・転送を検証。基本debug経路の前提にしない |
| DB5 | 共通debug backend / capability契約 | 進行中（基本ASM debug MVP） | [共通設計](../../../docs/spec/dual-debug-design.md)。2/3 Slice（66.7%）。公開backend型・内蔵RPCとopenMSX XML/Windows helper・切断/timeout・所有process回収まで完了。remote monitor/JTAGは後続候補 |
| DB6 | GDB互換デバッガプローブ / RSP接続 | 候補 | GDB Remote Serial Protocolを接続契約とし、probe firmware / host server・既存GDB互換probeとの接続を設計。CPU architecture、register記述、debug情報と実物GDBでの相互運用を検証 |

#### DB1～DB3 — 実行・計測・表示の範囲

既存のdebug core、breakpoint / watchpoint、step処理、RPC/DAPとsource mapを基礎に、実装済み・拡張・未対応を監査する。

- CPU profile別に命令・flags・割込み・cycleを独立vectorで照合し、deviceやOSを含む実行は別のintegration testで確認する。
- snapshot、実行trace、記録/再生、reverse stepの採否と範囲を設計する。memory / I/Oの副作用と外部入力を含む再現条件を定義する。
- profilerは有効/無効を選択できるようにし、計測の負荷・buffer上限・overflow時の扱いとreset / export方式を定義する。
- cycleの計算モデルと実時間を区別し、CPU/device別の精度を記録する。再帰・割込み・bank切替を含む集計方法を設計する。
- source / symbolと結び付くhotspot表示、call graph、stack使用量をCLI / editorで確認できるようにする。C-level表示はA8/T5、他言語はML1のdebug情報へ接続する。
- backendごとのbreakpoint数、watchpoint、step、変数編集などの可否を公開し、対応機能だけをUIで選択可能にする。

#### DB4 / DB5 — JTAG targetと接続方式の選定

SBC＋FPGA上のZ80互換core＋debug bridgeは **将来検討用の参考構成** として記録する。
基本のMSX/openMSX・内蔵Z80 emulatorでのdebug改善を先に検討し、JTAG対応は採用時に独立したmilestoneとする。
採用する場合のboard/coreの選定と実機gateは[SBC向け実行環境・JTAG参考構成](scc-sbc-environment-references.md)に整理する。
board・FPGA・CPU core・probeは未選定で、HDL変更の可否、debug信号へのアクセス、host toolと検証環境の再現性を基準に選ぶ。
例えば[Virtual JTAGの公式資料](https://docs.altera.com/r/docs/683705/20.3/virtual-jtag-ip-core-user-guide/applications-of-the-virtual-jtag-ip-core)は、FPGA内部logicへのアクセスとcustom debug IPの構築方法を示している。

- JTAGのscan/transportとCPUのdebug制御を分けて設計し、core側に必要な停止・step・register公開・memoryアクセスの仕組みを定義する。
- FPGAへの書込み経路と、動作中CPUをdebugする経路の対応範囲を個別に確認する。
- 既存Z80実機はremote monitorまたは外付けdebug bridgeを別候補とし、CPUのdebug port有無、状態取得・停止方法を機種ごとに調査する。
- host側は共通debug backendからadapterへ接続し、probe固有API、既存debug server、独自bridgeのどれを使うか選定する。
- target identity、reset・再接続、image転送、register / memory read-write、halt/resume/step、breakpointと停止理由を実機で照合する。
- 同じtest programをemulatorと実機で動かして比較し、共通APIの模擬testと実機の成功結果を別々に記録する。

#### DB6 — GDB互換プローブとRSPの範囲

[GDB Remote Protocol](https://www.sourceware.org/gdb/current/onlinedocs/gdb.html/Remote-Debugging.html)を基準に、接続方向と最小対応packetを固定する。

- GDBから本toolchainのemulator / 実機backendを操作するRSP server / stubと、既存GDB互換probe / serverへ接続するbackend adapterを段階ごとに設計する。
- TCP / serial等のhost接続、probe firmwareとhost serverの分担、JTAG / remote monitor側への接続を定義する。RSPとtarget側の物理接続は別の層として管理する。
- register / memory read-write、continue / step / interrupt、breakpoint / watchpoint、停止通知、detach・再接続と、packet境界・checksum・再送・timeoutを検証する。
- `qSupported`等による機能照合と[target description](https://www.sourceware.org/gdb/current/onlinedocs/gdb.html/Target-Descriptions.html)を設計し、register順序・幅・endianness、address空間、非対応機能の応答を固定する。
- 対象CPUを扱えるGDB build / versionとprobe / firmwareを選定する。RSP接続、命令level操作、symbol表示、C / 他言語のsource-level debugを別々の完了gateとし、A8/T5/ML1と必要なsymbol / debug形式を定義する。
- 実物GDBによる接続・操作、既存probe / serverとの相互運用、emulatorと実機での同一programの実行を照合する。profileごとの対応packet・CPU・接続方式を公開する。

#### 共通基盤の依存関係

基本の2経路はMSX/openMSXと内蔵Z80 emulatorである。DB1の実行基盤、DB3の操作、A8/T5のsource情報、
DB2の計測を段階的に改善し、T12/DB5で必要な共通契約を整理する。
DB6のGDB RSPとDB4のJTAG実機接続は後続候補であり、通常のDAP/editor debugの必須条件にしない。
T13は共通の起動・接続入口、T14は再現環境、T1/T6は継続検証、T15とAS2は使用量・生成コードの可視化を担う。
各候補は採用時にGoal・subset・完了条件を詳細化し、既存debug機能やcompilerの完了率と独立して進捗管理する。

### 選定ルール

次に実装する feature は、以下を満たすものから選ぶ。

1. **利用目的**: 実際に作りたい program を一つ以上直接可能にする。
2. **境界の明確さ**: ABI、memory、error、platform 依存が文書で閉じている。
3. **検証可能性**: source-pathの実行testとartifact testを同じchangeに追加でき、対象環境の検証範囲を固定できる。
4. **段階性**: 既定 `ts-internal` と current runtime を壊さず opt-in で導入できる。

### 完了milestoneの提供履歴

以下のtest件数は各milestone完了時の記録であり、今回の計画更新で再実行した結果ではない。

R0、A1.1 限定 MVP、H1、N1 の完了後、T2/T3 を一つの milestone として採用した。
詳細は [target/startup design](scc-target-startup-design.md)。3 slice は配置検査、startup/設定接続、
platform/配布総合検証で、3/3 slice（100%）を完了した。core 85 / C compiler 1072 / CLI 14 tests、
openMSX 8構成、縮小配布4構成、通常配布 check:pack が成功。
対象は16-bit flat配置とprimary-slot cartridgeで、expanded-slotや動的stack guard等は別scope。
次は F1 を採用した。[F1 design](scc-float-design.md) で optional binary32、両TS ABI、
double/varargs の診断境界、専用文字列変換、4 delivery slice を定義した。
Slice 1/2/3の型・搬送・設定・四則演算・比較・整数変換・文字列変換は完了し、実装は4/4（100%）。
独立IEEE/decimal oracle、両ABI CP/M、CLI/project、8配布構成を検証した。
3元連立方程式の解表示・partial pivoting・残差・特異行列サンプルを提供する。
Slice 4のraw/MSX RAM・ROM、startup、配布・全体回帰を完了した。
A6/L1はその後の共通3 sliceとして実装した。caller-clobbered契約、qsort/bsearch、CP/M/rawのcallback・再入・packed要素と配布consumerを検証した。
C1の詳細設計を採用した。型・搬送・設定、演算・変換、float/library/ABI、platform/配布の4 sliceで進める。
Slice 1の型・storage、Slice 2の演算・変換、Slice 3のfloat/library/ABI、Slice 4のplatform・numeric選択・配布総合検証を完了し、C1は4/4（100%）。既定legacy16と対象外を維持する。
その後A4を採用し、[A4 design](scc-external-interop-design.md)で参照ABI、Goal、16タスクと4 delivery Sliceを設計した。
Slice 1の参照固定・helper/ASM import基盤を完了した。signed char helperをprivateに分離し、間接callの現在位置式を再配置可能にした。
Slice 2のtyped import/export、data共有、同期callbackの再入、static-frame outboundと禁止経路も完了した。
Slice 3のCLI/project・native archive・複数TU統合と、抽出memberのmetadata/ABI/型契約検査も完了した。
実物binaryとsource rebuildの双方で3経路・両整数モデル・2 originの各12 CP/M実行を確認した。
Slice 4でraw/MSX・numeric全選択・通常/縮小配布・VSIX、サイズ/stack計測と総合回帰を完了し、A4は4/4（100%）。
固定profile以外のSmall-C一般、外部float/variadic/aggregate ABI等は対象外を維持する。

## R0 — Runtime のリポジトリ再編成

### 目的

公開 CLI option や出力 ABI を変えずに、source、header、platform CRT、共通 library、生成 artifact を
それぞれ独立して理解できる構造にする。

### タスク

- [x] `src/scc/runtime` を `platform/`、`legacy/`、`lib/`、`include/`、生成 `artifacts/` の入出力という
  論理的な source group に分割する。
- [x] library member を `lib/stdlib.scc.asm`、`lib/string.scc.asm`、`lib/ctype.scc.asm`、
  `lib/stdio.scc.asm` の focused module へ移す。
- [x] artifact build script に明示的な member manifest を持たせ、archive 順序を再現可能にする。
- [x] `cpmcrt` / `cpmlibc` compatibility alias と、structured な `cpm`、`msx-bios`、`raw` selection を維持する。
- [x] source-to-artifact の所有関係と local test command を architecture / contributor 文書へ追加する。

`platform/` は structured runtime の CRT / platform I/O source、`legacy/` は external-SCC 互換 alias、
`lib/` は platform 共通 library source を置く。`tools/copy-runtime.js` は `dist/scc/runtime` を再作成するため、
source 移動後に旧 asset path が package に残らない。

### 受入条件

- 可能な場合は byte-identical artifact、それ以外では export symbol と CP/M 実行挙動が同一である。
- 既存の 3 platform、2 profile、MSX の両 exit mode を引き続き解決できる。
- package 全 test、typecheck、build、`git diff --check` が通る。

## A1 — ABI profile

### A1.1 `ts-static-frame`（非リエントラント ABI）

状態: **A1.1 限定 MVP は 3/3 slice 完了、進捗 100%**（2026-11-16）。
CLI `--ts-abi static-frame`、project `cc.tsAbi`、version 付き entry symbol と REL/archive ABI 混在検出を提供する。
詳細な採用範囲と制限は [A1.1 design](scc-ts-static-frame-abi-design.md) を参照する。

- [x] Core ABI slice: scalar/object-pointer 固定 BSS frame、direct call、runtime bridge、再帰などの拒否診断と CP/M 実行。
- [x] Public integration slice: CLI、YAML config、backend/profile validation、複数 C translation unit 拒否、REL/archive ABI mismatch 検出。
- [x] Completion slice: 仕様・制限・RAM/stack 使用の文書化、生成 artifact 更新、回帰検証。

検証結果: C compiler 16 suites / 935 tests、CLI/project 関連 3 suites / 10 tests が成功。
型検査、core/C compiler/CLI build、package boundary、55 Markdown の local link、差分検査も成功。
この完了率は A1.1 の scalar/pointer direct-call MVP が母数であり、aggregate、callback、ISR、
cross-module static-frame call、frame overlay は含めない。A1 全体の完了を意味しない。

再帰よりも速度と RAM 使用量の予測可能性を優先する小規模 memory target 向けに、opt-in ABI を提供する。

- argument と local slot を call stack ではなく、function ごとの fixed frame に配置する。
- 直接/間接 recursion を診断し、caller が排他を提供しないかぎり interrupt から呼び出せないことを文書化する。
- aggregate の値渡し/戻り値、一時領域、variadic policy を明示的に定義する。未定義部分を
  `ts-internal` から偶然継承してはならない。
- 生成済み bridge stub がない ABI profile の混在は linker/compiler diagnostic にする。

### A1.2～A1.4 — 限定MVP後の拡張（未着手）

番号は[A1.1 design](scc-ts-static-frame-abi-design.md)のfollow-upと統一する。
A1.2はaggregate parameter/return、A1.3はcallback/indirect call、A1.4はcross-module direct call。
ISRはA2、nakedはA3として別管理する。

### A2 / A3 — `ts-isr` と `ts-naked`

- `ts-isr`: 保存register setと割込み種別に応じた復帰命令を規定する。既定ではunsafe runtime callを禁止し、
  nesting policyを明記する。具体的な割込みmodeと機種の選定はA2の設計課題である。
- `ts-naked`: compiler prologue / epilogue を出さない。文書化された assembly boundary だけを提供し、
  ABI 保存は user の責任とする。

### 受入条件

- CP/M test で通常 call、aggregate call、禁止された recursion、ABI mismatch diagnostic を覆う。
- ISR / naked の assembly-shape test で正確な prologue / epilogue contract を検証する。
- 各 profile に version 付き ABI 文書と interoperability matrix がある。

## H1 — Heap 基盤

状態: Slice 1/2/3 完了、3/3 delivery slice（100%）。
4 allocation API、arena 初期化、split/coalesce、void pointer、header/archive、A1.1 bridge、
heap_check/debug/fail-fast、両 ABI の CP/M 実行を実装済み。
raw 両 ABI、openMSX の heap 両 ABI × halt/return、tarball clean-install の heap 実行も検証済み。
最終結果は C compiler 970 tests、CLI/project 関連 10 tests、MSX smoke 計 8 variant、check:pack が成功。
詳細は [H1 Heap design](scc-heap-design.md)。
初回はapplication提供arenaをC APIで初期化した。現在はT2/T3の予約heapとstartupの`initHeap`にも対応する。
H2に残るのは追加の統計・診断hookであり、allocatorや既存debug検査の再実装ではない。
3 slice は使用可能な allocator、4 API/debug contract、platform/配布検証のまとまりで実装する。

### 目的

platform OS allocator を仮定せず、`full` runtime に opt-in かつ deterministic な heap を追加する。

### タスク

- target が供給する arena（`base`、`size`）と、その選択用の optional linker / CLI 設定を定義する。
  `lite` は allocation-free のままとする。
- `malloc`、`free`、`calloc`、`realloc` を実装し、alignment、zero-size allocation、失敗時の `NULL`、
  double-free policy、fragmentation 挙動を定義する。
- 最初は小さな coalescing free-list allocator を採用する。debug 検査は runtime flag で opt-in とし、
  custom diagnostics / statistics hook は H2 で扱う。
- interrupt context から allocation しないことを保証し、`ts-static-frame` / `ts-isr` との関係を文書化する。

### 受入条件

- CP/M source-path test が allocation、reuse、coalescing、`calloc` の zeroing、`realloc` の
  preservation / failure、exhaustion を覆う。
- raw runtime test が hard-coded I/O や platform address なしに、設定済み arena を使うことを証明する。
- debug 有効時は heap corruption と double-free が deterministic fail-fast になり、release policy が
  文書化されている。

## L1 — C library 拡張

L1のqsort/bsearchは[A6/L1 design](scc-search-design.md)の範囲で完了。
以下の追加候補はL2/L3/L5/L8として管理し、L1の完了率へ加算しない。

### 範囲

対象は明示的に文書化された C89 指向 fixed-ABI library であり、hosted ISO C environment 全体を実装済みと
主張するものではない。

### 計画する増分

- `<stdlib.h>`: `qsort`、`bsearch`、H1 の heap API。search/sort は heap を必須としない。
  comparator ABI は実装前に定義する。
- `<string.h>`: `strerror` は error model 決定後にだけ追加する。locale を別途承認しないかぎり、既存の
  ASCII / no-locale 境界を維持する。
- `<stdio.h>`: code-size cost を受容できる場合に限り、float を必要としない format parsing 改良（`width`、
  `precision`、integer length policy）を先に追加する。file / stream I/O は platform-service project として分離する。
- error model: `errno` を global、ABI-profile-local、未提供のいずれにするか決め、diagnostic text に依存しない
  最小 `assert` / panic hook を提供する。
- platform-service adapter: portable C stream と偽装せず、CP/M BDOS と MSX BIOS wrapper を `<mz80.h>` API として追加できる。

### 明示的に延期するもの

`locale`、multibyte / wide character、process environment、signal、time、`setjmp`、hosted file stream は別
proposal のままとする。これらを fixed-ABI library scope の未完了として進捗に数えない。

### 受入条件

- 追加する各 function に header、archive member、linker extraction test、CP/M source-path execution test がある。
- library profile と未対応 corner case を、同じ変更で `scc-runtime-guide.md` に追加する。

## N1 — 数値基盤: fixed point と BCD

状態: Slice 1/2/3/4 完了、4/4 delivery slice（100%、slice 等分。2026-11-18）。
詳細は [N1 optional numeric design](scc-numeric-design.md)。
fixed と BCD は独立 opt-in feature / header / archive とし、full にも既定では含めない。
MZ80_NUMERIC_MODULES で不要 module の source/header/archive 自体を除外できる。
Q8.8/Q16.16 と、16桁・小数4桁の固定 scale BCD の object layout、整数 constructor を実装済み。
4 selection × lite/full × 両 ABI の CP/M 実行、境界 byte vector、CLI/YAML、縮小 prepack 4構成を検証済み。
fixed の to_int・四則演算・比較・strict parse / exact format を実装し、BigInt vector を両 ABI の CP/M で検証済み。
BCD の同9 API family も実装し、16桁・小数4桁、負のゼロ正規化、不正 nibble、precision、alias / 出力保持を検証済み。
共有可変領域・heap なし、最大追加 stack は fixed 87 / BCD 110 bytes。
CP/M/raw 32構成、openMSX 32構成、縮小 tarball 4構成の clean-install 全 API 実行と、未選択 source が存在しない再buildを検証済み。
既存 runtime/heap の openMSX 8構成も成功。Cコンパイラ21 suites / 1062 tests、CLI 11 tests、
root build、通常配布 check:pack（全数値 API / heap / CLI / DAP clean-install）を通過済み。
外側 caller を除く stack 上限と code/tarball size snapshot は詳細設計に記録する。
指数を持つ BCD floating point と IEEE float は別 scope として扱う。
4 slice は optional 基盤、fixed 実用化、BCD 実用化、platform/配布総合検証の単位で進める。

### 目的

C scalar type system を変更する前に、有用な十進算術と小数算術を提供する。

- signed `q8_8`、`q16_16` などの opt-in library type を追加し、saturation / overflow と rounding rule を明示する。
- BCD は C `float` ではなく十進 library type / API として扱う。packed / unpacked representation、precision、
  sign、conversion、arithmetic helper ABI を定義する。
- compiler type extension を意図的に承認するまで、これらの値は aggregate または named library type とする。

### 受入条件

- deterministic CP/M vector が negative value、overflow、rounding、decimal conversion を覆う。
- host reference implementation で cross-check vector を生成するが、test data は固定値として commit する。

## F1 — IEEE-754 互換浮動小数点

2026-11-24に採用・設計完了。詳細は [F1 design](scc-float-design.md)。
以下の判断ゲートは同文書で具体化した。Slice 1/2/3の型・搬送・設定・演算・比較・整数/文字列変換と利用例を実装・検証し、
実装進捗は4/4 delivery slice（100%）。設計の完了を実装済みとは数えない。

### 判断ゲート

実装前に初期 C floating profile を一つ選ぶ。推奨する最初の profile は software IEEE-754 binary32 `float`
である。`double` は ABI、code size、test cost を別途承認するまで未対応とする。BCD は IEEE の代替ではなく、N1 に残す。

### 必要な compiler 作業

- floating literal、declaration、conversion、usual arithmetic conversion、comparison、constant folding semantics を追加する。
- calling convention、return register / temporary slot、structure layout への影響、varargs promotion、全 ABI profile
  との相互作用を規定する。
- arithmetic / conversion operation を、NaN、infinity、signed zero、rounding、overflow、divide-by-zero の挙動を定義した
  software runtime へ lower する。
- numeric ABI が安定した後にだけ `printf` / `sprintf` を拡張する。最初の arithmetic milestone に `%f` format は含めない。

### マイルストーン

1. arithmetic なしで binary32 値を parse / store / pass / return する。
2. runtime helper による arithmetic と comparison。
3. integer conversion と deterministic constant folding。
4. 専用buffer APIのdecimal formatting / parsing（F2.1）とplatform/配布検証。
   `printf` の `%f` はdoubleとpromotion契約の別milestoneまで保留する。

### 受入条件

- CP/M execution test と host-generated IEEE edge-case vector がある。
- ABI test が nested call、aggregate field、function pointer、variadic promotion 境界を覆う。
- 各 intermediate milestone で、未対応の `double`、format、math-library function を公開 exclusion list に明記する。

## 今後の提供順序案

| 順序 | まとまり | deliveryの出口 |
| --- | --- | --- |
| 1 | DB1/DB3/T4/T6/T14の現状監査 | MSX/openMSXと内蔵Z80 emulatorでdebugしたいprogramを選び、既存操作・不足機能・再現手順を確認 |
| 2 | DB3/DB5/T13の2経路の操作・起動連携 | load/起動、停止、breakpoint、step、register/memory確認をCLI/DAP/editorから使う。backendごとの対応機能を実行確認 |
| 3 | A8/T5/AS2のsource debug | まずsource行とscalar変数・scopeを扱い、ASMとCのdebug情報を段階接続 |
| 4 | DB2/T15の計測・可視化 | 内蔵emulatorの命令数profilerと使用量から開始。openMSX側の取得可能な計測情報を調査し、cycle精度・traceは別gate |
| 共通基盤 | T12/T1と必要な診断・corpus | 既存設定の後方互換を保ち、2経路と追加targetのprofile/機能表・実行CIを整備 |
| 独立候補 | L3、T1とAS1/CPU1/CPU2/OF1 | 16-bit書式出力、実行CI、CPU/構文/object互換を利用目的に合わせて1構成ずつ追加 |
| 後続候補 | T7～T11/L5/L8、C2/ML1と保留中の型・ABI | BIOS/OS・言語の必要性が具体化した範囲を個別採用。console/startupと固有APIを分ける |
| 参考・将来候補 | DB4/DB6、SBC＋FPGA Z80 | JTAG/GDB互換probeは独立採用。board調査・HDL・実機検証は基本debug改善の前提にしない |

各候補の順序は基本の2経路で必要になる操作と利用programから選ぶ。必要条件が未解決の候補は調査結果を残し、
別の着手可能な項目を進める。新規採用時は詳細設計・未決事項の解消・delivery Sliceを確定する。

### 初期の提供順序（実施済み）

1. 現在の C Subset / internal-ABI 完了基準を独立して commit する。
2. semantic feature を変えない R0 を提供する。
3. 最初の新 ABI profile として A1.1（`ts-static-frame`）を提供する。
4. H1 のheap基盤を提供する。
5. すぐに有用な数値 program 向けに N1 fixed point / BCD を提供する。
6. binary32 profile と ABI contract 選択後に F1 を開始する。
7. A6の通常C呼出し契約を定義し、L1のcallback付き検索・ソートを提供する。

各提供の完了には source、生成 distribution artifact、文書、実行証跡が必要である。進捗率はその提供で受け入れた
task だけを母数とし、意図的に延期した hosted C facility を含めてはならない。
