# C1: 符号付き／符号なし整数モデル

更新日: 2026-12-10
状態: Slice 1～4完了。C1の進捗は4/4（100%、slice等分）。

## 現在利用できる設定（2026-12-10）

`c89-16`をopt-inの8/16-bit整数モデルとして選択できる。既定は`legacy16`。

- API: `new TsSccCompilerAdapter({integerModel: 'c89-16'})`
- CLI: `mz80 cc main.c main.com --compiler ts --integer-model c89-16`
- project config: `cc: {compiler: ts, integerModel: c89-16}`。target側で上書きできる。
- 選択時はpreprocessorに`MZ80_INTEGER_C89_16=1`を定義する。TS以外のbackendとの組合せは診断する。

scalar、固定多次元配列、pointer、packed field、引数/returnの搬送を扱う。
2～4次元のscalar搬送とpointer-to-array引数を両ABIで実行検証した。
automatic配列・配列形式parameter・aggregate配列要素・callbackはinternal ABIで扱い、
static-frameの既存の禁止範囲は診断する。配列の行幅・要素signedness・constも互換性判定に保持する。
signed charのloadは符号拡張し、unsigned/plain charはゼロ拡張する。
既知runtime providerは元のsymbol名を維持する。同一TUにある利用者の定義は通常のC1 version化対象とする。
static-frameのnative bridgeはstring・ctype・stdlib・heapの固定引数APIを扱う。variadicとcallbackは診断する。

整数の算術・比較・bitwise・shift、promotion/UAC、cast、compound assignment、inc/dec、
logical短絡と条件演算子を実装した。左辺を一度だけ評価し、計算型から格納型への変換を適用する。
floatとの混在演算・相互変換、internal ABIのvariadic整数昇格を実装した。
C1の`size_t`と`sizeof`はunsigned intとなり、string/heap/searchの実装容量を監査した。
Slice 1の全出口は達成済み。静的なwhole-array・行・要素・fieldのaddress初期化も利用できる。
全7整数型のstorage/consumer監査とABI制限の診断は [Slice 1 audit](scc-integer-slice1-audit.md) を参照する。
演算・型変換の範囲と根拠は [Slice 2 audit](scc-integer-slice2-audit.md) を参照する。
float・size_t・variadic・library連携の根拠は [Slice 3 audit](scc-integer-slice3-audit.md) を参照する。
CP/M/raw・MSX RAM/ROM、numeric全8選択と配布の実行根拠は [Slice 4 audit](scc-integer-slice4-audit.md) を参照する。
C1全体の進捗は4/4（100%）。対象外のlong/double・外部ABIと既存のstatic-frame制約は維持する。

以下の記録中の「未公開」「残作業」は各段階の状態を示す。現在の設定と制限は本節を参照する。

## Goal と互換性

8-bit char / 16-bit short・int / 16-bit pointerのまま、signedness、integer promotion、
usual arithmetic conversion、整数literalの型を一貫して扱う。
既定は現行のlegacy16。新しいc89-16モデルはcompiler option、CLI、project configで明示選択する。
型モデルの指定はABI profileとは独立させ、ts-internal / ts-static-frame両方で使えるようにする。
long、32-bit整数、double、完全なhosted C、外部Small-C/SDCC互換はC1に含めない。

新モデルのplain charはunsigned 8-bitとする。現行のbyte loadとの互換性を保ち、signed charは明示する。
plain char / signed char / unsigned charは型として区別する。shortもintと同じ16-bitだがrankと型を区別する。
intはsigned 16-bit、unsigned intは0..65535。enumはint rankで、enumeratorはint範囲に制限する。
legacy16では既存のsigned/unsigned/short alias挙動を変えない。

## 型・演算の契約

| 型 | bit幅 | 範囲 | rank | 整数昇格 |
| --- | ---: | --- | ---: | --- |
| char / unsigned char | 8 | 0..255 | 0 | int |
| signed char | 8 | -128..127 | 0 | int |
| short | 16 | -32768..32767 | 1 | int |
| unsigned short | 16 | 0..65535 | 1 | unsigned int |
| int | 16 | -32768..32767 | 2 | int |
| unsigned int | 16 | 0..65535 | 2 | unsigned int |

