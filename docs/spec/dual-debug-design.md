# MSX/openMSX・内蔵Z80の基本デバッグ: DB3 / DB5 / T13

- Status: Slice 1/2完了（内蔵制御・通信、製品openMSX adapter/XML/Windows helper）。実装deliveryは2/3 Slice、66.7%
- Audience: core debugger、CLI/DAP、project設定、VS Code extensionの実装者
- Related: [Feature Plan](../../packages/c-compiler/docs/scc-feature-plan.md)、[実現性台帳](../../packages/c-compiler/docs/scc-feature-feasibility.md)、[source情報](source-abi-spec.md)
- Source baseline: 初期監査は`dbe352f`。実装と検証は[Slice 1監査](dual-debug-slice1-audit.md)、[Slice 2監査](dual-debug-slice2-audit.md)を参照

## Goal G-DB-MVP

同じproject/元sourceから、**MSX/openMSXと内蔵Z80エミュレーターを選んで基本debugできる** ようにする。
起動/load → entry停止 → ASM行またはaddress breakpoint → 命令step → register/memory確認 → resume → 終了、
および実行中pauseを、CLIとDAP/editorから一貫して扱う。
backendごとにruntime・memory配置が異なるprogramは、同じsourceから対応するimageを別々にbuildする。
以下の共通ASM fixtureだけは両経路で同じbyte列を使う。

### 初回に固定する範囲

| 項目 | MVPの契約 |
| --- | --- |
| 内蔵backend | 既存のZ80DebugCore/Z80DebugSessionとRPCを利用。既存CP/M・rawの入口を維持 |
| openMSX backend | toolchainが所有するopenMSX 21.x childを起動。検証profileはC-BIOS_MSX1＋RAM image、実物検証は21.0 |
| source情報 | 既存`.sym`/`.smap`でASM位置とaddressを対応付ける。C行・型付きlocalはA8/T5の後続 |
| memory | 初回は現在CPUから見える16-bit logical memory。MSXのslot配置は固定profileで確認 |
| 操作 | 起動/load、breakpoint追加/削除、continue、pause、instruction step、register/memory読取り、終了 |
| 書込み | image loadと初期PC/SP設定に必要なbackend操作を提供。editorの任意変数編集は後続 |
| step over/out | 内蔵の既存機能は回帰検証。openMSXは初回に同等のcall historyを保証せず、未対応操作を明示診断 |
| profile/互換 | backend未指定は既存internal。既存のRPC/DAP設定とAPIを維持し、追加情報はversion/capabilityで交渉 |

cartridge ROM、bank切替、既存openMSXへのattach、C-level変数、cycle profiler、GDB/JTAGは後続の個別scope。
これらを初回MVPの分母へ追加しない。SBC/FPGAは参考資料として保持する。

## 初期監査と直接操作の証拠

以下は実装前の監査。probe自体はSliceの実装完了へ加算しない。内蔵の不足分はSlice 1で解消した。

| 操作/層 | 内蔵Z80 | openMSX | MVPへの残作業 |
| --- | --- | --- | --- |
| program load・PC/SP設定 | 直接probe成功 | C-BIOSのRAMへwrite/read-back成功 | backend選択とimage/profileの共通設定 |
| 実行breakpoint・resume | 直接probeと既存test成功 | XML commandで成功 | source解決とID管理、停止理由の統合 |
| instruction step・register/memory | 直接probe成功 | XML commandで成功 | CLI/DAPのbackend分岐と表示 |
| 実行中pause | 現RPCの同期runでは応答性を保証できない | `debug break`と停止状態確認が成功 | 内蔵runのyield/cancel、重複stop eventの抑制 |
| step over/out | DAPにCALL/RST/depthを使う実装あり | 同等のcall stack収集は未実装 | backend別capability、内蔵の条件call等の回帰 |
| watchpoint/条件breakpoint | 型定義はあるが、適用処理はexec address登録のみ。条件評価も要実装 | 提供commandはあるが今回probe対象外 | 型の存在と動作保証を区別。初回は未対応入力を黙認しない |
| call stack/source | 内蔵のCALL/RST追跡とASM mapあり | emulator commandとhost側mapを接続する層が必要 | openMSXは初回PCのframeのみ。架空のcall stackを返さない |
| 終了・切断 | DAP disconnectは現在常に`quit`を試みる | own childのexitをprobe済み | launch/attachの所有権、pending requestの失敗とtimeout |
| project/DAP/editor | internal向けの既存入口あり | 通常のdebug backendとして未接続 | Slice 3で実物経路を検証 |

