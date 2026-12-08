# F1 Optional binary32 float — Goal と詳細タスク

更新日: 2026-12-08
状態: Slice 1/2/3/4 完了（4/4 delivery slice、100%）。

型・搬送・設定・四則演算・比較・整数変換・文字列APIと3元連立方程式を利用できる。
基準 commit は `c79b9dc`（T2/T3 完了）。既存の固定8/16-bit Subset と N1 の完了判定は維持する。

## Slice 1 の利用と検証範囲

[float-transport.c](examples/float-transport.c) は両TS ABIでfloatをcopyし、格納サイズを表示する。

```text
mz80 cc float-transport.c float-transport.com --compiler ts --runtime-platform cpm --runtime-profile lite --runtime-feature float --com
```

static-frameでは `--ts-abi static-frame` を追加する。出力は `4 bytes` と改行。
数値1.25自体の文字列出力には下記Slice 3のAPIを使う。

実装済みの境界:

- f/F付きdecimal定数の直接nearest-even変換、signed zero・subnormalの格納。
- global/static/automatic、float配列・多次元配列、packed struct/union fieldの初期化とcopy。
  static-frameは既存のautomatic aggregate/array制限を維持する。
- 4-byte値渡し、引数の独立copy、mixed-width引数、caller-owned return temporary。
- 両ABIのnested call、後続引数の副作用に先行値が影響されないsnapshot、float parameterのaddress。
- internalの再帰・function pointer・別translation unit・fixed float + integer varargs。
- tagged symbolとABI混在診断、CLI/project設定、source-runtimeとprebuilt archive。
- float無効、double、unsuffixed literal、float varargs、va_arg(float)、未対応演算/変換の診断。

Slice 1完了時は演算・比較・実行時変換を診断していた。現在は下記Slice 2で対応済み。
NaN payload等のbit搬送は変更せず、binary演算で生成するNaNはcanonical quiet NaNへ正規化する。
Slice 1時点のheaderは ABI version / storage bytes のmacroのみだった。Slice 3でparse/formatを公開する。

2026-11-24の配布検証は8構成すべてでsource/header/archiveの物理除外・prepack・clean-install・両ABI実行が成功。
通常 `check:pack` も成功。numeric consumerのlite COMは未選択120 bytes、float搬送サンプル219 bytes。
これは当該サンプルの実測であり、演算libraryのsizeではない。float archiveの共有DATA/BSSは0 bytes。

Slice 1完了時の検証（2026-11-24）:

- C compiler全23 suite / 1,134 tests成功（うちfloat専用62）。
- CLI全5 suite / 16 tests成功。実CLIコマンドとproject経由の両ABI CP/Mを含む。
- root build / typecheck、package versions / boundaries、文書リンク59件、差分検査が成功。
- `test:numeric-builds` の8構成と通常 `check:pack` が成功し、通常配布へ復元済み。
- この時点でraw/MSXのfloat専用実行、演算vector、helper stack計測は後続Sliceだった。

## Slice 2 の利用と検証範囲

[float-equations.c](examples/float-equations.c) は `2*x+y=5.25`、`x-y=-0.75` を解き、
globalのx/yへ1.5/2.25を格納する。両TS ABIのCP/Mで `EQUATIONS OK` と改行を出力する。
数値そのものの十進文字列出力と3元partial-pivoting例は下記Slice 3を参照する。

- `+ - * /`、unary `+ -`、6比較、floatの真偽、短絡、conditionalの整数→float変換を実装した。
- int16/charとのcast・代入・引数/戻り値変換、global/static/aggregate/array初期化の定数計算を提供する。
- 各演算をbinary32へnearest-evenで丸め、subnormal、signed zero、NaN/∞を扱う。
  binary演算のNaNは `0x7fc00000`、unary符号反転はpayloadを保持してsign bitだけ反転する。
