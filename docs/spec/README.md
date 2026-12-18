# Specs

`docs/spec/` は現行実装に近い概念整理の置き場です。まだ完全に同期されているわけではありませんが、`docs/dev/` よりは現在の責務に近い資料として扱います。

各 spec には冒頭で次の 3 点を揃えています。

- `Status`
  - 現時点での扱い。現行仕様と、未実装部分を含む採用済み設計を区別
- `Audience`
  - 主にどの実装領域の変更時に読むべきか
- `Related`
  - 一緒に読むと前提が揃う spec

## Spec Map

- [dual-debug-design.md](dual-debug-design.md)
  - DB3/DB5/T13の採用済み設計。MSX/openMSX・内蔵Z80の基本ASM debug、3 Sliceと直接操作の監査結果
- [dual-debug-slice1-audit.md](dual-debug-slice1-audit.md)
  - 内蔵run/pause・RPC lifecycle・停止通知の契約とCLI/DAP実行の検証結果
- [dual-debug-slice2-audit.md](dual-debug-slice2-audit.md)
  - 製品openMSX adapter・XML通信・Windows helperの契約と実物21.0/C-BIOS検証
- [openmsx-hello-rom-demo.md](openmsx-hello-rom-demo.md)
  - Hello ROMを実際の表示windowで起動し、breakpoint/step・registerと表示を確認した記録

- `node-abi-spec.md`
  - assembler 内部ノード契約
- `source-abi-spec.md`
  - source location / source 情報の扱い
- `parser-contract-spec.md`
  - parser とその出力契約
- `macro-expansion-spec.md`
  - macro 展開モデル
- `analyze-phase-spec.md`
  - 解析フェーズの責務
- `expression-value-spec.md`
  - 式評価の扱い
- `symbol-base-spec.md`
  - symbol の基本概念
- `symbol-table-spec.md`
  - symbol table の構造
- `relocation-spec.md`
  - relocation モデル
- `section-memory-model-spec.md`
  - section / memory 配置モデル
- `output-format-base-spec.md`
  - 出力形式の共通基盤
- `output-file-specs.md`
  - 各出力ファイルの整理
- `linker-contract-spec.md`
  - linker 側の契約

## Suggested Order

1. `node-abi-spec.md`
2. `source-abi-spec.md`
3. `parser-contract-spec.md`
4. `macro-expansion-spec.md`
5. `analyze-phase-spec.md`
6. `expression-value-spec.md`
7. `symbol-base-spec.md`
8. `symbol-table-spec.md`
9. `relocation-spec.md`
10. `section-memory-model-spec.md`
11. `output-format-base-spec.md`
12. `output-file-specs.md`
13. `linker-contract-spec.md`

## Rule

- 仕様を更新する場合は、実装とズレた抽象説明を増やしすぎない
- C compiler 固有の挙動・ABI・subset matrix は `packages/c-compiler/docs/` に置く
- assembler 固有の parser compatibility は `packages/assembler/docs/` に置く
- package dependency の一次資料は `docs/package-boundaries.md` に置く
