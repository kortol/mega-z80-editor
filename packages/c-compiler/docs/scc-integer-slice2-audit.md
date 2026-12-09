# C1 Slice 2: 整数演算・型変換の監査

更新日: 2026-12-09

対象は [C1 design](scc-integer-design.md) の固定8/16-bit整数モデル。
Slice 2完了。下表12監査項目のS/P/NはS=12、P=0、N=0（100%）。
Slice 2完了時点でC1全体は2/4（50%、slice等分）。現在の進捗は [C1 design](scc-integer-design.md) を参照する。

## 実装範囲

| 項目 | 内容 | 根拠 |
| --- | --- | --- |
| promotion / UAC | 全7型、49組合せ。char系とshortはint、unsigned shortはunsigned intへ昇格 | 独立BigInt matrix |
| 算術 | `+ - * / %`、単項`+ -`。signed除算はtoward-zero、remainderは被除数の符号 | 境界matrix、CPU helper |
| 比較 | `== != < <= > >=`。共通計算型でsigned/unsignedを選択し、結果はint 0/1 | 49組合せ、符号境界 |
| bitwise / shift | `& \| ^ ~ << >>`。shiftの計算型は左operandの昇格型 | 49組合せ、右shift・符号拡張 |
| 複合代入 | 全10 operatorで計算型を選び、格納型へ変換 | 7格納型×7右operand型 |
| prefix / postfix | scalar、array、pointer、field。式の値も格納型に従う | wrap境界、戻り値、side-effect count |
| 変換 | cast、assignment式、固定引数、parameterの更新、return、conditional | nested cast、char narrowing、関数呼出し |
| 制御・評価 | logical短絡、conditionalの選択branch、comma、lvalueの一度評価 | effectful index/field address |
| 静的定数 | canonical整数モデルで算術・比較・変換をfold。短絡と未選択branchの型も扱う | folded/runtime比較、未選択divide-by-zero |
| pointer | 型を保ったstep/difference、null/qualifier、compatible callbackのconditional | 両ABI、internal callback |
| helper ABI | DE=left / HL=right、AF/BC/DE/HL caller-clobbered、IX/IY/SP保存、mutable staticなし | 15 CPU harness cases |
| 設定・配布 | API、CLI、project、install済みconsumerでC1演算を選択 | integerIntegration / numeric-pack-probe |

算術・比較・bitwise・shiftのmatrixは、独立したBigInt計算を期待値とする。
49型組合せ×7境界vector×16演算＝5,488結果を各ABIで確認する。
compound matrixは7格納型×7右operand型×10演算＝490結果を各ABIで確認する。
fixed seed 0x16c189の32 vector×4演算＝128結果も各ABIで確認した。
compilerのintegerModel自身を実行結果のoracleには使わない。

## helperの配置

比較、乗算、signed/unsigned除算・剰余、算術／論理shiftは必要なものだけREL内へ生成する。
export、追加library選択、static scratch storageを要求しない。両TS ABIで共通のCPU契約を使う。
これによりnumeric featureを選択していないlite runtimeでも整数演算を実行できる。
未使用helperはimageへ入らない。既定legacy16の既存helper経路は維持する。

## 診断と境界

- signed overflow、範囲外の整数変換、signed最小値/-1はtarget拡張としてtwo's-complement wrap。
- 静的定数評価でdivide-by-zeroを診断する。定数shift countの負値・16以上も診断する。
  実行時のzero divisorや不正shift countは未定義入力であり、通常入力の演算契約に含めない。
- integer operatorに対するaggregate/function pointer等の不正operand、互換性のないpointer比較を診断する。
- Slice 2完了時点ではfloat・variadic・size_t/header/libraryは後続範囲。現在の対応は [Slice 3 audit](scc-integer-slice3-audit.md) を参照する。
- static-frameの再帰、automatic aggregate/array、callback等の既存制限は維持する。

実行テスト: [integerArithmetic.test.ts](../src/scc/__tests__/integerArithmetic.test.ts)。

最新の専用93 tests、CLI全24 tests、root build/typecheck、通常check:packが成功。
全体回帰で見つかったaddress-ofのparser不具合を修正し、関連10 suite / 1242 testsを再実行した。
最後のstatic sizeof接続は関連4 suite / 426 testsで再検証した。文書リンク・version・boundary・diff検査も成功。
clean-installしたconsumerでも両ABIのunsigned除算とnarrowing compound assignmentを実行した。
