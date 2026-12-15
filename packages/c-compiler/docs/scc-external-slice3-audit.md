# A4 Slice 3: CLI/project・archive・複数TU統合

更新日: 2026-12-10

対象は`z80scc-096-sp-v1`。[A4 design](scc-external-interop-design.md)のA4-09～12を完了した。
SPNはS=4 / P=0 / N=0でSlice 3は100%。A4全体は3/4 Slice（75%）。
raw/MSX・numeric全選択・VSIXの総合matrixはSlice 4。

## 共通の設定入口

| 入口 | 設定 |
| --- | --- |
| `compileSccProgram` | `compiler: 'ts'`、`integerModel`、`tsAbi`、`foreignInterfaces`、追加TUの`inputFiles` |
| `compileCFile` / `compileCSource` | `integerModel`、`foreignInterfaces`、`foreignMode: 'program'`でarchive用TUを生成 |
| CLI `cc` | `--foreign-interface <path>`と`--source <path>`を繰り返す |
| project | `cc.foreignInterfaces`にmanifest pathの配列を指定 |
| 外部library生成 | `scc-lib --foreign-abi z80scc-096-sp-v1` |
| native archive生成 | CLI `ar`または`createSccArchive`。compiler metadataをmemberへ保存 |

共通の`loadForeignInterfaces`がschema/profile、名前のcase folding、object形式・SHA-256を検査する。
standalone CLI/APIのmanifest pathはcwd基準、project設定は`mz80.yaml`のdirectory基準。
object/archive pathはmanifestのdirectory基準で絶対pathへ解決する。
in-memory specのobject pathは絶対pathを要求する。

projectのtarget配列はglobal設定を置き換え、`[]`で継承を解除する。
`build --foreign-interface`はcwd基準のpathへ解決し、その配列でtarget設定を置き換える。
CLI overrideだけでforeign設定を有効にした場合も、同名basenameの既定object pathを分離する。
明示したobject path同士の衝突は診断する。

`foreignInterfaces`はTS compiler用、`foreignAbi`は外部Small-Cの生成・取込み用である。
TS側の既存ABI/model検査や、static-frameの単一C TU制限を維持する。

## CLIの使用例

まず外部のCをnative archiveへ変換する。Windows/WSLでは`--wsl`とLinux側tool pathを指定する。

```powershell
mz80 scc-lib foreign.lib old-a.c old-b.c --foreign-abi z80scc-096-sp-v1 --wsl --dcpp /path/to/dcpp --sccz80 /path/to/sccz80
Get-FileHash foreign.lib -Algorithm SHA256
mz80 cc main.c app.com --compiler ts --integer-model c89-16 --foreign-interface ffi.json --source worker.c -I include --runtime-platform cpm --runtime-profile full --map
```

archiveのSHA-256をinterfaceの`objects`へ記録する。再生成で内容が変わればhashも更新する。
元のASxxxx objectをnative RELと同一視しない。import経路は旧C→参照compiler ASM→mz80 REL→native archive。

```json
{
  "version": 1,
  "profile": "z80scc-096-sp-v1",
  "objects": [{"file": "foreign.lib", "sha256": "0000000000000000000000000000000000000000000000000000000000000000"}],
  "imports": [{"local": "read_byte", "external": "extbyte", "returns": "int", "params": ["char"]}],
  "exports": [],
  "data": [],
  "effects": {"callbacks": "none"}
}
```

上のhashは実際の値へ置き換える。TS側headerに`int read_byte(char);`を宣言する。
byte、const、callback lifetimeの契約は[Slice 2](scc-external-slice2-audit.md)と同じである。

```yaml
cc:
  compiler: ts
  integerModel: c89-16
  foreignInterfaces: [ffi.json]
  includeDirs: [include]
  runtime: {platform: cpm, profile: full}
link: {com: true, orgText: 100H, map: true}
targets:
  app:
    output: build/app.com
    modules: [main.c, left/worker.c, right/worker.c]
```

## APIとTU所有権

```ts
const result = compileSccProgram(logger, {
  compiler: 'ts', integerModel: 'c89-16', tsAbi: 'ts-internal',
  inputFile: 'main.c', inputFiles: ['left/worker.c', 'right/worker.c'],
  foreignInterfaces: ['ffi.json'], includeDirs: ['include'],
  outputFile: 'app.com', com: true, map: true,
  runtime: {platform: 'cpm', profile: 'full'},
});
// result.relFile は先頭TU、result.relFiles は全TU。
```

`inputFiles`は先頭`inputFile`に追加するTUで、重複pathを拒否する。
program APIとprojectはprogram scopeの登録を使い、各TUが全manifest entryを宣言する必要はない。
そのTUに存在する宣言は型検査し、import bridgeをTU固有のentryへ接続する。
export bridgeは関数定義を持つTUだけに生成する。別TUのprototypeだけでは二重生成しない。
data exportも定義を持つTUが所有し、他TUのextern参照を同じexternal symbolへ接続する。

TUのstage/module/import名はsource pathのhashで分離する。
共有headerのextern宣言と同TUの定義は一つのobjectへまとめ、型・配列長の衝突を拒否する。
未指定長のextern配列はmanifestのcountで共有layoutを検査する。
別TUの関数アドレスはextern relocationにし、実行中のcallback渡しと静的pointer初期化の双方を扱う。

`TsSccCompilerAdapter`とfile/source APIの既定`foreignMode: 'unit'`はSlice 2の登録規約を維持する。
複数TUやTS worker archiveを直接作る場合は`foreignMode: 'program'`を指定する。
program APIのoptionsと注入adapterの両方にforeign設定を指定して曖昧にせず、一方へ集約する。

## Native archiveとmetadata

