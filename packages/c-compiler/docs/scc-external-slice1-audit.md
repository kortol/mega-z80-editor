# A4 Slice 1: 参照ABI・helper・ASM import基盤

更新日: 2026-12-10

対象は`z80scc-096-sp-v1`。Slice 1の判定対象は[A4 design](scc-external-interop-design.md)のA4-01～04。
typed bridge / callback policyの公開設定、CLI/project統合は後続Sliceの範囲である。

状態: A4-01～04はS=4 / P=0 / N=0、Slice 1は100%。A4全体は1/4 Slice（25%）。

## 実装した入口

```ts
const adapter = new ExternalSccCompilerAdapter({
  foreignAbi: 'z80scc-096-sp-v1',
  toolMode: 'wsl',
  dcppPath: '/mnt/c/Workspace/work/mega-z80-examples/Z80SCC/bin/dcpp',
  sccz80Path: '/mnt/c/Workspace/work/mega-z80-examples/Z80SCC/bin/sccz80',
});
const compiled = adapter.compileToRel(logger, { inputFile, tempDir });
// compiled.foreignAbi.profile / metadataFile
```

profile未指定の既存ExternalSccCompilerAdapterの動作は維持する。
指定時は参照banner・8文字identifier・section・helper・固定SP flagsを検査する。
identifier検査はcppへ渡す直接入力が対象。include先の元の長い名前は旧cppの短縮後に復元できないため、
その検査まで保証するものではない。8文字external名とcase衝突はinterface側でも検査する。
参照toolchainは別のstrict reference commandがbinary/sourceのhashを検査する。
ASM bannerだけをtoolの真正性の証明とは扱わない。

生成物は、元の`.scc.asm`、helperを分離した`.asm`、native MZ8R v2 `.rel`、
`.rel.abi.json`。metadataにはinput/preprocessed/ASM/objectのSHA-256、profile、helper namespaceと使用helperを記録する。
profile付きcompileは旧出力を除去し、cpp/compiler/translator/assembler/flags検査の失敗を新しいRELとして扱わない。

## 参照lockとsource build

正本は`src/scc/runtime/foreign/z80scc-096-sp-v1/reference.json`。
binary、SCC/PPのC/H/Makefile、元runtimeとpackage READMEのhashを固定した。
通常distributionはCPU helperとlockを同梱し、元compiler binaryは同梱しない。
fixtureとowned helper assetは`.gitattributes`でLFを固定する。

参照binaryはLinux ELF i386。64-bit hostで旧C sourceをそのまま64-bit buildすると
compiler実行に失敗したため、rebuildは32-bit host ABIを使う。これはZ80のtarget integer幅を広げる設定ではない。

1. lockに一致するZ80SCC treeを`MZ80_SCC096_ROOT`に指定する。
2. SCC/PPのC/Hだけを一時領域へ小文字file名でcopyする。元treeと既存objectを変更・使用しない。
3. gcc multilibと32-bit libc/development headersを用意する。
4. 各componentを`gcc -m32 -std=gnu89 -O -fcommon -w -I. -o ../bin/<tool> <sources>`でbuildする。
5. 元binaryとrebuildの両方で、固定元Cから同一golden ASMを生成し、CP/Mで結果を照合する。

`MZ80_SCC096_MODE`はWindowsで既定`wsl`、それ以外で`host`。root未指定時は既存の隣接examplesを参照する。
tool/source欠落やhash違いはreference commandを失敗させ、fixtureだけで代替成功しない。
ホストの実行形式・multilib環境の違いを無視してrebuildできたことにはしない。

## helper契約

元の`TEST/0CRT.ASM`からCPU helper部分を分離し、Ron Cainのruntime由来をassetへ記録した。
reset/vector、startup、interrupt設定、OS I/O、stack設定、DATA/BSS、etext/edata/brkendを含めない。
参照の28 helperと内部labelは、生成ASMのhashを含むmodule-private namespaceへ変換する。
複数foreign objectのhelperが衝突せず、TSの`.gchar`は従来のzero extensionを維持する。
現在は必要helperがあればCPU provider全体をprivateに含める。archiveの共有・抽出最適化はSlice 3で扱う。

