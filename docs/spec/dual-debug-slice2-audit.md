# 基本ASM debug Slice 2: openMSX adapter・XML通信・Windows helper

- Status: DBG-06～10完了、Slice 2は5/5（100%）。基本MVP全体は2/3 Slice（66.7%）、S=10 / P=0 / N=6
- Audience: CLI adapter・debug backendの実装者と利用者
- Related: [共通設計](dual-debug-design.md)、[Slice 1監査](dual-debug-slice1-audit.md)、[実物検証JSON](dual-debug-slice2-audit.json)

## 実装した公開入口

`@mz80/cli/debug`から`OpenMsxDebugAdapter`とlaunch/breakpoint型をexportする。
CLI processを起動する副作用のあるmain entryとは別のsubpathにした。
openMSX固有のprocess・XML/Tcl処理はCLIの`src/adapters/openmsx/`に置き、coreの公開`DebugBackend`契約に接続する。
coreの`stepInstruction`型は同期またはPromiseを許可し、共通の呼出し側は`await`できる。
既存`InternalDebugBackend`の同期stepの戻り型・動作は維持する。

```js
const { OpenMsxDebugAdapter } = require("@mz80/cli/debug");

async function debug(imagePath) {
  const backend = await OpenMsxDebugAdapter.launch({
    imagePath,
    loadAddress: 0xC100,
    entry: 0xC100,
    stackTop: 0xE000,
  });
  try {
    await backend.addBreakpoint({ kind: "exec", addr: 0xC106, enabled: true });
    const stopped = await backend.run();
    console.log(stopped, await backend.getRegisters());
    await backend.stepInstruction();
  } finally {
    await backend.dispose();
  }
}
```

これはprogrammatic API。project・CLI option・DAP/editorからのbackend選択はSlice 3に残す。
上記breakpointは検証fixture用で、任意programにそのまま適用するaddressではない。

## 固定したprofileと操作

| 項目 | 契約 |
| --- | --- |
| version/machine | openMSX 21.x / C-BIOS_MSX1 / RAM。実物検証はWindows上の21.0。他version・machine・profileは明示診断 |
| executable | launch option、`MZ80_OPENMSX`、既定pathの順。Windowsの既定はProgram Files/openMSX/openmsx.exe |
| image | `image: Uint8Array`または`imagePath`の一方。hostがfileを読み、hex化したbyte列をXML経由でwrite/read-back |
| placement | C000H～FFFFHの現在のlogical RAM。imageはwrapしない。entryはimage内、stack topはRAM内かつimage外 |
| bootstrap | 所有childをheadless control modeで起動。settings保存を無効にし、power on・virtual time 2秒のboot後にCPU break |
| load | image全体とPC/SPの読戻しが一致してからlaunchを返す。初期state=stopped、sequence=0 |
| register/memory | register一覧と範囲を検査。memory readは16-bit空間でwrapしない。writeはprofileのRAM範囲のみ |
| breakpoint | 無条件execのみ。host ID→openMSX IDを管理し、削除・置換・無効ID・自動ID衝突を扱う |
| run/step | runはbreakpoint/pauseまで待つ。現在のbreakpointからのresumeは一度stepして通過。stepは1命令のみ |
| 停止 | `debug cont/step`のACKを停止とみなさず、`debug breaked`とregister snapshotを確認。CPU status updateも受信・記録 |
| identity/event | sessionId / stopSequence / pcを含む共通結果。実停止ごとに`stopped`を1回。run/pauseの同時待機は同じ結果 |
| lifetime event | 想定外切断は`disconnected`を1回。正常dispose中の余分なstopped/disconnectedは抑制 |
| capability | instruction step/pauseはtrue。step over/out・call stack・exact instruction budget・条件/watchpointはfalseでUNSUPPORTED診断 |

`run(maxSteps)`に命令数が与えられた場合は無視せずUNSUPPORTEDにする。
openMSXの実行速度・時間を正確な命令数へ読み替えない。
MSXのPC=0000HやHALTをCP/Mのprogram終了として扱わず、OS依存の終了契約を捏造しない。
読取りは実行中も可能だが、複数requestをまたぐsnapshot原子性は保証しない。

## XML・Tcl・processの境界

