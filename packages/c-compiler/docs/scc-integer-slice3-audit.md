# C1 Slice 3: float・size_t・variadic・標準ライブラリ連携の監査

更新日: 2026-12-09

対象は [C1 design](scc-integer-design.md) のopt-in `c89-16`。
Slice 3の完了条件は下表12項目。SPNでの進捗度合はS=12、P=0、N=0（100%）。
Slice 3完了時点のC1全体は3/4（75%、slice等分）。現在の進捗とplatform総合検証は [Slice 4 audit](scc-integer-slice4-audit.md) を参照する。

## 実装と実行根拠

| 項目 | 実装内容 | 根拠 |
| --- | --- | --- |
| uint16 → float | private `from_uint`。32768～65535を負数へ再解釈しない | uint16全65536値の独立DataView oracle、CP/M境界10値×両ABI |
| float → 整数 | private `to_uint`、既存`to_int`から7整数型へnarrowing | 9境界値×7型、static initializerとruntime、両ABI |
| 特殊値 | NaN/∞/範囲外はsigned word -32768、unsigned word 65535 | hostとCP/Mのsentinel、負小数のtoward-zero、両ABI |
| 混在演算 | unsigned値の数学的な値をbinary32へ変換。比較・条件式・引数・returnも接続 | 65535Uとの加算、比較、条件式、float関数の両ABI実行 |
| 複合代入・更新 | 整数左辺とfloat右辺、float左辺とunsigned右辺。左辺は一度評価 | pointer/arrayの呼出し回数、prefix/postfix、両ABI |
| 定数計算 | integer kernelとexact binary32 kernelを使うtyped static folding | 7型へのcast、uint/float混在static initializerとruntime一致 |
| size_t / sizeof | C1のみunsigned int。sizeof式にもunsigned metadata | `sizeof(char)<-1`、65535Uとの比較、header・CLI/config |
| header / native bridge | stringのsize_t・const/void pointer宣言。既知provider名維持、固定引数APIのstatic-frame bridge | strlen、memset/memcpy/memmove/strncmp/strxfrm、heap、両ABI |
| variadic | internal ABIの2-byte slotへ整数昇格。char系/short→int、unsigned short→unsigned int | va_argの回収、variadic callback、%d/%u/%x/%c出力。非昇格型のva_argとstatic-frame variadicを診断 |
| string容量・比較 | 16-bit count/length。比較はunsigned byte差を16-bitへ拡張 | 32768-byte memset/memmove/strlen、65535 countで早期停止、0xFF対0x01、両ABI |
| heap / search容量 | heap上限を維持。searchはcount・width・積が32767以下か乗算overflow前に検査 | 32768/65535 allocation拒否、qsort/bsearchのunsigned要素、積overflowでcallback未呼出し |
| ABI / 配布 | C1+float合成prefix、numeric provider名、選択時だけfloat helperをlink | internal別TU+callback、両ABI CLI/project、installed tarball consumer |

主な実行テストは `src/scc/__tests__/integerIntegration3.test.ts`、
`packages/cli/src/__tests__/integerIntegration.test.ts`、
配布consumerは `tools/numeric-pack-probe.cjs`。

## 利用できる範囲と制限

- `float`は引き続きoptional。整数演算とsize_tのためのnumeric feature指定は不要。
- float→整数の範囲外処理はtarget拡張。有効な65535とunsigned error sentinelは区別できない。
  8-bit変換は対応するword変換の下位8-bitを保存し、signed charなら符号拡張する。
- internal ABIのfloat固定引数は利用できる。variadicのfloatはdoubleへの既定昇格が必要なため診断する。
  `va_arg(float)`も診断し、`printf`の`%f`やdouble対応は追加していない。
- static-frameは固定引数のnative bridgeのみ。variadic、callback、automatic aggregate/array等の従来制約を維持する。
  qsort/bsearchの検証はinternal ABIで行う。
- size_tは65535を表現できるが、実在するobjectとaddress space内に収まる範囲でAPIを使う。
  heapは32767-byte arenaまで。qsort/bsearchはcount/width/総byte数32767までで、
  上限超過はqsortが何もせず戻り、bsearchがNULLを返す。
- `printf`の戻り値0、`sprintf`のbuffer addressを返す従来契約は維持する。C標準の出力文字数対応は別課題。
- legacy16のsize_t aliasと既存の型解釈は維持する。runtime bootstrapもlegacy16を使用する。

## 検証コマンド

```powershell
pnpm --filter @mz80/c-compiler test
pnpm --filter @mz80/cli test -- integerIntegration.test.ts
pnpm run build
pnpm run typecheck
node packages/c-compiler/tools/check-fixed-stack.cjs float
pnpm run check:docs
pnpm run check:pack
```

CP/M実行は生成RELとbundled archiveをlinkし、Z80DebugCoreのBDOS終了と結果のmemory/outputを確認する。
hostのuint16全数oracleはCPU実行全数検査とは区別する。

## 検証結果

- compiler全体: 32 suite / 1649 tests成功。その後のfloat複合代入の診断・全7型テスト追加と整理を含む最終影響範囲は4 suite / 304 tests成功。
- Slice 3専用: 27 tests成功。CP/Mの両ABI、internalのvariadic/callback・別TU、禁止範囲の診断を含む。
- CLI全体: 6 suite / 24 tests成功。C1+floatをAPI・CLI・project config・実CLI processで両ABI実行。
- root build/typecheck、文書リンク、package boundary、diff検査が成功。
- float helperの静的stack監査が成功。from_uint 48 bytes、to_uint 28 bytes、mutable storageなし、SP平衡。
- check:pack成功。clean-installしたconsumerで両ABIのC1+size_t+floatとnative providerを実行。