- `+= -= *= /=` とprefix/postfixはlvalue addressを一度だけ評価し、postfixは更新前のsnapshotを返す。
- compilerの定数計算はBigIntのexact rationalを使う。`Number`でfloat式を計算してから丸める経路は使わない。
- runtimeは既存の整数Cとprivate Z80 CPU helperからbootstrapする。加減算は40-byteのexact magnitude、
  積は48-bit、除算はquotientと非zero remainderを保持してpack時に一度丸める。
- helperはcommon/arithmetic/multiply/divide/comparison/conversionの独立archive memberであり、
  選択しない操作まで無条件に全抽出しない。公開headerにprivate helper宣言は追加しない。

独立oracleはcompiler実装をimportせず、2^-149単位の整数/有理数とbit-pattern binary searchで期待値を生成する。
固定seed `0x021c6f32`、240 arithmetic cases、60 compare pairs、103 conversion casesを持つ。
host foldingと両ABI CP/Mの結果をbit一致で確認する。quiet/signaling NaN、±0、subnormal/normal境界、
halfwayの前後、overflow、整数境界を含む。再帰、function pointer、source-runtime、static-frame、
compound lvalueの副作用、short-circuit、char cast、sizeofのfloat型も実行検証する。

```text
pnpm -C packages/c-compiler run test:float-runtime
```

生成Z80のcontrol-flow検査で、SPは全returnでbalanced、call graphはacyclic、IX/IY非使用、共有DATA/BSSは0。
最大追加helper stackはadd/subの142 bytes。これはcallee入口以降で、callerの引数・return address・
expression temporaryは別に必要。heapを使わず、通常ABIの再帰から利用できる。

2026-11-25の8配布構成では演算consumerのclean-installが成功し、通常配布へ復元した。
lite consumerのCOMはfloat単独7,981 bytes、fixed/bcd/float同時27,311 bytes。
文字列APIを含まない当該サンプルの値であり、すべての操作を含むimageの上限ではない。
raw/MSXのfloat専用実行とROM配置総合検証はSlice 4へ残す。

Slice 2最終検証（2026-11-25）:

- C compiler全24 suite / 1,222 tests成功（float演算90、搬送/診断60を含む）。
- CLI全5 suite / 16 tests成功。実CLIとproject経由の両ABI演算を含む。
- root build / typecheck、通常 `check:pack`、8構成 `test:numeric-builds`、version/boundary/docs/diff検査が成功。
- 配列代入式の値、indexの副作用、pointer-to-array returnのstride、char castの解析もCP/Mで確認した。
- 2元連立方程式は両ABIでx=1.5、y=2.25と `EQUATIONS OK` を確認した。文字列変換は未実装。

## Slice 3 の利用と検証範囲

[float-equations3.c](examples/float-equations3.c) は3元連立方程式をpartial pivoting付きで解く。
元の式への残差を `0.00001f` 以下と確認し、行交換が必要な系と特異系も検査する。
global配列とpointerを使うため、両TS ABIで同じsourceを実行できる。

```text
mz80 cc float-equations3.c float-equations3.com --compiler ts --runtime-platform cpm --runtime-profile lite --runtime-feature float --com
```

static-frameでは `--ts-abi static-frame` を追加する。CP/M出力は次のとおり。

```text
1.00000000e+00
2.00000000e+00
3.00000000e+00
PIVOT OK
SINGULAR OK
```

binary32の精度は約7桁で、悪条件の系で正解を保証するsolverではない。sampleはexact zero pivotを拒否し、
非常に小さいpivotの判定には用途に応じたscale/toleranceが必要であることをsourceに明記した。

- parseは先頭128有効数字と非zero tailを保持し、5の冪と2の冪に分けたexact rationalを一度だけ丸める。
  binary32のmidpointは最大113有効数字の有限十進数なので、切り捨て後の非zero tailでも境界を識別できる。