[公式external control仕様](https://openmsx.org/manual/openmsx-control.html)に沿い、reply順序を保つFIFO transportと、
reply/update/logを分離するbounded XML schema parserを実装した。
汎用XMLのDTD/entity expansionは提供しない。rootとflatなmessage構造、属性重複、tag対応、文字・entityを検査し、
UTF-8分割、XML declaration、comment、CDATA、self-closing messageを扱う。不正入力から黙って再同期しない。

frameは既定1 MiB、queueは128件まで。encoded byte数と分割messageの累積を検査し、
一つのchunkに多数の小messageが来た場合は個別frameとして処理する。
commandは既定5秒でtimeoutし、active/queuedをまとめてrejectして接続を破棄する。
`nok` replyだけはそのcommandを失敗させ、次のreply slotを維持する。
XML/Tclのerror・限界・timeoutは実際のchild cleanupへ接続し、待機中Promiseを残さない。

外部文字列はXML escapeとTcl word quoteで扱う。image pathをTclへ埋め込まず、binaryは検査済みhexとして渡す。
child起動は引数配列で行い、shellを使わない。

WindowsではdetachedかつhiddenのNode helperをopenMSXの親にし、AttachConsoleによるprotocol stdoutの付替えを避ける。
helperとadapterはIPCで所有関係を維持する。adapter死亡時はhelperがopenMSXを終了し、
helper死亡時はadapterが通知済みの所有openMSX PIDを終了する。openMSX死亡時はhelperも終了する。
正常disposeは`exit` reply後にstdinを閉じ、終了を待つ。
異常時はまずhelperへabortを送り、期限内に閉じない場合だけ所有helper PID/treeへの終了を試みる。
process名による一括終了や、既存openMSXへの接続は行わない。

## 検証結果

実物検証は[check-openmsx-debug.cjs](../../scripts/check-openmsx-debug.cjs)で製品の公開subpathを読み、
旧い直接XML probeへfallbackせず実行した。[JSON](dual-debug-slice2-audit.json)に再現条件と照合値を記録する。

| 経路 | 確認した結果 |
| --- | --- |
| 実物 | Windows / Node v20.19.5 / openMSX 21.0 / C-BIOS_MSX1 / XML stdio via Node helper |
| load | C100Hへ`F3 3E 2A 32 00 C2 3C C3 00 C1`を配置し全byte読戻し。PC=C100H、SP=E000H |
| breakpoint | C106Hで停止、A=42、[C200H]=42。host IDと停止IDを照合 |
| step/resume | 1命令後PC=C107H、A=43。C100Hへのresumeと同じbreakpointからの再開を確認 |
| pause/event | run中に複数pause、結果とidentity一致、stoppedは1回、停止済みpauseでsequence不変 |
| path/入力 | 空白・日本語・XML/Tcl記号を含むimage pathで成功。未対応操作・範囲不正は診断 |
| 正常終了 | exit code=0、openMSX/helper両PIDの終了を確認。dispose再呼出しも成功 |
| target死亡 | pending run reject、disconnected通知1回、helper終了、新しいsessionを起動可能 |
| helper死亡 | pending run reject、残った所有openMSXを回収 |
| adapter owner死亡 | IPC切断後にhelper/openMSX両PIDの終了を確認 |
| 起動失敗 | 存在しない実行file、未対応machine、配置/entry不正を診断 |
| XML/transport自動test | 全byte分割、entity/CDATA、混在message、上限、不正XML、nok、timeout、target/helper死亡、truncation、正常/異常shutdown |
| core回帰 | 18 suites / 112 tests成功 |
| CLI回帰 | 11 suites / 74 tests成功。うちSlice 2のXML/transport/adapter testは42件 |
| 型・生成物 | core/CLI typecheckとdependency順のroot build成功。distを更新 |
| 配布 | pack clean installで公開4 packageのAPI/assets、CLI/project、内蔵DAP smoke成功。新しい`@mz80/cli/debug`の読込みも成功 |
| 構造・文書 | versions / boundaries / docs / diff check成功 |

再現手順（buildは実行testより先に完了させる）:

```text
pnpm --filter @mz80/core run build
pnpm --filter @mz80/cli run build
pnpm --filter @mz80/core run test
pnpm --filter @mz80/cli run test
pnpm --filter @mz80/core run typecheck
pnpm --filter @mz80/cli run typecheck
pnpm run check:openmsx-debug
node scripts/check-openmsx-debug.cjs --write
pnpm run check:pack
pnpm run check:versions
pnpm run check:boundaries
pnpm run check:docs
```

Jestはfake processを使う通信異常testを含み、外部openMSXの導入を要求しない。
`check:openmsx-debug`は実物を必須とし、不在をskipや成功として数えない。
packの公開API smokeには新しいdebug subpathの読込みも含める。
bootstrapのversion不一致・RAM/PC/SP読戻し不一致・boot停止timeoutは、独立したresponse fixtureで診断と所有transportの終了を検証した。
nativeのcold-start/正常操作は実物検証JSONで確認し、異常response fixtureと実物の証拠を区別する。

## 残るSlice 3

project・CLI option・DAP/editorへのbackend選択、ASM source/sidecar解決、両backendの配布consumerと実操作を統合する。
今回のaddressベースの製品adapter検証を、openMSXのDAP/editor成功へ加算しない。
cartridge・bank/slot切替・既存instanceへのattach・他version/machine・C-level変数・GDB/JTAGは別scope。
