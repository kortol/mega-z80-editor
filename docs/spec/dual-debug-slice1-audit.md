# 基本ASM debug Slice 1: 内蔵backendの制御と通信

- Status: DBG-01～05完了、Slice 1は5/5（100%）。基本MVP全体は1/3 Slice（33.3%）
- Audience: core debugger、CLI/DAPの実装者・利用者
- Related: [共通設計と残タスク](dual-debug-design.md)、[Feature Plan](../../packages/c-compiler/docs/scc-feature-plan.md)

## 実装した契約

coreの公開入口から`Z80DebugSession`、`DebugBackend`、`InternalDebugBackend`、関連型とerrorをexportする。
既存の同期`session.run()`は維持し、RPC serverは`InternalDebugBackend`を通す。
runを既定2048命令ずつ実行し、chunk間でevent loopへyieldする。pause要求とrun応答は同じ停止結果を返す。
chunk境界にあるbreakpointも飛ばさず、現在のbreakpointから再開する処理はrunの最初だけ行う。

| 項目 | 契約 |
| --- | --- |
| `getBackendInfo` | protocolVersion=2、backend=internal、sessionId、state、stopSequence、capabilities |
| state | stopped / running / exited / disconnected。実行・書込み・breakpoint変更はstopped時のみ |
| `run` | maxStepsは1～10億の整数。budget満了はstep、実際の終了はtargetExit |
| `stepInstruction` | 既定1命令、最大chunkSize命令。長時間実行はrunを使う |
| 実行結果 | 従来のstop/historyにsessionId・stopSequence・pcを追加。実際の停止ごとにsequenceを1増やす |
| `pause` | 実行中はcancelを要求し、runと同じ停止結果を待つ。停止済みなら最後の結果を返しsequenceを増やさない |
| pauseの互換 | 従来のトップレベルkind/messageを残し、stop/history/identityを追加 |
| 通信中の読取り | register/memory/output/source等は実行中にも問合せ可能。連続する別request間のsnapshot原子性は保証しない |
| 未対応機能 | 条件breakpoint、watchpointはUNSUPPORTED。DAP条件・hit count・logpointはverified=false |
| breakpoint ID | 同一addressの複数ID、IDの置換、無効化済みIDと有効IDの区別を維持 |

`DebugBackend`は実行制御の最小interface。register/memory/source操作は既存session/RPCを使い、
openMSXを製品backendとして選択する機能はSlice 2/3に残す。step over/outのcapabilityはDAPのCALL/RST追跡による機能を指す。

## 切断と所有権

RPC clientは既定10秒のrequest timeout、5秒のconnect timeout、1 MiBのframe上限を持つ。
閉鎖・timeout・不正responseでは全pending requestをrejectしてtimer/bufferを解放し、新しい接続を許可する。
UTF-8分割・複数frame・不正JSON/request・重複pending IDを処理する。
長時間のrunはDAP/remote CLIからtimeout=0で送り、pauseと通信切断で解放する。
DAPは実行中にoutputをpollし、その応答不能は通常のrequest timeoutで検出する。

TCP serverは接続ごとに実行ownerを記録する。ownerの切断はrunをpauseし、observerの切断はrunを止めない。
`quit`は呼出し接続を閉じる。`terminate`はbackendをdisposeし、listenerと全接続を閉じる。
stdioではquit/terminate応答をflushして終了し、stdin EOFでも実行を解放する。

DAPはsessionId/stopSequenceとadapterのepochで通知を照合する。run完了とpause応答が同じ停止を返しても
stoppedは1回。通信断とrun失敗が重なってもexception停止は1回。targetExitはexited/terminatedで通知する。
通常のattach/disconnectは接続だけを閉じ、対象processを残す。明示terminateは対象を終了する。
launchで所有したchildはdisconnect/EOF時に回収する。attach時に対象が実行中ならentry通知前にpauseする。

remote REPLのrunはstdinを塞がず、同じterminalからpause・regs等を送れる。
`--cmd` scriptは従来どおり順番に実行する。REPL EOFは進行中requestも閉じる。

## 実行した検証

[check-debug-execution.cjs](../../scripts/check-debug-execution.cjs)は実際のcompiled CLIをchild processとして起動する。
coreとCLIのbuild後に`pnpm run check:debug`で再現でき、CLIのJest回帰にも組み込んだ。

| 検証 | 結果 |
| --- | --- |
| core全回帰 | 18 suites / 112 tests成功 |
| CLI全回帰 | 8 suites / 32 tests成功（実processのdebug実行testを含む） |
| core/CLI typecheck | 成功 |
| pack clean install | 公開4 packageのmetadata/API/assets、CLI/project、DAP起動smoke成功 |
| VSIX | package内容、LSP/CLI/DAP runtime、extension host起動smoke成功 |
| versions/boundaries/docs | 成功 |
| CLI stdio | 10億命令budgetのrunへ同streamでpause。同じstopSequence、不正JSON診断、quit応答/正常終了 |
| CLI TCP/remote REPL | 同じ対話sessionでrun→pause→quit。対象serverは別接続から確認 |
| DAP ASM source | `.smap`行breakpoint→continue→停止行、A=42・[C200H]=42を確認 |
| DAP step | CALLのnext、stepIn、stepOutをPC/Aと照合 |
| DAP停止/異常 | 二重continue・実行中stepを拒否、pause/idle pauseでstoppedは1回 |
| DAP lifetime | detach先をping、同DAPへの再attach、実行中target強制終了でexception通知1回 |
| DAP CP/M/所有child | launch→warm bootでexited/terminated、明示disconnectで回収 |
| DAP明示terminate | attach先CLIのlistener/process正常終了 |
| TCP unit | owner/observer切断、timeout時に全pending解放、再接続、分割UTF-8、不正/過大response |
| backend unit | 協調実行、pause結果の共有、budget検査、chunk境界breakpoint、同一addressのID管理、dispose中の新規実行拒否 |

```text
pnpm --filter @mz80/core run build
pnpm --filter @mz80/cli run build
pnpm --filter @mz80/core run test
pnpm --filter @mz80/cli run test
pnpm --filter @mz80/core run typecheck
pnpm --filter @mz80/cli run typecheck
pnpm run check:debug
pnpm run check:pack
pnpm run check:vsix
pnpm run check:versions
pnpm run check:boundaries
pnpm run check:docs
```

## 残る範囲

openMSXの直接操作probeは設計監査の証拠。製品adapter経由の動作はSlice 2で検証する。
project/backend選択、両backendのinstalled consumer、editor UIの実操作はSlice 3の完了条件。
今回のpack/VSIX回帰は既存の内蔵runtime・起動を検証したもので、両backendの統合完了には数えない。
このSliceでheadless DAPの成功をeditor UIの成功へ加算しない。
bank/slot、C-level変数、条件評価/watchpoint、profiler/GDB/JTAGは今回の分母に含めない。
固定chunkによる協調実行は実時間の応答期限を保証する方式ではない。