| helper | 入力 | 結果・契約 |
| --- | --- | --- |
| gchar | HL=address | byteをsigned wordへ拡張してHL |
| sxt | A=byte | signed wordをHL |
| gint | HL=address | little-endian wordをHL |
| pchar / pint | DE=destination、HL=value | byte/wordを書込み。HL=value。pintはDEを1増加 |
| or / and / xor | DE=left、HL=right | bitwise結果をHL |
| eq / ne | DE=left、HL=right | equalityの0/1をHL、reference比較のflags |
| gt / le / ge / lt | DE=left、HL=right | reference signed比較の0/1。wrapped subtractionのsignを使用 |
| uge / ult / ugt / ule | DE=left、HL=right | unsigned比較の0/1。referenceのCF/Zを維持 |
| asr / asl | DE=value、HL=count | HL=shift結果。0..15を契約範囲とする |
| sub | DE=left、HL=right | HL=left-rightの下位16-bit |
| neg / com | HL=value | negation / complementをHL |
| lneg / bool | HL=value | logical not / truthの0/1をHL |
| mul | DE=left、HL=right | HL=積の下位16-bit |
| div | DE=dividend、HL=divisor | HL=quotient、DE=remainder。参照固有の符号規則を維持 |
| case | HL=switch値、stack return=table | `(value,label)` word pair。最後は`(defaultTarget,0)`。自分のreturn addressを消費してtargetへjump |

case以外のhelperは通常returnでSPを復元する。providerはIX/IYを使わず保持する。
一般foreign functionのregister契約はcaller-clobberedのままであり、helperの保持範囲を全関数へ拡大しない。
特記した値・比較flags以外のAF/BC/DE/HLの保存やflagsの意味は保証しない。
数値helperのdivide-by-zeroやCの範囲外shiftはこの互換検証の分母に含めない。

### 歴史的な挙動もprofile内へ閉じる

- signed比較はoverflowを補正しない。たとえばword 8000Hと7FFFHの差をwrapped signで判断する。
- divはremainderの符号もquotientの符号に合わせる。`7/-3`はquotient=-2、remainder=-1、`-7/-3`は2、1となる。
- これらをC1の正しいsigned比較・remainder規則へ混ぜない。参照profileは歴史的runtimeの機械語契約を保持する。

## token / relocation / format

helper・局所labelの変換はquoted dataとcommentを除くtokenに適用する。
`;`を含むstring、`.gchar`/`.1`/`$+5`/`#42`という文字データを維持する。
`$+5`はinstruction先頭へsynthetic labelを置き、`label+5`のnative relocationへ変換する。
hexadecimal `$ff`やquoted `$`、identifier中の`$`とは区別する。
既存labelとの衝突も避ける。元のORG/location更新の互換経路は維持するが、foreign profileはORG/外部CRT sectionを拒否する。

`verifyNativeForeignObject(file, sha256)`はMZ8R v2、module/section、内容hashを確認する。
`readForeignInterface(file)`は相対object pathをinterface directory基準で解決し、この確認を行う。
ASxxxx等のnative `.rel`やnative v1をこの新profileの証拠にせず、元ASMからmz80で再生成する。
既存の手書きnative object取込み全体をこの新しいgateへ無条件に切り替える変更ではない。

## interface schema v1

`validateForeignInterface()`はunknown field、未知profile/version、不正type、8文字を超えるexternal名、
予約名・case foldingの衝突、callback effectの矛盾、data容量とobject hashを検査する。
Slice 1の範囲はschema/readerまで。TS側のtyped bridgeは[Slice 2](scc-external-slice2-audit.md)で実装し、CLI設定の統合は後続Sliceで扱う。

