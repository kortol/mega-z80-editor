# C1 Slice 4: platform・numeric選択・配布総合検証

更新日: 2026-12-10

対象は [C1 design](scc-integer-design.md) の固定8/16-bit `c89-16`。
Slice 4完了。下表12項目のSPNでの進捗度合はS=12、P=0、N=0（100%）。
C1全体はSlice 1～4完了の4/4（100%、slice等分）。以下の対象範囲・既存制限は維持する。

## Matrixと判定条件

| 項目 | 構成・判定 |
| --- | --- |
| CP/M / raw | 2整数モデル × 8 numeric選択 × 2 ABI × 2 profile × 2 platform = 128実行 |
| source runtime | numeric none/all × 2モデル × 2 ABI × CP/M/raw = 16実行。archiveと別にsourceをassemble/link |
| MSX RAM | 2モデル × 8選択 × 2 ABI × 2 profile × halt/return = 128実行 |
| MSX ROM | 同じ128構成を32 KiB cartridgeとして実行 |
| DATA / BSS | pointerを含む初期DATA、起動直前に0xA5で汚染したBSS、global array/packed fieldを検査 |
| startup / return | fullでは予約heapからcalloc/realloc/free。RAMはSP/IX/IY、ROMはさらにpage2 slotの復元。haltではreturn marker未到達 |
| numeric分離 | none/fixed/bcd/float/各pair/all。mapで選択providerの有無を検査。C1は外部整数helper不要 |
| 配布8種類 | noneを含む8 manifestでprepack、asset有無、未同梱featureの診断、実際に非選択sourceを除いたfixture build |
| install後の実行 | 各配布の全feature subset × 両ABI × lite/fullでC1共通probe。旧モデルのnumeric consumerも同じ選択数 |
| CLI / project | API、CLI、project config、実CLI processでC1+float。既定/target overrideとABI診断を回帰検証 |
| root check | build/typecheck/version/boundary/docs/test/pack/VSIX |
| 計測・文書同期 | 共通probeのimage/TEXT/DATA/BSSを記録。Feature Plan/ABI/Subsetと対象外を同期 |

numeric選択は8種類のpower setを使う。各matrixのモデルは `legacy16` / `c89-16`、
ABIは `ts-internal` / `ts-static-frame`、profileは `lite` / `full`。

## 共通ソースと検証環境

[`integer-platform-probe.c`](examples/integer-platform-probe.c) はC1のvolatile uint16除算・右shift・
signed byte昇格、全幅の関数引数/return、packed field、多次元配列と静的要素pointer、
sizeof/size_t、uint16/float、fixed/BCD変換、heap/stringの結果を検査する。
host testでは8 wordの期待値をCソースと独立に照合する。MSXでも全内部検査の成功後だけ
`completed=1`、`calls=1`と画面の`C1OK`を出す。

rawはテスト用のputc/getc/exit hookをRELで供給し、Z80DebugCoreのCP/M BDOSへ接続する。
実機のserial/keyboard I/Oを検証したものではない。

MSXはopenMSXのC-BIOS_MSX1で実行する。RAMはpage3と同じprimary RAM slotをpage1/2へmapし、
4030Hにロード、DATAはC000H。ROMは4000H、32 KiB、初期DATAはROMからRAMへcopyする。
両者ともheap D000H/0800H、stack top EF00H/0400Hを予約する（heapはfullのみ）。
RAM検証launcherはCF00Hを使い、BSSが侵入しないことをlink reportから検査する。

legacy16は従来の外部comparison/shift helper ABIを維持し、検証fixtureがhelperを供給する。
legacyの計算型・byte loadの期待値はC1とは区別する。C1にはこのfixtureをlinkせず、
numeric無効時もprivate integer helperだけで動くことを確認する。
legacyの未提供division helperを追加実装したものではない。

## 実測値

CP/M archive、internal ABI、共通probeのCOM image bytes。モデルごとに検査内容が異なるため、
表の差を同一プログラムの性能差や一般的なcode size overheadとは扱わない。

| model | lite / none | full / none | lite / all | full / all |
| --- | ---: | ---: | ---: | ---: |
| legacy16 | 1086 | 3680 | 15291 | 17995 |
| c89-16 | 1462 | 4208 | 15822 | 18698 |

このall probeは16 KiBを超えるため、MSX RAMはpage1/2の32 KiB、ROMは32 KiBを検証対象とした。
任意の組合せが16 KiB cartridgeへ収まることは保証しない。ROM image bytesとTEXT使用量も区別する。
cycle性能の比較測定はこの完了基準に含めない。