- usual arithmetic conversionは昇格後に適用し、同rankのsigned/unsigned混在はunsignedにする。
  このdata modelではunsigned shortはunsigned intへ昇格するため、short/int rank差による曖昧さを残さない。
- signed char loadはsign extend、unsigned/plain char loadはzero extend。storeは幅の下位bitを保存する。
- unsignedの加減乗算・negationはmodulo 2^N。signed範囲外の整数変換とsigned演算overflowも
  現行targetのtwo's-complement wrapを定義済み拡張として維持する。ISO C全体のUB評価器は導入しない。
- division/remainderはsignedならtoward-zero、unsignedなら非負の演算。右shiftはsignedなら算術、unsignedなら論理。
  shift結果型は左operandの整数昇格後の型で、右operandとのusual arithmetic conversionを適用しない。
- 比較はusual arithmetic conversion後の型で判定し、結果はint 0/1。logical結果もint。
- compound assignment / incdecはlvalueを一度だけ評価し、計算型から格納型へ変換して戻す。
- assignment、argument、return、conditional、cast、static initializer、sizeof、pointer arithmeticと
  pointer compatibilityの全経路で同じ型情報を保持する。
- 整数のdivide-by-zero、幅以上または負のshift countは、constant時は診断し、runtimeは未定義入力とする。
  signed最小値/-1はwrap結果、remainderは0というtarget拡張を採用する。

## Literalとfloat

新モデルではU/u suffixを受理する。L/lとUL等はlong未対応として診断する。
unsuffixed decimalはint範囲だけを受理し、それを超えたらlong候補が必要なので診断する。
hex/octalはint→unsigned intの順で選ぶ。U付きは0..65535。
したがって32768は診断、32768Uと0x8000はunsigned int、signed最小値は(-32767-1)と書く。
既存のlegacy16 literal挙動は維持し、runtimeの内部bootstrapもlegacy16で構築する。

floatとの混在演算ではunsigned値をsigned intとして再解釈してはならない。
from_uint / to_uintのprivate helperと、host定数計算に同じ境界を追加する。
float→整数はtoward-zero。int16範囲外の既存sentinel -32768は維持し、uint16のNaN/範囲外sentinelは65535。
8-bitへのfloat変換は対応するsigned/unsigned word変換の後に下位8-bitを取り、必要ならsign extendするtarget拡張。
有効な65535とerror sentinelは区別できないため、C castをstatus付き変換APIとは扱わない。

## 設定・ABI・標準ライブラリ

- compiler設定はintegerModel: legacy16 | c89-16、CLIは--integer-model、projectはcc.integerModelとする。
  未知値や未対応legacy compilerへの指定は診断する。defaultを変えない。
- 機械的な幅とstack規則は維持する。新モデルのunsigned/signed-char/short型を値・pointer・aggregate・
  function pointer経由でsignatureに含むuser関数をversion化し、不一致参照をlink時に診断する。
  internalは__ts_i16_v1_、float値渡しも含む場合は__ts_i16_f32_v1_、static-frameはそれぞれ
  __ts_static_frame_i16_v1_ / __ts_static_frame_i16_f32_v1_をprefixとする。
  address-of、間接呼出し、別TUでも同じ判定を使う。新しい型をsignatureに含まない関数は既存の名前を維持する。
  int(void)のstartup entryと既知runtime providerは既存名を維持する。
- c89-16選択時だけMZ80_INTEGER_C89_16を注入し、stddef.hのsize_tをunsigned intにする。
  legacy16は従来のint alias。memcpy等のcount、stdio %u/%x、heapを境界値で監査する。
- malloc系の実装容量制限とL1のcount/width/総byte数32767以下という前提は、この変更で自動的に撤廃しない。
  headerの型が表せる値と、各APIが実装上受け付ける容量を文書で区別する。
- 各helperは対象programが必要なときだけlinkする。numeric featureの選択を整数モデルの前提にしない。

## 実装調査と詳細タスク

現在はtsFrontendAstのScalarTypeがchar/int/floatだけで、parserのscalar型正規化がsignednessを捨てる。
semanticの幅計算にもcharという名前との直接比較があり、IRの比較・除算・shiftはsigned helperへ固定される。
このためoperatorの追加だけでは完了せず、型からIR・runtime・定数計算まで縦に通す必要がある。