- formatはexact rationalから十進数字を抽出し、9桁へnearest-evenで丸める。最短表記・locale処理は行わない。
- private decimal/parse/formatをarchive memberとして分離し、演算だけの利用で文字列変換を抽出しない。
  formatだけの3元sampleにはparseがlinkされないことも検査する。
- `floatText.test.ts` は独立BigIntの十進丸めoracle、halfwayとその直後、最小subnormal、
  normal境界、最大finite/overflow、巨大指数、入力長、NULL/capacity/error時の出力不変を両ABIで覆う。
  finiteのformat→parseは元bitへ復元し、NaNはcanonical値へ復元する。source-runtime経路も実行する。
- 公開APIへ `&global_float_array[index++]` を渡す際の型・4-byte stride・index一度評価を修正・検証した。
- 追加helper stackはparseが230 bytes、formatが192 bytes（callee入口以降、caller分は別）。
  SP balance、非再帰call graph、IX/IY非使用、共有DATA/BSS 0 bytes、heap不使用を維持する。

Slice 3最終検証（2026-12-03）:

- compiler既存24 suite / 1,222 testsと、新規 `floatText.test.ts` 31 testsが成功（合計25 suite / 1,253 tests）。
  新規suiteは最終修正後に全31 testsを再実行した。
- CLI全5 suite / 16 tests成功。実CLI・API・projectの各経路で両ABIのparse/formatを確認した。
- 8構成 `test:numeric-builds` が成功。source/header/generated assembly/archiveの物理除外、
  未同梱module拒否、clean-install両ABI・lite/full実行と通常配布への復元を確認した。
- root build / typecheck、通常 `check:pack`、versions / boundaries / docsリンク59件 / diff検査が成功。
- 文字列変換込みのlite consumer COMはfloat単独17,566 bytes、fixed/bcd/float同時37,072 bytes。
  当該consumerの実測であり、任意のapplicationのsize上限ではない。
- raw/MSX RAM・ROMでのfloat専用実行と最終配置/stack計測はSlice 4に残す。

## Slice 4 のplatform・配置と計測

2026-12-08に追加した検証入口:

```text
pnpm -C packages/c-compiler run test:msx-float
pnpm -C packages/c-compiler run measure:float
pnpm -C packages/c-compiler test -- numericPlatforms.test.ts
```

openMSX / C-BIOS MSX1のローカル実行を使い、`MZ80_OPENMSX` で実行ファイルを指定できる。
テストは以下を別々に確認する。

- CP/M/raw: 無効・各module単独・全ての併用8選択 × 両ABI × lite/full。
  floatの演算・parse/format、heap helperを余分にlinkしないこと、archive DATA/BSS 0を含む67 tests。
- MSX ROM: float単独 × 両ABI × lite/full × halt/returnの8構成。
  ROM内の初期値をRAMへcopyし、十進出力とreturn markerを確認する。
- emitted cartridge startup: 16/32KiB × 両ABI × halt/returnの8構成。
  16KiBではfloat演算・搬送、32KiBではparse/formatも実行する。
  DATA/BSS、heap、return時のSP/IX/IY・page2 slot復元を確認する。
- MSX RAM: float単独 × 両ABI × lite/full × halt/returnの8構成。
  C-BIOS起動後、TEXTを8030H、DATAをD000H、BSSをD200Hへ配置して直接実行する。
  emulated timeでbootと終了待ちを規定し、hostの負荷による取りこぼしを避ける。

併用8構成はCP/M/raw・縮小配布で検証する。MSXの全numeric API併用consumerは37,072 bytesで
32KiB ROMより大きいため、このcartridge検証ではfloat単独を使う。
float単独の文字列consumerも17,566 bytesなので、16KiB ROMのテストには文字列変換を含めない。
これは容量による選択であり、16KiB cartridgeが全float helperを収容する保証はしない。

CP/M liteのsample別実測。stackは実行中のSP最小値で、caller temporaryを含む。
この入力を実行した経路のhigh-waterであり、任意の再帰を含む一般的な上限ではない。