主な確認箇所:

- [debug session](../../packages/core/src/debugger/debugSession.ts)、[RPC server](../../packages/core/src/debugger/rpcServer.ts)、[RPC client](../../packages/core/src/debugger/rpcClient.ts)
- [DAP adapter](../../packages/cli/src/dap/minimalAdapter.ts)、[project設定](../../packages/cli/src/project.ts)、[extension設定](../../editor/vscode-ext/package.json)
- [既存openMSX実行harness](../../packages/c-compiler/tools/run-msx-foreign-matrix.cjs)。固定Tclによる検証と、対話的debug backendは別に扱う

### 実施したprobe

[probe-debug-backends.cjs](../../scripts/probe-debug-backends.cjs)と[監査結果JSON](dual-debug-audit.json)で再現する。
probeはrepository内のcompiled core/sessionを直接読む設計監査用toolで、installed APIの検証ではない。
XML readerも固定fixtureが使うflatなreply/update/logだけを対象にし、製品adapterへそのまま流用しない。

共通byte列は`F3 3E 2A 32 00 C2 3C C3 00 C1`、load/entryはC100H、SPはE000H。
DI → A=42 → [C200H]=A → INC A → C100Hへjumpする。

| 検査 | 実施結果 |
| --- | --- |
| C106Hでbreak | 両backendでPC=C106H、A=42、[C200H]=42 |
| 1命令step | 両backendでPC=C107H、A=43 |
| resume | 両backendで再設定したC100H breakpointへ到達 |
| openMSX | Windows、openMSX 21.0、C-BIOS_MSX1、XML stdio。pauseとstatus updateも確認 |
| 内蔵回帰 | `debugSession.test.ts`: 1 suite / 7 tests成功 |
| 既存DAP smoke | initialize/launch/configurationDone/disconnect成功。step等を通すDAP検証は未実施 |

```text
pnpm --filter @mz80/core run test -- debugSession.test.ts
pnpm exec node scripts/probe-debug-backends.cjs --write
pnpm exec node scripts/smoke-dap.cjs packages/cli/dist/index.js
```

coreのdistが必要。新しくbuildする場合は、そのbuildを先に完了してからprobeを実行する。
`MZ80_OPENMSX`で実行fileを指定可能。`--internal-only`は内蔵だけの明示検査で、両経路の成功には数えない。
`--write`は両backendを実行した場合だけ監査JSONを更新する。

## 共通backend契約

coreにはtarget非依存の操作・状態・capabilityを置き、CLIがprocess/profileとadapterを組み立てる。
openMSX固有のXML/Tcl transportをcoreのCPU実行に埋め込まない。editorはDAPを入口にする。
Slice 1ではcoreの公開入口に`DebugBackend`、`InternalDebugBackend`、`Z80DebugSession`と関連型をexportした。
既存の同期session APIを維持し、RPCだけを協調実行へ移した。

| 契約 | 初回に必要な意味 |
| --- | --- |
| state | backendはstopped / running / exited / disconnected。transportのconnectingはclient内で管理。操作可能なstateを検査 |
| identity/capabilities | backend ID、protocol version、memory範囲、step/stack/budget等の対応機能。openMSXのexact instruction budget/call stackはfalse |
| stopped event | session epoch、stop sequence、reason、PC、必要ならbreakpoint ID。停止1回につき通知1回 |
| execution | continue/run、pause、stepInstruction。ACKと実際の停止を分け、命令数budget満了をtarget終了にしない |
| state access | readRegisters/readMemory、load用writeとPC/SP設定。未対応registerや不正範囲を診断 |
| breakpoint | host IDとbackend IDを対応付ける。削除・再開・同じPCの再停止をtestする |
| symbols/source | hostが`.sym`/`.smap`を読み、現在profileのlogical addressへ解決。slot変更等で保証できない場合を診断 |
| lifetime | launchが作ったchildだけを所有。既存internal attachのdisconnectは既定detach、明示terminateと区別 |
| errors | unsupported、invalid-state、invalid-address、timeout、transport-closed、target-exit。未解決promiseを残さない |