| Slice | まとめて実装する内容 | 主要な変更箇所 | 出口条件 |
| --- | --- | --- | --- |
| 1: 型・設定・搬送 | canonical integer type/rank、legacy正規化、literal、cast/declarator/typedef、signed byte load、CLI/project、signature versioning | tsFrontendAst/Parser/Semantic、tsProgram、tsCompilerAdapter、abiLinkCheck、CLI | 両ABI CP/Mで格納・load・引数/return・packed field、pointer型区別。既定の全回帰維持 |
| 2: 演算・変換 | promotion/UAC、比較・除算・剰余・shift helper、compound/incdec、一度評価、conditional、host folding | integerModel、semantic、lowering、IR/emitter、runtime private helper | 両ABI CP/Mで境界・混在演算・runtime値と定数結果を一致。副作用と全結果型を検証 |
| 3: float・library・ABI | uint/float相互変換、size_t header、variadic整数昇格、printf、heap/L1制限、別TU/indirect call | floatSemantic/floatConstants、numeric/float、include、runtimeLibrary | 32767/32768/65535、負float、小数/NaN/∞、callback・別TU、size/format境界を実行 |
| 4: platform・配布 | raw、MSX RAM/ROM、legacy/new model、両ABI、numeric無効/選択、pack consumer、計測・文書同期 | platform tests、MSX tools、numeric-pack-probe、Feature Plan/ABI/Subset | 実行・配布・全体build/test/typecheck/docs成功。対象/対象外と実測を公開 |

Slice内部の細分タスク:

1. ScalarTypeに名前だけを増やす前に、width/signedness/rank/promotion/bit変換を共通化する。
2. 全てのname==char/int、elementType、pointer pointee、sizeof/layoutとstatic initializer consumerを棚卸しする。
3. ASTとbound expressionにoperand/result/conversionの型を残し、IRでsignednessが失われない表現を設ける。
4. 比較・division/remainder・shiftのprivate helperをA6と同じcaller-clobbered契約で作り、SPを検査する。
5. 初期化だけを検証せず、volatile入力、return、parameter、array/field、castを通したruntime値で確認する。
6. compiler-generated symbolとcallback prototypeのsignedness差をdiagnostic corpusへ追加する。
7. 最後にheaderを新モデルへ接続する。宣言だけ先にunsignedへ変えて実装容量を誤表示しない。

## 検証ベクトルと進捗規則

独立したBigInt基準でbit変換と期待値を作る。8-bit全値、16-bitの0/1/127/128/255/256/
32767/32768/65534/65535、および符号境界前後を必須とする。
全整数型の組合せでpromotion/UACの結果型を検査し、fixed seedの演算vectorをCP/Mで実行する。
runtime入力とfold済み式を別々に評価し、同じcompiler実装だけをoracleにしない。
特に-1 < 1U、65535U / 2U、65535U % 2U、32768U >> 15、unsigned short+int、
signed charのparameter/load、charのvariadic promotion、compound index++を含める。

進捗は上表の実装・実行出口を満たしたslice / 4。hostの型モデルunit testだけではSlice 1を完了としない。
後続sliceが未完了の間は利用可能なoperator/経路を文書へ明記し、未実装経路は診断してsignedへ黙ってfallbackしない。

## 初期実装

integerModel.tsにcanonical integer type、rank/幅、bit表現と数学値の変換、promotion/UAC、
literalの型決定、unary/binary演算を実装した。全byte/wordの変換と固定seed 0x16c189の演算を検査する。
既存floatConstants.tsのsigned整数計算はこの基盤を利用し、legacyの範囲外shift count挙動は明示的に維持する。
compilerのc89-16設定、unsigned operatorのIR/runtime、signed byteのload経路はまだ接続していない。
したがって、現在のCLIで--integer-modelを利用できるとは扱わない。

基盤の検証: integerModel.test.tsの35 tests（全byte/word変換、型組合せ、境界literal、
mixed arithmetic、shift型、固定seedのNumber基準との照合）が成功。
floatRuntime / floatTransport / searchRuntimeの165 tests、compiler typecheck、root buildを含む
通常check:pack、文書リンク・versions・boundaries・diff検査も成功した。
次の接続対象はAST/semantic/IRに保持する型情報、両ABIのsigned byte loadとliteral/CLI設定である。

