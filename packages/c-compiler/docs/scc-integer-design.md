# C1: 符号付き／符号なし整数モデル

更新日: 2026-12-08
状態: 型・変換・演算のhost基盤を実装中。実行出口を満たしたsliceは0/4（0%）。基盤だけではslice完了に加算しない。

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