| ABI | sample | TEXT | DATA | BSS | COM | 実行stack |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| internal | integer | 107 | 0 | 0 | 107 | 2 |
| internal | float-transport | 248 | 11 | 4 | 259 | 24 |
| internal | float-equations | 10466 | 65 | 8 | 10531 | 322 |
| internal | float-equations3 | 18437 | 105 | 78 | 18542 | 350 |
| static-frame | integer | 107 | 0 | 2 | 107 | 2 |
| static-frame | float-transport | 224 | 11 | 26 | 235 | 8 |
| static-frame | float-equations | 9706 | 65 | 178 | 9771 | 154 |
| static-frame | float-equations3 | 16779 | 105 | 394 | 16884 | 202 |

numeric helperはheapを使わず、共有DATA/BSSも0。sampleはheap使用0である。
startup専用probeのmalloc/freeは、heap初期化を検証するために意図的に呼ぶ。

Slice 4最終検証（2026-12-08）: compiler全25 suite / 1,285 tests、CLI 16 tests、
core 85 tests、assembler 574 tests（13 skipped）、root typecheckが成功した。
openMSXのROM numeric / emitted startup / RAM各8構成、縮小配布8構成、通常check:packを確認した。
通常配布のfixed/bcd/floatを復元し、文書・versions・boundaries・diff検査も通した。
F1限定profileの全4 sliceを完了し、double、float varargs、`%f`、math.hは引き続き別milestoneとする。

## Goal

optional な software IEEE-754 binary32 `float` を C の型と演算として提供する。
`char`=1、`int`/pointer=2 bytes は維持し、`float` だけ4 bytesを追加する。
heap、platform 固有の浮動小数点機能、fixed/BCD module を必要としない。

利用者が次を行えることを完了条件とする。

- `float` の変数、配列、aggregate field、pointer を使う。
- 四則演算・比較・整数変換を使い、型付き関数へ値を渡して受け取る。
- `ts-internal` では再帰・nested call・function pointer を使う。
- `ts-static-frame` では既存の非再入制限を維持して float local と direct call を使う。
- 連立一次方程式のサンプルを CP/M で実行し、専用変換 API と `puts` で結果を表示する。
- CP/M / raw / MSX と通常・縮小配布で、使用時の有効化と配布時の除外を検証する。

F1 の成果物に、小さな文字列変換 API（F2.1）を含める。`printf("%f", ...)`、`scanf`、
`double` / `long double`、`math.h`、外部 Small-C / SDCC float ABI は別 milestone とする。
IEEE の格納形式と以下の演算規則に対応する限定 profile であり、ISO C 全体や Annex F 全体の適合は主張しない。

## 現状分析

| 一次実装 | 現在の制約 | F1 の変更 |
| --- | --- | --- |
| `tsFrontendAst.ts` | `ScalarType` は char/int | float 型と原綴りを保持した浮動定数を追加 |
| `tsFrontendParser.ts` | 宣言・cast・式・constant expression が固定整数中心 | 型付き浮動定数、指数、suffix と演算子の切り分け |
| `tsFrontendSemantic.ts` | scalar width が1/2、整数中心の演算判定 | float conversion node、型制約、truth/NaN semantics |
| `tsFrontendLowering.ts` | byte/word load/store と HL expression | float 専用の storage producer/consumer と helper lowering |
| `tsProgram.ts` | `ValueWidth=1\|2`、全引数が2 bytes | storage bytes と argument bytes を区別し、float call/frame を追加 |
| `tsProgram.ts` static frame | parameter count × 2 の予約 | 各引数の実サイズと return destination を合算 |
| `tsCompilerAdapter.ts` | source path と旧 fixture path が共存 | 現行 frontend→tsProgram emitter を変更し、旧 parser に二重実装しない |
| `runtimeFeatures.ts` | fixed/bcd registry、選択済み provider の検査 | float capability、include、define、helper、archive の一貫した選択 |
| `abiLinkCheck.ts` / startup | static-frame v1 名、entry 検査 | float entry の名前付けと不一致検査。startup entry は int(void) を維持 |
| copy/build/pack tools | fixed/bcd 2 module、縮小配布4構成 | float を独立 module として追加し、全8構成を検証 |

