# `@mz80/c-compiler`

SCC TypeScript C compiler、bundled C runtime、C-to-assembler translation を提供します。

## Owns

- SCC frontend と semantic/lowering pipeline
- `TsSccCompiler` / compiler adapter
- bundled CP/M、MSX BIOS、raw runtime assets と bundled headers
- C subset、ABI、array design の一次 documentation

この package は `@mz80/assembler` と `@mz80/core` の公開 API にだけ依存します。CLI compatibility や DAP は `@mz80/cli` の責務です。

## Public API

アプリケーションからは file-oriented `compileCFile`、または source-oriented
`compileCSource` を利用できます。どちらも `@mz80/core` の公開 `Logger` と
出力用の `tempDir` を受け取り、REL 出力を返します。SCC frontend の AST、parser
option、内部 diagnostic 実装には依存しません。

```ts
import { createLogger } from "@mz80/core";
import { compileCSource } from "@mz80/c-compiler";

const result = compileCSource(createLogger("normal", "example"), {
  source: "int main(void) { return 0; }\n",
  tempDir: "./.tmp/mz80-c",
});
```

## Development

C1は4/4 Slice（100%）を完了しました。固定8/16-bit整数モデルは `new TsSccCompilerAdapter({integerModel: 'c89-16'})`、
CLIの `--integer-model c89-16`、projectの `cc.integerModel` で選択できます。既定は `legacy16`。
signed/unsignedの7整数型、promotion/UAC、unsigned size_t、optional floatとの変換に対応します。
仕様と実行範囲は [C1 design](docs/scc-integer-design.md) と [platform監査](docs/scc-integer-slice4-audit.md) を参照してください。

A4は固定profileで4/4 Slice（100%）。`compileSccProgram`の`foreignInterfaces`と追加`inputFiles`、CLI/project設定を提供します。
native archiveには`createSccArchive`で型付きbridge/helperのmetadataを保持できます。
参照Small-C・複数TUの使用例は[A4 Slice 3監査](docs/scc-external-slice3-audit.md)、
CP/M/raw/MSX・numeric選択・配布/VSIXと実測値は[A4 Slice 4監査](docs/scc-external-slice4-audit.md)を参照してください。

```bash
pnpm --filter @mz80/c-compiler run build
pnpm --filter @mz80/c-compiler run test
pnpm --filter @mz80/c-compiler run test:integer-platforms
pnpm --filter @mz80/c-compiler run test:msx-integer
pnpm --filter @mz80/c-compiler run test:foreign-program
pnpm --filter @mz80/c-compiler run test:foreign-program-rebuild
```

## Runtime

full profileは `qsort` / `bsearch` を提供する。ts-internal comparator callbackで利用し、heapは不要。
sizeとABIの境界は [search design](docs/scc-search-design.md) を参照する。

`cc.runtime` または `mz80 cc` の `--runtime-platform`、
`--runtime-profile`、`--runtime-exit` で bundled runtime を選択できる。
対象 platform は `cpm`、`msx-bios`、`raw`、profile は `lite` と `full` である。構造化 runtime は
package 同梱の prebuilt CRT REL と、full profile 用 `MZ80AR1` archive を link する。
既存の `cpmcrt` / `cpmlibc` runtime name は互換 alias として残る。

`lite` は startup、終了、文字 I/O を提供する。`full` はこれに `<string.h>`、ASCII `<ctype.h>`、
限定 `<stdio.h>` format、`<stdlib.h>` subset を加える。bundled headers は `<assert.h>`、`<ctype.h>`、
`<stddef.h>`、`<stdarg.h>`、`<stdio.h>`、`<stdlib.h>`、`<string.h>`、`<mz80.h>` である。
`<stdarg.h>` は TS SCC の internal variadic ABI 専用で、external Z80SCC variadic ABI とは互換でない。

TS compiler の optional numeric module は `features` で fixed / bcd / float を独立に選択する。
既定は無効。CLI は `--runtime-feature <name>` を繰り返して指定する。
Q8.8、Q16.16 の四則演算・比較・整数変換・十進文字列の parse/format を提供する（N1 Slice 2）。
16桁・小数4桁 BCD も四則演算・比較・整数／文字列変換に対応する。
両 ABI の CP/M、raw、openMSX と縮小 tarball の clean-install 実行で検証する。
module ごとに header/archive を分離し、build/pack 時の
`MZ80_NUMERIC_MODULES=none` または `fixed,bcd,float` の部分集合で配布物からも除外できる。
通常配布は3 moduleのassetを同梱する。

F1は4/4 Slice（100%）を完了した。`float` は4-byte binary32の格納・型付き引数/戻り値・四則演算・比較・整数変換・文字列変換を提供する。
decimal literal は `1.25f` のように f/F を付ける。nearest-even、subnormal、NaN/∞、signed zeroを扱い、
compound assignmentとprefix/postfixも利用できる。`double`、`%f`、floatを可変引数へ渡す呼出しは未対応。
[3元連立方程式サンプル](docs/examples/float-equations3.c)を両ABIで実行でき、解・行交換・特異行列・残差を確認する。
`mz80_f32_v1_parse` / `mz80_f32_v1_format` はpointerで値を受け渡し、9桁の科学表記を出力する。
両TS ABIのCP/M検証と詳細な境界は [F1 design](docs/scc-float-design.md) を参照する。
raw、MSX RAM、16/32KiB ROM、startupも検証済み。16KiB ROMでは演算・搬送、32KiBでは文字列変換も検証する。

設定、bundled header、raw hook、MSX exit mode の詳細は
[docs/scc-runtime-guide.md](docs/scc-runtime-guide.md) を参照してください。

その他の仕様は [docs/README.md](docs/README.md) を参照してください。

## Target memory / startup

TS + structured runtime の `compileSccProgram` では `memory` と `startup` を指定し、
code/RAM 配置、stack/heap 予約、DATA copy、BSS clear、entry 選択、optional heap 初期化を利用できる。
CLI は `--target-config file.json`、project は `link.memory` / `cc.startup` を使う。
配置違反を link error とし、`.memory.json` を生成する。設定を省略した既存動作は維持する。
MSX primary-slot 16/32 KiB cartridge の header と初期化・caller context 復元も生成できる。
例と制限は [target/startup design](docs/scc-target-startup-design.md) を参照してください。
