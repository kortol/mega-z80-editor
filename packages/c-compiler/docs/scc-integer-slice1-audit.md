# C1 Slice 1: 型・設定・搬送の監査

更新日: 2026-12-09

対象は固定8-bit char / 16-bit short・int / 16-bit pointerのC Subset。
`char`、`signed char`、`unsigned char`、`short`、`unsigned short`、`int`、`unsigned int`の7型を監査する。
全体設計と後続sliceは [C1 design](scc-integer-design.md) を参照する。

## 完了判定

Slice 1完了。下表の監査と全体回帰・配布検証を通過した。
監査項目のS/P/NはS=14、P=0、N=0で100%。C1全体の最新進捗は [C1 design](scc-integer-design.md) を参照する。
Sは対象契約の実行または既存制限の診断を確認済み、Pは確認中、Nは未接続を表す。
static-frameで禁止されている機能を実装済みに数えるものではない。

| 監査項目 | internal ABI | static-frame ABI | 状態・根拠 |
| --- | --- | --- | --- |
| canonical型、rank、literal、typedef、cast | 7整数型を区別 | 同じ型規則 | S: integerModel / integerParser / integerTransport |
| global、file static、初期化DATA・未初期化BSS | 7型の格納・読み出し | 同左 | S: storage audit、zero-fill/store |
| automatic、auto、register | 7型の初期化・搬送 | scalarを同様に検証 | S: auto/register audit。registerのaddress-ofは禁止 |
| block static、static-for、storageの参照名 | static symbolへ束縛して初期化 | 同左 | S: static locals、static-for |
| parameter、register parameter、return | 7型の境界値を搬送 | 同左 | S: identity、register parameter |
| packed struct・unionのscalar field | 7型、tag後の非整列wordも確認 | global fieldを実行 | S: storage audit。automatic record/copyは既存制限を診断 |
| 固定配列、array field、行descriptor | 1～4次元、全7型の4次元 | global/static storageを実行 | S: multidimensional / storage audit |
| automatic配列、配列形式parameter、aggregate copy | 7型を実行 | 既存制限の診断 | S: automatic arrays / packed copy |
| object pointer、pointer-to-pointer、qualifier | signedness/rank/constを保持 | 同左 | S: nested pointer、qualifier診断 |
| 静的なwhole-array・行・要素・field address | relocation後の値を読み出す | 同左 | S: static relocation。one-past addressは格納のみ |
| string、compound literal、明示pointer cast | global/automatic/staticを実行 | static storageを実行、automatic arrayは既存制限 | S: string / compound / bit cast audit |
| function pointer、array・struct・union内callback | 全7型、global/local/static/parameterを実行 | callback/間接呼出しを診断 | S: callback storage audit |
| extern objectと別TU callback | 全7型のextern subobject relocation、別TU call | 複数C TUを既存どおり診断 | S: integerAbi / staticFrame integration |
| API、実CLI、project config、ABI識別・配布 | 搬送設定を選択 | 同左 | S: CLI全24 tests、clean-install consumerを両ABIで実行 |

実行・診断テスト:

- [integerTransport.test.ts](../src/scc/__tests__/integerTransport.test.ts): 149 tests。
- [integerAbi.test.ts](../src/scc/__tests__/integerAbi.test.ts): 35 tests。
- [integerIntegration.test.ts](../../cli/src/__tests__/integerIntegration.test.ts): API、CLI関数、実CLI process、project build。
- [numeric-pack-probe.cjs](../tools/numeric-pack-probe.cjs): clean-installした配布物で両ABIを実行。

compiler全体30 suite / 1530 testsが成功。最終修正後の関連6 suite / 623 tests、CLI全24 tests、
root build/typecheck、通常check:pack、文書リンク・version・package boundary・diff検査も成功した。

## 修正した監査漏れ

- 型検査とrelocationで同じ静的address resolverを使い、行幅とpacked field offsetを一致させた。
- static localの参照を実際のstatic symbolへ束縛し、automatic storageの捕捉を診断する。
- 静的scalar castもcanonical整数型で評価する。非constant initializerをゼロとして出力しない。
- 配列dereferenceをアドレスのまま扱い、先頭2 byteをpointerとして誤読しない。
- pointer-to-pointer、compound literal、const elementのmetadataを維持する。
- string pointer用のstatic storageとextern objectへのrelocationを生成する。
- aggregate引数/戻り値、callback戻り値、register parameterを全7整数型で検証した。
- staticのsizeofはautomatic objectの型だけを問い合わせ、値を捕捉しない。未接続のvariadic実行は診断する。
- block staticをprivate symbolにし、別TUの同名private関数・static変数が衝突しないことをCP/Mで検証した。

## Slice 1の範囲外

整数演算・比較・promotion/UACの生成コード接続、compound/incdec、conditionalはSlice 2。
floatとの変換、variadic整数昇格、size_t/printf/heap/library監査はSlice 3。
raw/MSXと数値featureの組合せを含む総合検証はSlice 4。
未対応演算は診断し、legacyのsigned演算へfallbackしない。

static-frameの既存制限は [ABI document](scc-ts-binary-abi.md) に従う。
long、32-bit整数、double、VLA等への拡張や、既存C Subset/ABI制限の撤廃は本sliceに含めない。