N1 の byte object API をそのまま C scalar と見なす方法は採らない。型検査、式の評価、値渡しの
意味論は compiler に実装し、runtime helper への受渡しに限って object pointer を使う。

## 選択と取り外し

利用時は既存の structured runtime の `features: [float]`、CLI は `--runtime-feature float` を使う設計とする。
fixed / bcd と独立に併用でき、省略は無効。TS source compiler の両 ABI が対象。

```yaml
cc:
  compiler: ts
  runtime:
    platform: cpm
    profile: lite
    features: [float]
```

- 有効時だけ `MZ80_FEATURE_FLOAT=1` を注入し、予約 define の利用者による上書きを拒否する。
- 無効時の float 宣言・定数・cast は型検査前後で取りこぼさず診断する。暗黙の int 扱いを禁止する。
- 提供しない配布物で float を要求したら、compile/link 前に capability error にする。
- lite/full のどちらにも暗黙追加しない。heap、stdio、固定小数点、BCD の archive を参照しない。
- archive は `libmz80-float-v1.lib`、source は `runtime/numeric/float`、header は `mz80_float.h` を予定する。
- `MZ80_NUMERIC_MODULES` に float を追加する。未指定の通常配布は fixed,bcd,float、`none` は全除外。
  capability manifest、build、prepack、source-runtime、clean-install consumer を同時に更新する。
- 不使用 image に float symbol/code/DATA/BSS が入らないことと、縮小 tarball から source/header/archive が
  物理的に消えることを別々に検証する。

## 数値 profile

| 項目 | 採用する契約 |
| --- | --- |
| 格納 | binary32、little-endian、sign 1 / exponent 8 / fraction 23 bits |
| layout | `sizeof(float)=4`、alignment=1。struct/union は既存 byte-packed 規則 |
| 丸め | 加減乗除・整数からfloat・定数変換は round-to-nearest, ties-to-even |
| 中間精度 | 各 C float 演算で binary32 に丸める。拡張精度、再結合、FMA contraction はしない |
| 非正規数 | gradual underflow。入力・出力をゼロに flush しない |
| overflow | 符号付き infinity |
| zero | ±0 を保持。比較は等しい。符号反転は sign bit を反転 |
| NaN | 演算結果は canonical quiet NaN `0x7fc00000`。単純な格納・copy は元の全bitを保持 |
| 特殊演算 | 0/0、∞/∞、0×∞、∞−∞ は NaN。有限非zero/±0 は符号付き infinity |
| 比較 | NaN では `== < <= > >=` がfalse、`!=` がtrue |
| 真偽 | ±0 のみfalse。NaN と infinity はtrue。`!`、`&&`、`\|\|`、条件式にも適用 |
| 例外 | trap、動的rounding mode、`fenv`、sticky flag、global errno は提供しない |

quiet/signaling NaN の区別を load/store で変更せず、演算入力の signaling NaN も canonical quiet NaN にする。
helper は共有可変 workspace を持たず、stack または caller-owned temporary を使う。
再帰で使えることを保証し、ISR からの利用保証は A2 の別契約とする。

### 構文・型変換

- decimal float literal は `1.0f`、`.5F`、`1e-3f` 等の f/F suffix 付きに限定する。
  suffix なしは C では double なので明示診断する。L suffix、hex float は初期対象外。
- decimal→binary32 は原綴りから整数/有理数で直接丸める。`Number(text)`→`Math.fround` の二重丸めを避ける。
  literal の overflow は診断、underflow は最近接の subnormal/zero を生成する。