2026-12-09: parseProgramの内部option integerModel=c89-16に接続した。
SourceProgramにモデルを記録し、scalar / pointer leaf / array element / row pointerにIntegerTypeを保持する。
typedef・qualifier、packed field、parameter/return、function pointer、prototype、castを同じ型表現で扱い、
U付き・hex/octal literalにはint/unsigned intの型とbit値を付ける。legacyの既定ASTは維持する。
この段階ではanalyzeProgramがc89-16を明示拒否し、未実装のsemantic/codegenが旧signed演算へ落ちないようにした。
CLIやTsSccCompilerAdapterのc89-16選択はまだ公開しない。signed byte loadと実行出口が未完了のため、
Slice 1完了とは扱わない。
integerParser専用17 tests、既存integer/parser/semanticを合わせた回帰を確認した。
compiler typecheck、root buildを含む通常check:pack、文書リンク・versions・boundaries・diff検査が成功した。

同日の次段階で、SemanticScalarType / PointerType / ArrayTypeにも整数metadataを保持し、
literal・cast・symbol・parameter/returnのscalar型をloweringへ渡すようにした。
内部検証option integerTransportOnlyは当初scalar搬送に限定し、後述の段階で1D配列・fieldへ拡張した。
演算・多次元配列・float等の未接続経路は診断する。
通常のanalyzeProgramとcompiler/CLIは引き続きc89-16の実行を公開しない。

loweringはbyte値の下位8-bitを一度だけ取り出し、signed charを符号拡張、plain/unsigned charをゼロ拡張する。
既存IRのbitwise/additive命令で表現し、新しい外部CPU helperへの依存は追加しない。
integerTransport.test.tsでC source→AST→bound→IR→REL→CP/Mを両ABIで実行した。
signed/unsigned/plain byte、全256 signed byte値、cast、parameter/return、uint16のbit搬送、
副作用を持つcallの一度評価を含む10 testsが成功。integer/parser/semantic/loweringの関連6 suite / 484 testsも成功した。
CLI/config、new signatureのversion化、array/fieldのsigned load、整数演算は残作業であり、Slice 1はまだ未完了。
既存float搬送とsearchRuntimeの75 tests、typecheck、通常check:packも成功した。
公開compilerのintegerModel選択は、残った型互換性・ABI・演算の診断経路を接続してから有効にする。

1次元配列、pointer decay/index/dereference、address-of、packed fieldの搬送にも接続を広げた。
scalarのIntegerTypeだけでなくarray elementとpointer pointeeのmetadataを、各consumerが引き継ぐようにした。
field addressをchar pointerへ落とす経路でも元のsignednessを保持し、明示castによるbyte解釈の変更を扱う。
CP/Mの両ABIでglobal配列、pointer/fieldの読み書き、unsigned word配列、packed fieldのloadを実行した。
automatic array/recordと配列形式parameterはinternalで検証し、static-frameの既存の禁止範囲は維持する。
integerTransportは22 testsへ増やし、既存adapterと合わせて2 suite / 457 testsが成功した。
integer/model/parser/semantic/loweringの関連回帰とtypecheckも成功している。
root buildを含む通常check:pack、文書リンク・versions・boundaries・diff検査も成功した。
multidimensional arrayのC1接続、ABI識別、pointer型互換性、CLI/config、整数演算は引き続き未完了で、
通常compilerのc89-16選択はまだ公開しない。

ABI/型互換性の接続:

- BoundProgramにもモデルと宣言済みsignatureを保持する。C1型をsignatureに含む定義・宣言・address-of・
  function pointer relocationを__ts_i16_v1_へ統一し、static-frameでは__ts_static_frame_i16_v1_を使う。
  int(void)のmainや新しい型を含まないsignatureは従来名を維持する。
- floatとのcomposite prefixは名前変換とABI混在検査で扱うが、C1のfloat実行経路はまだ公開しない。
- 同一TUのprototype/definitionと重複prototypeをcanonical型で照合する。
  pointerのsignedness/rank差、const/volatile除去、object/function pointerの暗黙混在、
  function-pointer signature不一致、非zero整数の暗黙pointer変換を診断する。
