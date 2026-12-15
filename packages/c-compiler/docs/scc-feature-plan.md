# SCC Feature Plan

更新日: 2026-12-15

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

```text
R0 Runtime のリポジトリ再編成
 |-- A1 ABI profile（static-frame、ISR、naked）
 |-- H1 Heap 基盤
 |-- A6 通常C呼出しのregister契約
 |     `-- L1 qsort / bsearch（callback、heap不要）
 `-- N1 数値基盤（fixed point / BCD）
        `-- F1 IEEE-754 binary32 C float
               `-- L2 書式 I/O と数値変換
```

`R0` を最初に置く。allocator と数値 module を増やす前に、source の所有範囲と artifact の構築
経路を明確にするためである。その gate 後は `A1`、`H1`、`N1` を独立して進められる。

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
| A1 | `ts-static-frame` 非リエントラント ABI | 候補 | [A1.1 design](scc-ts-static-frame-abi-design.md) で direct-call MVP と禁止範囲を定義 |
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
| L8 | CP/M BDOS / MSX BIOS service wrapper | 候補 | portable stream とは分離し、`<mz80.h>` API として設計する |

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
| T1 | openMSX smoke の CI 化 | 候補 | emulator / C-BIOS の利用可能な CI runner が必要 |
| T2 | target memory / stack / heap size configuration | 完了: 100% | T2/T3 共通3/3 slice。16-bit flat配置、予約・重複/範囲検査、ROM DATA、memory report |
| T3 | target startup customization（entry、BSS、data copy、stack reservation） | 完了: 100% | TS両ABI、entry/heap、MSX16/32KiB cartridge/caller復元、配布consumer実行済み |
| T4 | C compiler diagnostics の warning level / `-Werror` | 候補 | diagnostic category と CLI option を定義する |
| T5 | C source map と debugger C-level view | 保留 | A8 と debug file format が必要 |
| T6 | example program / compatibility corpus | 候補 | CP/M 実行可能な小規模 program を仕様例として固定する |

### 選定ルール

次に実装する feature は、以下を満たすものから選ぶ。

1. **利用目的**: 実際に作りたい program を一つ以上直接可能にする。
2. **境界の明確さ**: ABI、memory、error、platform 依存が文書で閉じている。
3. **検証可能性**: source-path CP/M runtime test と artifact test を同じ change に追加できる。
4. **段階性**: 既定 `ts-internal` と current runtime を壊さず opt-in で導入できる。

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
次のmilestoneはA4とし、[A4 design](scc-external-interop-design.md)で参照ABI、Goal、16タスクと4 delivery Sliceを設計した。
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

### A1.2 `ts-isr` と `ts-naked`

- `ts-isr`: 定義済み register set を保存し、`reti` を使う。既定では unsafe runtime call を禁止し、
  nesting policy を明記する。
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
初回は application 提供 arena を C API で初期化し、CLI/linker 自動配置は後続とする。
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

## 推奨する提供順序

1. 現在の C Subset / internal-ABI 完了基準を独立して commit する。
2. semantic feature を変えない R0 を提供する。
3. 最初の新 ABI profile として A1.1（`ts-static-frame`）を提供する。
4. H1 のheap基盤を提供する。
5. すぐに有用な数値 program 向けに N1 fixed point / BCD を提供する。
6. binary32 profile と ABI contract 選択後に F1 を開始する。
7. A6の通常C呼出し契約を定義し、L1のcallback付き検索・ソートを提供する。

各提供の完了には source、生成 distribution artifact、文書、実行証跡が必要である。進捗率はその提供で受け入れた
task だけを母数とし、意図的に延期した hosted C facility を含めてはならない。