- float と既存 int/char の加減乗除・比較では整数を float に変換する。
  代入、return、型付き引数、cast、conditional にも変換 node を明示する。
  既存の integer signedness policy は変えず、`unsigned` を新たな16-bit型として公開しない。
- float→int は toward-zero。NaN、infinity、切捨て後に int16 範囲外となる値は、定数なら診断、
  runtime なら F1 の定義済み拡張として `-32768` を返す。UB を前提にした最適化はしない。
  float→char は float→int の後に既存 char narrowing を適用する。
- `%`、bitwise、shift、`switch` selector、case label、array bound の float を拒否する。
  `+= -= *= /=`、prefix/postfix `++ --` は float として処理し、lvalue を一度だけ評価する。
- `const`、`volatile`、typedef、sizeof、float pointer の stride=4、array/aggregate の初期化・copy を扱う。
  volatile の4-byte access は byte access 列であり atomic ではない。
- constant folding と実行時演算の結果をbit一致させる。NaN、signed zero、overflow を含め、
  host JavaScript の通常の演算結果をそのまま target 定数にしない。

### double 未対応時の呼出し境界

C の default argument promotion は float を double にする。そのため float を `...` 部分に渡す呼出しと、
prototype がない関数へ float を渡す呼出しは拒否する。`va_arg(..., float)` も拒否する。
variadic 関数の型付き fixed parameter が float の場合は `ts-internal` で対応する。
残りの可変引数は現行の2-byte slot を維持する。float pointer は2-byte値として従来どおり渡せる。
`printf("%f", x)` を float の4-byte値で偽装して通してはならない。

## Float ABI v1

以下は新規の内部契約である。既存の char/int/pointer の呼出しは byte 単位で変更しない。

### ts-internal

- float parameter は4 bytesの値渡し。引数評価時に snapshot し、callee は caller の元変数を変更できない。
- 通常の非variadic引数は現行どおり左から配置する。各 float は high word、low word の順で push し、
  最終的なmemory上では little-endian 4 bytesになる。char/int/pointer の引数は2 bytes。
- float return は caller が4-byte temporary を確保し、その2-byte destination pointer を
  **user argument の後に**追加pushする。callee からはreturn addressの直後がdestination pointerになる。
  この追加slotの位置は新しい float return の規則であり、既存 aggregate-return の規則を変えない。
- caller が全引数と destination pointer を cleanup する。float result に HL の4-byte値を仮定しない。
- example: `float f(int a, float b, int c)` の入口は SP+0=return address、+2=destination、
  +4=c、+6..9=b、+10=a。callee local 確保後は全offsetにlocalBytesを加える。
- variadic は現行どおり逆順配置するが、fixed float parameter のみ4 bytesにする。
  float return の destination は同様に最後にpushし、`va_start` のoffset計算から区別する。
- expression の float result は addressable な4-byte temporaryとして lower する。比較/真偽だけは HL の int を返す。
  return value、nested call、conditional、comma、assignment result のtemporary lifetimeを管理する。
- helper 内で使用する AF/BC/DE/HL は clobber、IX/IY は保存、SP は balanced と定義してテストする。
  これは既存の全 user function に対する register preservation の約束を拡張するものではない。

### 名前と不一致検出

float を値で含む parameter/return（aggregate 内を含む）の user function は
`__ts_f32_v1_<name>` とする。static-frame 側は `__ts_static_frame_f32_v1_<name>` とする。
対応する宣言・定義・address-of・function pointer relocation で同じ判定を使う。
floatを含まないsignatureと既存runtime providerのsymbolは変えない。

`validateTsAbiLinkInputs` に新prefixのprofile不一致・未version名の参照検査を追加する。
同一signatureの異なるprototype、indirect call の型不一致はsemantic層で拒否する。
任意の手書きassemblyや偽ったprototypeを含む一般的なABI適合判定までは保証しない。
startup entry は両ABIとも `int(void)` のままなので float return の特例を持ち込まない。

