# A4 Slice 2: 型付き双方向bridge・data共有・callback制御

更新日: 2026-12-10

対象は`z80scc-096-sp-v1`。[A4 design](scc-external-interop-design.md)のA4-05～08を完了した。
SPNはS=4 / P=0 / N=0でSlice 2は100%。A4全体は2/4 Slice（50%）。
CLI/project・archive抽出は[Slice 3](scc-external-slice3-audit.md)で実装した。platform総合matrixはSlice 4の範囲。

## 公開入口と型検査

`TsSccCompilerAdapterOptions.foreignInterfaces`へ、Slice 1のinterface schema v1を渡す。
local名のprototype、exportする関数定義、data宣言をCソース側にも記述する。
manifestとC宣言の型を照合し、型付きentryとraw external名の間にbridgeを生成する。

```ts
const spec = readForeignInterface('/project/foreign.json');
const adapter = new TsSccCompilerAdapter({
  integerModel: 'c89-16',
  abi: 'ts-internal',
  foreignInterfaces: [spec],
});
compileSccProgram(logger, {
  inputFile: '/project/main.c', outputFile: '/project/main.com', com: true,
  runtime: { platform: 'cpm', profile: 'full' },
  libraries: spec.objects.map(object => object.file),
}, { compilerAdapter: adapter });
```

`readForeignInterface`はmanifestに相対のobject pathを絶対pathへ解決して返し、内容hashを検査する。
in-memory specのobjectsには絶対pathを要求し、adapterも再検査する。objectsが空なら呼出し側が
検証済みnative objectを別途link inputへ渡せる。自動link input登録やCLI path解決はSlice 3で統合した。
Slice 2のunit scopeは、そのspecに記述したlocal宣言・定義を要求する。Slice 3のprogram scopeは複数TUへ所有権を分離する。

import facadeは`__ts_foreign_v1_<local>`を使い、C1で必要な`__ts_i16_v1_`をさらに維持する。
通常のuser関数をforeignとして暗黙に許可したり、既存ABI混在検査を無効にしたりしない。
functionのlocal/external名は異なる名前を要求する。8文字制限はexternal名だけに適用する。
export bridgeは短いexternal entryからlocalの型付きentryへ呼出す。

固定引数のscalar、byte、object pointer、既知signatureのcallback引数を扱う。
引数数・signedness・pointee/const・variadicを検査し、単に同じ2-byte幅だから互換とは扱わない。
legacy16は既存のchar/intモデル、c89-16は7種類のcanonical整数型の意味を使う。
legacy16でsigned/unsigned/shortと綴っても独立型にはならず、C1の符号規則は付加しない。
aggregate、float/double、variadic、callbackを返す関数、callback内のnested callback型は対象外。

## 引数・return・stack

bridgeは元のcaller引数を読み、左から2-byte slotへcopyしてcalleeを呼ぶ。
caller所有の引数slotを直接書き換えず、copyしたslotだけを回収してreturnする。
HLはreturn、AF/BC/DEはcaller-clobbered。bridge自体はIX/IYを使用しない。
calleeがIX/IYを破壊する場合までbridgeの保持保証を拡張しない。

byte引数とbyte returnはlocalの宣言型に従って下位8-bitへ切り詰める。
plain/unsigned charはzero extension、C1のsigned charはsign extensionする。
たとえば`int read_byte(char)`→外部の`extbyte(char)`は、外部helperのsigned loadにより255が-1になる。
同じraw wordを`char narrow(int)`のreturnとして受ければ255になる。外部CPU helperの意味は変更しない。

引数n個、callback引数k個なら、bridge内の追加stackはcopy引数2n、旧binding保存2k、
calleeのreturn address 2 bytes。callback先のframe・thunk自身のcopy・入れ子呼出しは別途必要。

## 同期callbackと再入

callbackを持つspecには次を明示する。

```json
"effects": {"callbacks": "declared", "callbackLifetime": "call"}
```

callback pointerの有効期間は、そのbridge呼出しがreturnするまで。
外部がpointerを保持して後から呼ぶ経路、非同期/interrupt呼出し、longjmpによるframe脱出は対象外。
effect/lifetimeはinterface作成者の契約であり、任意binaryを逆解析して動作を証明するものではない。

各callback引数に2-byteのprivate binding slotとsignature付きthunkを生成する。
bridgeは以前の接続先をstackへ保存し、今回のtargetを登録してthunkをcalleeへ渡す。
thunkが引数・returnを正規化し、call終了時に以前の接続先を復元する。
同じbridgeへ入れ子で再入しても、外側のcallback targetとcaller localsを維持できる。
import側とexport側の両方で同じ仕組みを使い、foreignから受けたcallbackもTS側の型付きpointerへ接続する。