TSの生成objectには`.rel.foreign.json`、参照Small-Cの生成objectには`.rel.abi.json`を出力する。
内容SHA-256、profile、integer model/ABI、型付きbindingやprivate helper namespaceを記録する。
profile付きbackendを切り替える際は、以前のbackendのcompanion metadataを除去する。
compile失敗時に以前のRELやmetadataを今回の成果物として扱わない。

`createSccArchive`とCLI `ar`はnative `MZ80AR1`のmemberに、任意のcompiler-owned `scc` metadataを保存する。
native loaderは従来どおりRELを読み、compiler preflightがmetadataとmember bytesのhashを照合する。
同名basenameのmemberはarchive内で一意の名前にする。CPU providerとTS bridgeの所有権を失わない。
既知のmanaged import entryを持つmemberからmetadataが失われた場合は再archiveの方法を示して拒否する。
TS worker archiveは`createSccArchive`またはCLI `ar`で作成する。

coreの`resolveLinkInputs`は実際のlinkと同じ遅延archive抽出を公開する。
preflightは選択されたmemberの重複symbol、profile、integer model/ABI、型契約、必要relocationを検査する。
未選択memberの参照やmetadataを、使用中memberのABI違反として扱わない。
ただし互換entryが不足する場合の既存TS ABI混在診断には、archive内の候補定義も使う。

外部providerのCPU helperはmodule-privateを維持する。同時に2個のforeign providerを抽出しても、
TSのzero-extending char helperやもう一方のproviderへ接続しない。
archive抽出はTU単位であり、provider内の28 helperや未呼出し関数を個別に除去する最適化ではない。
選択されたmemberに含まれるcallback先のrelocationも解決する必要がある。
static-frame用のoutbound-only libraryはcallbackを持つTUから分ける。

未注記の手書きnative ASMはmanifest作成者の契約として扱い、参照compilerやTS metadataの実証とは区別する。
manifest/hashは任意の外部コードの振舞いを逆解析する仕組みではない。

## 実物toolと診断corpus

```powershell
pnpm --filter @mz80/c-compiler test -- foreignProgram.test.ts foreignBridges.test.ts foreignAbi.test.ts staticFrame.test.ts
pnpm --filter @mz80/cli test -- foreignIntegration.test.ts
pnpm --filter @mz80/c-compiler run test:foreign-program
pnpm --filter @mz80/c-compiler run test:foreign-program-rebuild
```

実物checkはS1/S2の原Cを公開`scc-lib`でcompileし、同一golden ASMとsource/tool hashを確認する。
`program.json`と両fixtureを`program-identity.json`へ結び付け、更新は
`check-foreign-program.cjs --update`で明示的に行う。通常checkはfixtureを更新しない。
`MZ80_SCC096_ROOT` / `MZ80_SCC096_MODE`と32-bit rebuild手順はSlice 1と共通。

CLIの追加TU、project、TS callback archiveの3経路を、legacy16/c89-16・origin 100H/2100Hで実行する。
元binaryとsource rebuildのそれぞれ12 CP/M実行で、再入callback、DATA/BSS/pointer共有、C1の型付きentry、
8文字external名と長いlocal名、2 foreign helper providerとTS helperの分離を確認する。

独立ASM callerではAF/BC/DE/IX/IYを破壊するcalleeを使い、HL return、callerの値、stack sentinelとSP復元を照合する。
0/1/127/128/255/256/32767/32768/65535、負値、非対称引数、全byte値の基礎vectorはS1/S2 suiteを継続する。
未知profile、型/所有権・modelの不一致、重複/case衝突、形式/hash、未提供symbol、helper共有、metadata喪失、
backend変更後の失敗時成果物をdiagnostic corpusとして検査する。

## 完了検証

| 検査 | 結果 |
| --- | --- |
| compiler全体 | 36 suites / 1,950 tests成功 |
| 最終program/bridge/ABI/library回帰 | 7 suites / 197 tests成功。Slice 3専用は21 tests |
| CLI全体 | 7 suites / 31 tests成功。公開CLI/project統合の5 testsを含む |
| core周辺 | linker / REL parser / public contractの3 suites / 6 tests成功 |
| workspace build / typecheck | 成功。最後の入力出力guardの変更後にもcompilerのTypeScript成果物を再生成 |
| 実物reference | 原Cから公開`scc-lib`で同一ASMを生成。3経路×2整数モデル×2 originの12 CP/M実行成功 |
| source rebuild | hash固定の32-bit source buildを使用。同一ASM・同じ12 CP/M実行成功 |
| clean-install consumer | `pnpm run check:pack`成功。installed API・CLI/project・3 TU・TS callback archive・2 private CPU providerを両整数モデルで実行 |
| docs / boundaries / versions / diff | local link・依存方向・公開version/entrypoint・`git diff --check`成功 |

全体1,950件の後にmanaged metadata喪失の診断とcase違いの入力出力guardを追加し、
最終197件・workspace型検査・TypeScript再生成・実物/rebuildの各12 CP/M実行で確認した。
package検証は最後のcase違いguardの修正前に実行し、修正後は上記の最終回帰で確認した。
runtime artifactのbuildと実行テストを同時に行わず、pack完了後に最終reference/runtime検証を行った。

主な実装箇所は`foreignProgram.ts`、program/file APIとadapter、CLI/project、native archive metadata、
coreのarchive選択APIとTS ABI preflight。従来のABI不一致診断を残し、選択memberに基づく検証へ接続した。
rootの`check`一括実行・全package test・raw/MSX/VSIXを今回の成功項目へ加算しない。
参照profileの総合platform/numeric/配布/VSIX gateと計測はSlice 4に残す。

後続のplatform/numeric/配布/VSIX gateと計測は[Slice 4監査](scc-external-slice4-audit.md)で完了した。上記の件数・進捗は本Slice完了時の記録である。