### ts-static-frame

float local/parameter/temporary を function の BSS frame に置く。
引数評価中は全値を一時退避し、全引数評価完了後にcallee frameへcopyする。
`f(x, f(y, z))` でも先行引数と戻り値を上書きしない。
float result は caller が用意したdestinationにcopyする。slotごとの実サイズでframeを予約する。
runtime helper は pointer/int だけの通常 stack ABI bridge を使う。

再帰・callback・indirect call・cross-translation-unit・automatic aggregate/array の現行制限は維持する。
float scalar の追加は A1 全体の完了を意味しない。global/static float array を pointer で扱うことは対象とする。

## Runtime と文字列 API（F2.1）

演算・conversion・compare・parse・format を独立 archive member にする。
runtime 本体は既存の整数 C Subset と Z80 assembly で構築し、float compiler 自身に依存する bootstrap cycle を作らない。
helper 呼出しは pointer/int 引数だけにし、compiler の4-byte scalar ABIとの変換は lowering が担う。
部分的な演算だけの利用で parse/format がlinkされないことを検査する。

公開 header `mz80_float.h` の文字列 API は次のとおり。

```c
int mz80_f32_v1_parse(float *out, const char *text);
int mz80_f32_v1_format(char *out, int capacity, const float *value);
```

- status は `mz80_numeric.h` の OK / INVALID / OVERFLOW / BUFFER を再利用する。
- parse は `[+-]?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?` と `inf` / `-inf` / `nan` を受理する。
  whitespace、末尾文字、locale、hex、NaN payload の文字列指定は受理しない。
  finite overflow は OVERFLOW で出力不変、underflow は丸めたsubnormal/zeroを正常出力する。
  入力長はNULを除き最大4096文字（`MZ80_FLOAT_PARSE_MAX_CHARS`）。超過は INVALID。
  16-bit counterと処理量を制限し、非常に長い指数もoverflowせず飽和して判定する。
- format は finite nonzero を9有効数字の scientific 表記（例 `1.25000000e+00`）にする。
  十進丸めはnearest-even。shortest表記は要求しない。±0 は `0` / `-0`、特殊値は `inf` / `-inf` / `nan`。
  exponent は符号付き最低2桁。NULを含むcapacity不足は BUFFER、負のcapacityは INVALID。
  `MZ80_FLOAT_FORMAT_CAPACITY` は16で、全ての結果をNUL付きで格納できる。
- parse/format ともエラー時の出力を変更しない。input/output buffer の重なりは対象外。
  heap、stdio、errno、共有可変workspaceを使わない。finite の format→parse が元bitに戻ることを検証する。
- runtime helper と公開 API の名前・allowlist を registry に登録し、未選択時の直接呼出しも拒否する。

## Delivery plan

設計を分子に含めない。進捗は**実装・実行検証が完了したslice数 / 4**で計算する。
各sliceは source、対応テスト、必要な生成物、文書を含めて完了とする。現時点は4/4、100%。