- static pointer initializerもstruct/union/arrayのconsumerを辿って照合する。
  function-pointerの外部prototype、field address、array decayを含む。明示pointer castは暗黙変換と区別する。
- internal ABIの別TU間でdirect callとstruct内callback relocationをCP/M実行した。
  legacy参照とC1定義、static-frame差、composite prefix差の混在はREL検査で拒否する。
  このlink検査はprofile/prefixの不一致検出であり、同一C1 profileの任意の異なるC prototypeを全て検出するものではない。
  別TUは一致するheaderを使うことが前提。
- unsigned shortの無名function-pointer parameterをparameter名と誤認する既存parser不具合を修正した。

ABI、transport、parser、semantic/lowering、既存float搬送の関連7 suite / 547 testsとtypecheckが成功。
追加のABI専用32 testsで、global/struct/array/unionのcallback初期化、不整合prototype、
subobject pointerとaddress-constantの制約も検証した。最新のABI/float搬送2 suite / 92 testsが成功。
最新の通常check:packでも生成物とconsumer実行を確認し、typecheckと文書・差分検査も成功した。
CLI/config、provider例外の接続、多次元配列、unsigned演算は残作業。Slice 1完了とはまだ扱わない。

設定/provider接続の段階では、TsSccCompilerAdapter、CLI、project configの選択を有効にした。
API、CLI関数、project build、実際のCLI processの4経路を両ABIのCP/Mで実行し、
signed byte/unsigned wordの搬送、native strlen呼出し、preprocessorの選択macroを確認した。
projectのmodel上書き、未知model/非TS指定、未対応比較・除算・shift・加算の診断も検証した。
native provider名と同名の利用者定義はC1 symbolを維持する。

検証結果: compiler関連6 suite / 601 tests、追加後のABI専用33 tests、CLI全6 suite / 24 testsが成功。
root typecheck、root buildを含む通常check:packも成功し、clean-install consumerでC1搬送とnative providerを
両ABIで実行した。文書リンク、version、package boundary、差分検査も成功。
残作業は多次元配列の型保持・搬送、整数演算・変換、library監査とplatform総合検証。
Slice 1の全出口は未完了のため、完了sliceは0/4を維持する。

多次元配列の搬送接続:

- 行descriptorへelementIntegerTypeとqualifierを伝播し、最後のbyte loadまでsignednessを保持する。
  添字用に合成したアドレス加算には専用の印を付け、未対応の利用者演算を誤って許可しない。
- 配列形式parameterをpointer-to-arrayと同じsignatureへ正規化する。行幅・signedness・const除去の不一致を診断する。
- global配列からの行pointer初期化、実行時の行/最終要素address-of、配列field、typedef、
  automatic/static local、pointer要素、aggregate要素、function-pointer要素を検証した。
  多次元callback初期化では最初の要素だけを調べる不具合も修正した。
- integerTransport専用50 testsで、全7整数型の4次元搬送、境界byte/word、行引数、
  store/load、const、添字callの一度評価と診断を検証した。

この段階の全体回帰はC compiler 30 suite / 1435 tests、CLI 6 suite / 24 testsが成功。
root build、root typecheck、文書リンク・version・package boundary・差分検査も成功した。
API/CLI/projectの各実行経路にも3次元配列のsigned byte loadを追加した。
通常check:packも成功し、新規インストールしたconsumerで両ABIの3次元配列搬送とnative provider呼出しを確認した。

行/要素の静的address-of初期化は既存のlowering制約が残る。全storage/consumer経路の監査も継続するため、
Slice 1の完了はまだ宣言しない。整数演算・変換、library監査、raw/MSX総合検証は後続sliceに残る。

## Slice 1 完了（2026-12-09）

静的address resolverを型検査・relocationで共用し、whole-array・行・要素・packed field、
global/file static/block static/externを接続した。全7整数型についてstorageとconsumerを監査し、
scalarのsigned load、array/field、cast、parameter/return、aggregate/callback搬送をCP/Mで実行した。
static-frameの既存制限は診断で確認する。詳細な範囲・S/P/N判定は [監査表](scc-integer-slice1-audit.md) を参照する。