縮小配布の検証時に記録したtarball bytesとC1 install matrix数。
サイズは監査文書の追記前の測定snapshotであり、公開サイズの固定値ではない。
各配布の全subsetを両ABI・lite/fullで実行した合計は108構成。

| 同梱numeric | tarball bytes | C1 install構成数 |
| --- | ---: | ---: |
| none | 291683 | 4 |
| fixed | 338057 | 8 |
| bcd | 335190 | 8 |
| float | 388246 | 8 |
| fixed+bcd | 380890 | 16 |
| fixed+float | 434846 | 16 |
| bcd+float | 431399 | 16 |
| fixed+bcd+float | 476937 | 32 |

openMSX全256構成の実測（byte）。各行は64構成で、両ABI・profile・選択・exitの最小/最大を示す。

| model / placement | TEXT最小 | TEXT最大 | DATA最大 | BSS最大 |
| --- | ---: | ---: | ---: | ---: |
| legacy16 / RAM | 1064 | 17897 | 92 | 343 |
| legacy16 / ROM | 1092 | 17940 | 92 | 343 |
| c89-16 / RAM | 1389 | 18571 | 87 | 355 |
| c89-16 / ROM | 1417 | 18614 | 87 | 355 |

## 再現コマンド

```powershell
pnpm --filter @mz80/c-compiler run test:integer-platforms
pnpm --filter @mz80/c-compiler run test:msx-integer
pnpm --filter @mz80/c-compiler run test:numeric-builds
pnpm run check
```

インストール済みVS Codeが更新中の場合は、次の独立したportable test hostを使える。
cacheは無視対象の`.tmp/vscode-test`に置き、テストのworkspace/user dataは分離する。

```powershell
$env:MZ80_VSCODE_TEST_DOWNLOAD='1'
pnpm run check:vsix
```

MSXは `MZ80_OPENMSX` または既定の `C:\Program Files\openMSX\openmsx.exe` を使う。
runtimeを読む実行matrixと、runtimeを再生成するbuild/pack/numeric-buildsは同時実行しない。
MSX matrix内の独立したemulator実行は2件ずつ行う。

## 検証結果と修正

- CP/M/rawのarchive 128構成とsource runtime 16構成、合計144 tests成功。root regression内でも再実行した。
- openMSXのRAM 128・ROM 128、合計256構成が成功。BSS汚染、DATA/静的pointer、起動heap、halt/returnと呼出し元の復元を確認した。
- numeric全8縮小配布のprepack・clean install・物理的source除外fixtureが成功。C1 install matrixは合計108構成成功。
- 通常配布のcheck:packも成功し、C1の全8 subset × 両ABI × lite/fullの32構成をinstall後に実行した。
- root checkのbuild/typecheck/version/boundary/docs/test/pack工程は成功。core 16 suite / 85 tests、assembler 47 suite / 574 tests、compiler 33 suite / 1800 tests、CLI 6 suite / 26 tests。assemblerには既存の13 skippedがある。
- root check最終のVSIX工程で再編前のtools参照3か所を検出して修正した。VS Code本体の更新lockは独立した公式archiveのportable hostで回避し、修正後のcheck:vsixが成功した。全体checkを最初から再実行した結果とは区別する。
- VSIXから同梱APIだけをrequireし、C1の整数演算・size_t・uint/floatを両ABIでCP/M実行した。実際のExtension HostでLSP diagnostics/semantic tokensとDAP launch/stopも成功した。
- 文書リンク・diff検査を最後に再実行した。

共通probeで見つかった`out[0]=(rows[0][0]+=2)`のparser不具合を修正した。
array compound assignmentは文全体の貪欲regexでなく、最上位の代入先だけを解析する。
新旧モデルの144 testsとcompiler全体回帰が修正後に成功した。

## 完了後も維持する境界

- opt-inの8/16-bitモデル。既定はlegacy16で、full ISO C・long・32-bit整数・double・外部ABI互換を含めない。
- static-frameのvariadic/callback/recursion/automatic aggregate等の禁止範囲を維持する。
- floatの既定variadic昇格とprintf `%f`は未対応。heap/searchの32767-byte容量制限を維持する。
- 対応storageと整数演算の詳細は [Slice 1](scc-integer-slice1-audit.md)、[Slice 2](scc-integer-slice2-audit.md)、
  float/library境界は [Slice 3](scc-integer-slice3-audit.md) を参照する。