### 内蔵run/pause

既存の同期`session.run()`を直接長時間RPCで呼ぶ経路から、短い実行chunkをevent loopへyieldする協調実行へ移す。
pause/切断/終了を実行coordinatorで処理し、進行中runが停止結果を返してから次の実行を受け付ける。
DAPのpause応答とrun完了が同じ停止を二重に通知しないようstop sequenceで照合する。
chunkは既定2048命令、run budgetは1～10億命令。budget満了はstepであり、target終了と区別する。
詳細な公開契約・切断時の所有権・制限は[Slice 1監査](dual-debug-slice1-audit.md)を参照。

### openMSX transportと停止

[公式external control資料](https://openmsx.org/manual/openmsx-control.html)と
[command reference](https://openmsx.org/manual/commands.html)を基準とし、対応versionを実物で確認する。
XMLのreplyは順序で対応させ、status/logは別eventとして読む。初回はcommandを直列化し、timeout時は
queue全体を失敗させてsessionを切断する。XMLのescape、UTF-8分割、複数message/1 chunk、buffer上限をtestする。
外部のimage path等はshellやTcl文字列へ直接連結せず、Tcl list/安全な引数の構築を行う。

Windows上の直接spawnでは、今回の試行で制御stdoutを捕捉できないtimeoutが発生した。
openMSX 21.0の[source](https://raw.githubusercontent.com/openMSX/openMSX/RELEASE_21_0/src/main.cc)には
親consoleへattachしstdout/stderrをCONOUT$へ付け替える処理がある。
consoleを持たないhidden Node helperを親にし、XML stdoutを保持する方式で今回のprobeは成功した。
終了時はXMLのexit応答後にstdinも閉じ、childの正常終了を待つ。console付き直接spawnやnamed pipeへの単純変更だけで
安定した双方向接続が得られるとは数えない。Slice 2で製品helperにIPCによるowner死亡検出とchild回収を実装し、実物で検証した。

`debug cont`/`debug step`のreplyだけで停止完了と判定せず、status updateとstate/PCの確認を使う。
openMSXのpause（機械全体のpause）とdebug breakを区別する。初回はCPU debug breakを基本操作にする。
ROM/slot/bankの識別・attach/socket認証は、RAM profileを超える時点で独立した契約を追加する。
製品APIは`@mz80/cli/debug`の`OpenMsxDebugAdapter`。XML schema parserとFIFO transportを採用し、
boot/RAM読戻し・PC/SP・breakpoint/resume・step・pause・process終了までの実行証拠を[Slice 2監査](dual-debug-slice2-audit.md)に記録した。

## project・CLI・DAP設定案

次の形を設計案とし、Slice 3で既存設定とのoverride・path解決を実装する。現時点でこのYAMLは未対応。

```yaml
targets:
  demo:
    output: build/demo.bin
    modules: [src/main.asm]
    debug:
      backend: openmsx       # internalが既定
      launch: true
      image: build/demo.bin
      sym: build/demo.sym
      smap: build/demo.smap
      loadAddress: 0xC100
      entry: 0xC100
      stackTop: 0xE000
      openmsx:
        executable: openmsx
        machine: C-BIOS_MSX1
        profile: ram
```

config pathはproject file相対、CLIで追加したpathはcwd相対。取得済みmemory reportとdebug指定の衝突を診断する。
既存`mz80 dbg`とDAPのbackend未指定はinternal。新しい`run/debug --target`等のcommand名はSlice 3で既存CLIとの
整合を確認して固定する。未知backendはinternalへfallbackしない。
launch時に必要なbuild/sidecar生成、entry停止、source breakpoint登録、continueの順序を一つのintegration testで確認する。

## 詳細タスクと3 Slice

状態NはこのMVPの実装deliveryが未完了という意味で、今回の調査/probeを加点しない。

| ID | Slice | タスク | 完了判定 | 状態 |
| --- | --- | --- | --- | --- |
| DBG-01 | 1 | backend型・state・capability・errorを定義 | 内蔵adapterと既存入口の互換をAPI testで確認 | S |
| DBG-02 | 1 | RPC runのyield/cancelとpause | loop中にpause、応答/停止通知、再開を往復。test timeout内に停止 | S |
| DBG-03 | 1 | RPC client/serverのclose/timeout | pendingをrejectし、再接続・target死亡・不正入力をtest | S |
| DBG-04 | 1 | breakpoint/step/stopの整合 | 同じPCからresume、連続stop、未対応条件/watchpointを診断 | S |
| DBG-05 | 1 | 内蔵の直接/CLI/DAP回帰 | 共通fixtureでrun/step/状態表示を通し、既存CP/M・rawを維持 | S |
| DBG-06 | 2 | openMSX XML transport | chunk分割/escape/event混在、起動失敗、timeout/exitを検証 | S |
| DBG-07 | 2 | own childとC-BIOS RAM load | image read-back、PC/SP、entry停止と初期memoryを実物で確認 | S |
| DBG-08 | 2 | break/continue/step/state | PC/A/memory/停止通知をfixtureと照合。対応しない操作は診断 | S |
| DBG-09 | 2 | Windows helperとprocess終了 | consoleなしのhidden helper、stdin close、target/owner死亡時のcleanupを実物で確認 | S |
| DBG-10 | 2 | 実物openMSX backend回帰 | 明示したmachine/versionでadapter経由の全基本操作を再現 | S |
| DBG-11 | 3 | project/CLI/backend選択 | path/override/schema、既定internal、未知backend診断をtest | N |
| DBG-12 | 3 | DAP launch/attach/所有権 | entry/source breakpoint/continue、disconnect/terminateを実際のbackendで確認 | N |
| DBG-13 | 3 | editor設定・ASM source表示 | source行→breakpoint→停止行/PC→register/memory表示を確認 | N |
| DBG-14 | 3 | program/sidecar・profile整合 | ASMとC生成ASM、両整数モデル/ABIの対象image、pathに空白を含む例を実行 | N |
| DBG-15 | 3 | package/VSIXのinstalled consumer | workspace fallbackなしで両backendを起動。openMSX path/機種は外部前提として明示 | N |
| DBG-16 | 3 | 文書・対応表・最終回帰 | source/API、正常/異常ケース、生成物、CLI/editorと実物検証を同期 | N |

Slice 1は「内蔵の制御・通信を普段使える形にする」、Slice 2は「実物openMSX adapterを完成」、
Slice 3は「projectから両経路を選び、配布されたCLI/editorで使う」のまとまりとして完了させる。
進捗は完了Slice数/3。現状は2/3（66.7%）、実装タスクはS=10 / P=0 / N=6。
Slice 1/2はそれぞれ5/5（100%）。タスク数とSlice数は異なるため、10/16を全体進捗率には使わない。

## 検証matrixと残る設計判断

共通fixtureの直接probe、RPC、DAP、project、installed package、VSIX/editorの各層で成功を別記録する。
OS/BIOSとの実行互換と、対話的なdebug操作は別に証明する。headless成功をeditor UI成功へ加算しない。

- 内蔵: CP/Mとraw、entry/base指定、breakpoint削除/再開、pause中/実行中の操作、RPC切断・再接続。
- openMSX: C-BIOS_MSX1 RAM、現在のlogical memory/slot固定、bootstrap失敗・image誤配置、stepと停止event、child終了。
- source/build: ASM sample、Cが出したASM/sidecar、既定/新integer model・ABI、sourceの絶対/相対path。
- lifecycle: launch所有child、既存internal attach、想定外exit、二重continue、pauseとbreakpointの競合、cleanup。
- 配布: core/CLI公開境界、pack clean install、VSIX runtimeと実際のeditor操作。実行toolのversion/hashを記録。

Slice 1では公開backend型の置場、RPC version/capabilityの後方互換、run chunk/budgetとstop eventの扱いを固定した。
Slice 2では製品XML schema parser、Windows helperの起動/cleanup、openMSX 21.xの固定profileを採用した。
Slice 3ではCLI command名とproject schema、sidecar探索・path優先順位を固定する。
これらの設計判断と、未実装タスクの残数を各Sliceの監査記録へ引き継ぐ。