監査で、static local参照名とprivate export、静的scalar cast、非constant初期化、array dereference、
pointer/compound literalの型情報、string storage、extern relocation、sizeofの未評価経路を修正した。
未接続のvariadic定義・呼出し・builtinは診断し、Slice 3まで利用を許可しない。

検証: compiler全体30 suite / 1530 testsが成功。その後の最終修正は関連6 suite / 623 testsで再検証した。
専用内訳はintegerTransport 149 / integerAbi 35 tests。CLI全6 suite / 24 tests、root build/typecheck、
通常check:pack、文書リンク・version・boundary・diff検査が成功した。
配布consumerでも両ABIのglobal/block-static要素address初期化と搬送を実行した。

Slice 1は100%、C1全体は1/4（25%）。次はSlice 2の整数演算・promotion/UAC・変換・一度評価を実装する。

## Slice 2 完了（2026-12-09）

canonical integer typeを算術・比較・bitwise・shift・conditional・固定引数・returnへ接続した。
signed/unsignedの比較、除算・剰余、算術/論理右shiftを使い分け、static initializerも同じ整数モデルでfoldする。
compound/incdecはlvalue addressと旧値を保存し、side-effectを一度だけ評価して格納型へ戻す。
使用するCPU helperだけをREL内のprivate codeへ生成し、IX/IY/SPと再入可能性を維持する。

[Slice 2監査](scc-integer-slice2-audit.md) は12項目すべてS（P=0、N=0）。
全49型組合せの5,488演算結果、490 compound結果、fixed seed 0x16c189の128結果を各ABIで確認した。
CPU helper 15 cases、再帰、conditional callback、pointer/null、static sizeofも検証した。
整数演算専用93 tests、関連10 suite / 1242 tests、最終sizeof接続後の4 suite / 426 tests、
CLI全24 tests、root build/typecheck、通常check:pack、文書・version・boundary・diff検査が成功した。
全体回帰で検出した単項address-ofの診断不具合は修正し、影響するparser/semantic/lowering/adapterを再実行した。

Slice 1/2は各100%、C1全体は2/4（50%）。次はSlice 3のuint/float変換、size_t・variadic・library連携を進める。

## Slice 3 完了（2026-12-09）

uint16/float相互変換、混在演算・比較・条件式、全7整数型へのcastと複合代入、
typed static foldingを接続した。C1のsize_tとsizeofはunsigned intとなる。
internal variadicでは整数を既定昇格し、printf/sprintfの整数formatとcallback・別TUのC1+floatを検証した。
static-frameでは固定引数のstring/ctype/stdlib/heap bridgeを扱い、variadicとcallbackの制約を維持する。
stringは32768-byte操作と65535 count、unsigned byte比較を実行し、heap/searchの容量上限を監査した。

[Slice 3監査](scc-integer-slice3-audit.md) は12項目すべてS（P=0、N=0）。
compiler全体32 suite / 1649 tests、その後の最終影響範囲4 suite / 304 tests、Slice 3専用27 tests、
CLI全6 suite / 24 tests、root build/typecheck、stack監査、check:packが成功した。
clean-install consumerでも両ABIのsize_t・uint/float変換とnative providerを実行した。

Slice 1～3は各100%、C1全体は3/4（75%）。次はSlice 4のraw/MSX・numeric選択・配布総合matrixを進める。

## Slice 4 完了（2026-12-10）

[platform・配布監査](scc-integer-slice4-audit.md) の12項目すべてS（P=0、N=0）。
CP/M/rawのarchive 128構成とsource runtime 16構成、MSX RAM/ROM全256構成を実行した。
numericの全8縮小配布でC1 install matrix 108構成、通常配布で32構成が成功した。
rootのbuild/typecheck/docs/test/packと、検証scriptの旧path修正後の独立したVSIX検証が成功した。
compiler 1800 tests、CLI 26 testsに加え、実Extension HostのLSP/DAPとVSIX同梱C1の両ABI実行も確認した。

Slice 1～4は各100%、C1全体は4/4（100%）。既定はlegacy16のまま、c89-16は明示選択とする。
