# SCC TypeScript C compiler documentation

この directory は `@mz80/c-compiler` の現行 behavior、ABI、C subset の一次資料です。

## Current references

- [scc-integer-design.md](scc-integer-design.md): C1 opt-in整数モデル、signedness/変換/literal、ABI・library境界と4 delivery slice
- [scc-integer-slice1-audit.md](scc-integer-slice1-audit.md): Slice 1の完了判定、全7整数型のstorage/consumer監査と実行根拠
- [scc-integer-slice3-audit.md](scc-integer-slice3-audit.md): Slice 3のfloat・size_t・variadic・標準ライブラリ連携と両ABIの実行根拠
- [scc-integer-slice4-audit.md](scc-integer-slice4-audit.md): CP/M/raw・MSX RAM/ROM、numeric全選択、縮小配布・実測・総合回帰
- [scc-integer-slice2-audit.md](scc-integer-slice2-audit.md): Slice 2の演算・promotion/UAC・型変換・一度評価と両ABIの実行根拠

- [scc-search-design.md](scc-search-design.md): A6 register contract、L1 qsort/bsearch、callback・size境界と検証

- [scc-float-design.md](scc-float-design.md): F1 optional binary32 の仕様、float ABI・演算・文字列 API、4 delivery slice（Slice 1/2/3/4完了、100%）

- [scc-target-startup-design.md](scc-target-startup-design.md): T2/T3 memory 配置、ROM DATA、stack/heap 予約、設定付き startup、検証と制限

- [scc-numeric-design.md](scc-numeric-design.md): N1 fixed/BCD の独立 optional module、数値仕様案、Goal と delivery slice

- [scc-heap-design.md](scc-heap-design.md): H1 heap の Goal、arena/API/ABI/debug contract と 3 delivery slice

- [scc-ts-c-subset.md](scc-ts-c-subset.md): supported / unsupported C subset matrix
- [scc-ts-binary-abi.md](scc-ts-binary-abi.md): generated code、aggregate、pointer-to-array、variadic ABI
- [scc-ts-static-frame-abi-design.md](scc-ts-static-frame-abi-design.md): A1.1 non-reentrant ABI の Goal、MVP contract、task 分解
- [scc-external-interop-design.md](scc-external-interop-design.md): A4の実物Small-C調査、helper/ASMの互換境界、Goal・16タスクと4 delivery Slice
- [scc-external-slice1-audit.md](scc-external-slice1-audit.md): A4 Slice 1完了。参照lock・32-bit source rebuild、28 private helper、ASM再配置・schema・CP/M/配布検証
- [scc-external-slice2-audit.md](scc-external-slice2-audit.md): A4 Slice 2の型付きimport/export、data共有、同期callbackの再入とstatic-frame境界
- [scc-external-slice3-audit.md](scc-external-slice3-audit.md): A4 Slice 3のCLI/project・native archive・複数TU、metadata/ABI preflightと実物tool検証
- [scc-external-slice4-audit.md](scc-external-slice4-audit.md): A4完了。CP/M/raw/MSX・numeric全選択・通常/縮小配布・VSIX、bridgeとstackの計測・最終gate
- [scc-ts-array-element-design.md](scc-ts-array-element-design.md): fixed-size multidimensional array design
- [scc-runtime-guide.md](scc-runtime-guide.md): multi-platform runtime configuration、ABI、library boundary、artifact
- [scc-feature-plan.md](scc-feature-plan.md): 全体 Feature List、次期の repository 整備、ABI profile、heap、numeric / float 拡張計画
- [基本ASM debug設計](../../../docs/spec/dual-debug-design.md): DB3/DB5/T13、MSX/openMSXと内蔵Z80のGoal・3 Slice、監査・直接操作probe
- [基本ASM debug Slice 1監査](../../../docs/spec/dual-debug-slice1-audit.md): 内蔵run/pause・通信切断・停止通知、CLI/DAP実行の証拠
- [基本ASM debug Slice 2監査](../../../docs/spec/dual-debug-slice2-audit.md): openMSX adapter・XML通信・Windows helper、実物での操作とprocess回収
- [scc-feature-feasibility.md](scc-feature-feasibility.md): 残作業の実現性、最小delivery、source上の前提、未決事項と調査・実行のgate
- [scc-z80-os-references.md](scc-z80-os-references.md): 追加OSの参考資料。CP/M互換系・Unix系・GUI・機種専用OSの参照先と調査観点
- [scc-sbc-environment-references.md](scc-sbc-environment-references.md): 将来検討用のSBC向けBIOS/monitor・FPGA Z80/JTAG参考構成。基本のdebug対象はMSX/openMSXと内蔵Z80 emulator
- [scc-cpm-library.md](scc-cpm-library.md): external Z80SCC / Small-C 向け legacy CP/M library build

対応可否は C subset matrix、internal ABI は binary ABI 文書、runtime の public surface は runtime guide を
正本とする。Feature Plan は次期拡張の task と受入条件を定義するが、現行 Subset の進捗率は変更しない。

## Runtime source ownership

- [../dist/scc/runtime/README.md](../dist/scc/runtime/README.md): runtime source、header、生成 artifact の所有関係と build flow（配布物にも同梱）
- platform/runtime API: [scc-runtime-guide.md](scc-runtime-guide.md)
- legacy external-SCC library path: [scc-cpm-library.md](scc-cpm-library.md)

## Historical and planning notes

- `scc-ts-migration.md`: TypeScript source-path 移行時の phase 記録。Phase 10 の checklist は current progress ではない。
- `scc-ts-full-c-coverage-phase0.md`
- `scc-ts-full-c-coverage-phase0b.md`

これらは調査・移行の背景として保持します。現在の対応可否を判断する際は C subset matrix、binary ABI、runtime guide を優先してください。

仕様を変更する pull request では、対応する current reference と実行証跡を同時に更新する。generated
runtime artifact は source の代替資料ではなく、`pnpm run build` の出力である。

## Related documentation

- package usage: [../README.md](../README.md)
- assembler compatibility: [../../assembler/docs/README.md](../../assembler/docs/README.md)
- assembler/linker contracts: [../../../docs/spec/README.md](../../../docs/spec/README.md)
- package boundaries: [../../../docs/package-boundaries.md](../../../docs/package-boundaries.md)