| Slice | 詳細タスク | 実行を含む出口条件 | 状態 |
| --- | --- | --- | --- |
| 1: 型・搬送・設定 | AST/parse/semantic、正確なliteral encoding、4-byte storage、初期化/layout、ABI temporary/call/return、static frame、名前と不一致診断、optional registry、CLI/project と archive の最小接続 | 両ABIのCP/Mでload/store/引数copy/return/nested call。internalの再帰・function pointer・aggregate、float無効・double・promotion診断。演算は明示拒否 | 完了: 62専用test、CLI/project、8配布構成 |
| 2: 演算・比較・変換 | unpack/normalize/GRS/pack、add/sub/mul/div、比較/真偽、int相互変換、compound/incdec、deterministic folding、private helper分割 | IEEE境界vectorと両ABI CP/Mでbit一致。再帰/indirect/副作用、型変換、source-runtime、SP/IX/IY契約を検証 | 完了: 独立oracle、CP/M、8配布構成、helper stack最大142 bytes |
| 3: 入出力・利用例 | exact decimal parse、9桁format、エラー契約、両ABI provider bridge、連立方程式サンプルと説明 | parse/format境界とfinite roundtrip。両ABIで正常解・pivot交換・特異行列を検証しCP/M出力と残差を確認 | 完了: CP/M両ABI、独立decimal oracle、CLI/project、縮小配布 |
| 4: platform・配布・完了判定 | raw、MSX RAM/ROM DATA、16/32KiB cartridge、縮小8構成、installed API/CLI/project consumer、code/stack計測、全体回帰、公開文書同期 | full/lite、float単独・併用・無効を検証。全8配布構成、通常pack、全体build/test/typecheck/docsが成功 | 完了: raw/CPM、openMSX 24構成、縮小8構成、全体回帰 |

Slice 1は型・搬送・設定をまとめて終え、parserだけ、CLIだけで区切らない。
Slice 2は四則演算・比較・変換をまとめる。各slice内部では上表の順に実装し、残作業を記録する。

## 検証と計測

- 独立したhostの整数/有理数referenceからIEEE境界vectorを生成し、expected bit patternを固定する。
  compilerと同じrounding実装だけをoracleにしない。選定した外部referenceを使う場合はversion/licenseを記録する。
- ±0、最小/最大subnormal、最小normal、最大finite、±∞、quiet/signaling NaN、halfwayとその前後、
  cancellation、桁あふれ、極端な指数差、非正規数への丸め、int16境界を含める。
- exponent classを層化した再現可能なrandom vectorを追加し、seedと件数を結果に残す。
  常に±0はbit区別し、NaNはcanonical規則を検査する。
- storageはglobal/static/automatic、配列と多次元、packed struct/unionの非整列位置をinternalで覆う。
  static-frameは上記の既存制限を反映した対応表にする。
- 非variadicの混合width、fixed float+integer varargs、float return、再帰、indirect call、
  引数評価中のnested callと副作用、calleeによる引数書換えの隔離、SP balanceを実行で覆う。
- 連立方程式は3元のpartial pivotingを使い、正解が既知の系、行交換が必要な系、特異系を用意する。
  解だけでなく元の式への残差を検証する。近いpivotを持つ系でbinary32の限界も説明する。
- integer-only / float搬送 / 四則演算 / 文字列込みのTEXT/DATA/BSS、最大helper stack、sample stackを報告する。
  heap使用量0を確認する。64KiB flat配置に収まらない構成は削減して再検証する。
- copy/build/distを変更する検証は直列に実施し、最後に通常配布を復元する。

予定する検証入口は compiler/CLI targeted tests、float vector check、float runtime tests、
MSX float smoke、numeric-builds、root build/typecheck/test/check:pack/check:docs とする。
未実装のscript名を利用可能なコマンドとしてREADMEへ公開しない。

## 参照と適合範囲

- [Oracle Numerical Computation Guide: IEEE Arithmetic](https://docs.oracle.com/cd/E19059-01/stud.10/819-0499/ncg_math.html): binary32表現、丸めとsubnormalの参考資料。
- [WG14 N1570 draft](https://www.open-std.org/jtc1/sc22/wg14/www/docs/n1570.pdf): §6.4.4.2のsuffix、§6.5.2.2のpromotion境界の参照。F1がC11全体を採用する意味ではない。
- [Feature Plan](scc-feature-plan.md)、[binary ABI](scc-ts-binary-abi.md)、[static-frame design](scc-ts-static-frame-abi-design.md)、[numeric design](scc-numeric-design.md)。

runtimeの変換・特殊値の結果、double未対応時の診断等は上記のF1限定profileの決定である。
初回実装で契約を変更する必要が判明したら、この文書と受入テストを先に整合させ、scopeを黙って縮めない。