## data共有

data entryのlocal名をexternal名へ明示的に対応させる。
scalar、1次元配列、object pointerを扱い、方向、要素型、個数、readonlyをC宣言と照合する。
importはextern宣言、exportは外部公開の定義を要求し、static定義を公開しない。
DATA/BSS、address initializer、配列要素・pointer経由の読み書きも同じsymbolへ接続する。
readonlyはdata objectのconst契約であり、pointerが指す先のconstとは区別する。

## static-frame policy

`effects.callbacks: "none"`の固定引数outboundだけを許可する。
callback引数、inbound function export、effect unknown/declaredを拒否する。
frameを公開しないglobal DATA/BSSの共有はimport/exportとも許可する。
既存の間接call、function pointer object、再帰の禁止を維持する。
stack ABI用bridgeへ値をcopyしてから外部へ渡すため、static parameter blockを外部に公開しない。

## 実物toolと継続検証

```powershell
pnpm --filter @mz80/c-compiler test -- foreignBridges.test.ts foreignAbi.test.ts staticFrame.test.ts integerAbi.test.ts
pnpm --filter @mz80/c-compiler run test:foreign-bridges
pnpm --filter @mz80/c-compiler run test:foreign-bridges-rebuild
```

`z80scc096-bridges` fixtureは元C、実物生成ASM、consumer C/interface/期待値、identityを一組で管理する。
identityはtool/source lockに加えconsumer内容もhashへ結び付ける。
再生成は`check-foreign-reference.cjs --bridges --update`で明示的に行う。
通常reference checkは更新せず、不足tool/hash違い/ASM差分/実行不一致を失敗とする。

参照Small-Cはグローバル初期化と定義済み関数名のvalue取得に制約がある。
foreign dataは呼出しで初期化し、callbackはpointer変数として運ぶK&Rコードで検証する。
legacy16の独立した比較helperが不要なよう、再入probeの分岐は減算とtruth判定を使う。
これはTSの比較helper対応や、旧compiler全体のC89対応を追加したという意味ではない。

## 完了検証

| 検査 | 結果 |
| --- | --- |
| compiler全体 | 35 suites / 1,924 tests成功 |
| 最終parser・byte/word境界・global callback pointer等の回帰 | parser/semantic/lowering/compiler/ABI/importを含む11 suites / 1,053 tests成功 |
| 最終static-frame global data policy | foreignBridges/staticFrame/integerAbiの3 suites / 78 tests成功。Slice 2専用は34 tests |
| workspace build / typecheck | 成功。最後のglobal data許可条件・入力欠落時cleanupの変更後にもcompilerのTypeScript成果物を再生成 |
| CLI | 6 suites / 26 tests成功 |
| 実物reference | 同一golden ASM/consumer hashを照合。legacy16/c89-16 × origin 100H/2100Hの4 CP/M実行成功 |
| source rebuild | hash固定のC/Hから32-bit dcpp/sccを再build。同一ASM・同じ4 CP/M実行成功 |
| Slice 1 reference | 既存の実物tool・golden・4 CP/M実行の回帰も成功 |
| clean-install consumer | `pnpm run check:pack`成功。配布済みAPI/helperだけで両整数モデルの型付きimport/export・byte callbackを実行 |
| docs / boundaries / versions / diff | local link・依存方向・公開version/entrypoint・`git diff --check`成功 |

全体1,924件の後にword境界/global callback pointer、関数名の型token境界、static-frame global dataの
追加・修正を行い、上記の影響範囲を再実行した。`int`で始まる関数名を型名の続きとして読み落とさないよう補正した。
最終のglobal data許可条件は関数callback禁止を維持し、両ABI・両整数モデル・2 originでDATA/BSS共有を検証した。
package検証は最後のglobal data許可条件・入力欠落時cleanupの修正前に実行し、修正後は上記78件とTypeScript再生成で確認した。
runtime artifactのbuildと実行テストを同時に行わず、pack完了後に最終reference/runtime検証を行った。

Slice 2の実装箇所は`foreignBridges.ts`、TS adapterとparser/semantic/loweringの接続、interface reader、
実物reference runner、配布consumer。原Cからの自動生成fixtureと独立ASM callerの双方で検証した。
rootの`check`一括実行・全package test・raw/MSX/VSIXを今回の完了項目へ加算しない。
このprofileの総合platform/配布gateはSlice 4に残す。複数TUとarchive/CLI/project統合は[Slice 3](scc-external-slice3-audit.md)で追加した。

後続のplatform/numeric/配布/VSIX gateと計測は[Slice 4監査](scc-external-slice4-audit.md)で完了した。上記の件数・進捗は本Slice完了時の記録である。