```json
{
  "version": 1,
  "profile": "z80scc-096-sp-v1",
  "objects": [{"file": "probe.rel", "sha256": "0000000000000000000000000000000000000000000000000000000000000000"}],
  "imports": [{"local": "legacy_byte", "external": "extbyte", "returns": "int", "params": ["signed char"]}],
  "exports": [],
  "data": [],
  "effects": {"callbacks": "none"}
}
```

上のhashは実際のobject hashへ置き換える。local/external名を同一視せず、C1のversion付けを解除しない。
scalar型名はchar/signed char/unsigned char/short/unsigned short/int/unsigned int/void。
voidはreturnまたはpointerだけに使う。object pointerは`int *`や`const char *`の形、
既知callbackは`{"kind":"callback","returns":"int","params":["int"]}`で表す。
これはlocal facadeの型情報で、旧compilerがunsigned型や型付きprototypeを実装するという意味ではない。

data entryは`local/external/direction/type/count/readonly`を持つ。
directionはimport/export、typeはscalarまたはobject pointerのstring、countは正の個数で合計65535 bytes以下。
functionのvoid parameter、float/double、variadic/aggregate、callback型のdataは初期schemaで許可しない。
effects.callbacksはnone/declared/unknownの明示値。noneとexport/引数callbackの併用を拒否する。

## 継続検証

```powershell
pnpm --filter @mz80/c-compiler test -- foreignAbi.test.ts translateAsm.test.ts compileProgram.test.ts
pnpm --filter @mz80/c-compiler run test:foreign-reference
pnpm --filter @mz80/c-compiler run test:foreign-rebuild
```

fixtureは元C・実物生成ASM・identity JSONを一組として管理する。
`check-foreign-reference.cjs --update`は明示的にfixtureを再生成する開発用操作であり、通常checkは更新しない。
通常unit testはtoolなしでも動くが、Slice 1の完了判定にはstrictな実物reference/rebuildの成功も要求する。
現段階の実行probeはraw stack transportの宣言を使う。型付きfacade、managed callback/export、
static-frame outbound policyは[Slice 2](scc-external-slice2-audit.md)で実装した。調査段階の手書きprototypeだけを公開bridge対応済みと数えない。

## 完了検証（2026-12-10）

| 検査 | 結果 |
| --- | --- |
| workspace build / typecheck | 成功 |
| compiler全体 | 34 suites / 1,895 tests成功 |
| 最終namespace・現在位置式の変更後の対象回帰 | foreignAbi / translateAsm / compileProgramの3 suites / 102 tests成功 |
| CLI回帰 | 6 suites / 26 tests成功 |
| strict reference | lock検証・同一golden ASM再生成、2整数モデル×2 originの4 CP/M実行成功 |
| source rebuild | 32-bit GCCによるdcpp/scc再build・同一golden ASM再生成、同じ4 CP/M実行成功 |
| helper / ABI probe | signed byte全256値、28 helper、SP/IX/IY、pointer書込み、引数順、direct/indirect call、複数moduleのprivate helper分離成功 |
| clean-install package consumer | `pnpm run check:pack`成功。配布lock/helperからimportし、signed byteと再配置indirect callbackを実行 |
| docs / boundaries / versions / diff | local link・依存方向・公開version/entrypoint・`git diff --check`成功 |

compiler全体の1,895件は最後のnamespace・現在位置式の共通化前に実行し、その変更後に影響する3 suiteを再実行した。
build中のruntime artifactを実行テストが読むことを避け、packの再build完了後に最終CP/M検証を行った。
raw/MSX、numeric全選択、archive bridge、VSIXを含むA4全体の完了gateはSlice 4に残す。
今回のpackage consumerはimport基盤の確認であり、その総合matrixの代替とはしない。
`verify:dist`は現在のcheckoutでは実行を拒否する保護条件により未実施（CIまたはisolated worktree専用）。
rootの`check`一括実行・全package test・VSIXも今回の成功項目には含めない。

後続のplatform/numeric/配布/VSIX gateと計測は[Slice 4監査](scc-external-slice4-audit.md)で完了した。上記の件数・進捗は本Slice完了時の記録である。
