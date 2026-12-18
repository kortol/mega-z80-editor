# SBC向けBIOS・monitor・実行環境とFPGA Z80の参考構成

更新日・資料確認日: 2026-12-16

この文書は、将来SBC＋FPGA Z80をJTAG debugする場合の **参考資料・構成案** である。
基本のdebug対象は **MSX/openMSXと内蔵Z80エミュレーター**。SBCの機材選定・HDL・実機対応は基本経路の前提にしない。
ここでは参考に使えるBIOS/monitorと、host・FPGA・runtimeの接続案を保存する。
機材・core・probeの選定、実装と実機検証は未実施。採用・着手順は今後の独立した検討事項である。
関連する計画は[Feature Plan](scc-feature-plan.md)、調査gateは[実現性・論点台帳](scc-feature-feasibility.md)に記録する。

## 1. BIOS・monitor・OS・言語環境の役割

| 層 | 担当すること | 本toolchain側の接続点 |
| --- | --- | --- |
| board / FPGA | CPU、RAM/ROM、UART等のI/O、clock/reset、debug回路 | CPU/memory profileとemulator/device model |
| BIOS | console/disk等のhardware service | L8のservice wrapperとCRT/runtimeの入出力 |
| monitor / loader | imageのload、実行、memory操作、終了後の対話 | image形式、load/entry、monitor API、呼出し元への復帰 |
| OS | program起動、file/resource管理等 | OS向けCRT、API、実行形式。候補は[OS参考資料](scc-z80-os-references.md) |
| 言語環境 | interpreter/compiler等の開発・実行環境 | ML1の言語subset・ABI・runtime所有 |
| debug transport / 制御 | hostからの停止・step・状態取得 | DB4/DB5/DB6。JTAGの通信とCPUのdebug制御を接続 |

BIOSやmonitorはOSと組み合わせても、OSなしのprogram実行に使ってもよい。
monitor上で実行できること、OS互換、JTAG debug、GDB source-level debugはそれぞれ別の検証gateとする。

## 2. 参考にする環境

| 環境 | 確認した役割・特徴 | 資料 | FPGA SBCで調べること |
| --- | --- | --- | --- |
| RomWBW / HBIOS | bootstrap/loader、monitor、HBIOS、ROM-hosted OS等をまとめたfirmware | [System Guide / HBIOS API](https://wwarthen.github.io/RomWBW/SystemGuide/)、[Hardware](https://wwarthen.github.io/RomWBW/Hardware/) | CPU・memory manager・UART/disk構成を1 profileへ固定。HBIOS直呼出しとOS経由の呼出しを別に検証 |
| Small Computer Monitor（SCMonitor / SCM） | machine-code monitor、入出力等のAPI、memory操作・breakpoint、Intel HEX受信 | [API reference v1.2](https://smallcomputercentral.com/small-computer-monitor/small-computer-monitor-v1-2/scm-v1-2-reference/)、[対応構成 v1.1](https://smallcomputercentral.com/small-computer-monitor/small-computer-monitor-v1-1/scm-v1-1-configurations/)、[SCM Apps](https://smallcomputercentral.com/scm-apps/) | 同一versionのsource/manualを揃え、FPGAのUART・memory mapへ接続。API entry/register、RST/vector領域とmonitor復帰条件を確認 |
| UNA BIOS | Z80/Z180 SBC向けBIOS。SBCv1/v2、Zeta2、Mark IV等を対象 | [RetroBrew配布資料](https://retrobrewcomputers.org/doku.php?id=software%3Afirmwareos%3Auna%3Abinaries%3Astart)、[導入資料](https://retrobrewcomputers.org/n8vem-pbwiki-archive/0/46653651/81525431/page-UNA%20introduction.html) | 対象source版・対応boardとAPIを確認し、FPGA boardへの移植量を評価 |
| CamelForth | Z80等の組込みCPU向けForth実装 | [作者site](https://camelforth.com/news.php) | 言語・対話環境の参考として扱い、最小入出力・memory・dictionaryの移植契約を調査 |
| Agon MOS | AgonのeZ80上で動くcommand-line環境。file I/O等のAPIを提供 | [公式repository](https://github.com/AgonPlatform/agon-mos)、[MOS資料](https://agonplatform.github.io/agon-docs/MOS/)、[実行形式](https://agonplatform.github.io/agon-docs/mos/Executables/) | eZ80のZ80/ADL mode、address表現、entry/APIを別途調査。現在のZ80/flat 16-bit対応とは別profileで検討 |

各資料の確認は対応実績を意味しない。参考資料を正式なtargetとして採用する場合は、source/firmware/manualの
versionとhash、board構成、再現手順をT14へ記録する。

## 3. FPGA Z80 SBCの参考接続案

```mermaid
flowchart TD
  DAP["CLI / VS Code DAP"] --> Backend["共通debug backend"]
  GDB["GDB RSP client"] --> RSP["host RSP server"]
  RSP --> Backend
  Backend --> Adapter["JTAG host adapter / probe"]
  Adapter --> Bridge["FPGA JTAG debug bridge"]
  Bridge --> Control["halt / step / register access"]
  Control --> CPU["Z80互換core"]
  Bridge --> Arbiter["debug memory access / bus調停"]
  CPU --> Arbiter
  Arbiter --> Memory["SBC RAM / ROM"]
  CPU --> UART["UART / device"]
  Serial["serial terminal / image loader"] --> UART
```

ここではDAPとRSPをhost側の入口、JTAGをFPGA側へのtransportとする案を示す。
実際のprobe/host toolの選定に応じて、RSP serverとbackend adapterの配置を決める。
[Virtual JTAGの公式資料](https://docs.altera.com/r/docs/683705/20.3/virtual-jtag-ip-core-user-guide/applications-of-the-virtual-jtag-ip-core)は、
FPGA内部logicへ接続するcustom debug IPの参考になる。

### FPGA側で成立させる契約

- **debug halt**: 命令境界で停止要求を受理し、bus/device操作の完了と停止応答の時点を決める。Z80のHALT命令による待機と区別する。
- **single step**: 1命令を完了して停止する。prefix、繰返し命令、割込みを1stepとしてどう扱うか固定する。
- **register access**: PC/SP、汎用・index・alternate register、割込み状態等の公開集合と書込み条件を定義する。
- **memory access**: CPUとdebug masterのbus調停、read/write可能領域、ROMやMMIOの扱い、bank導入時のaddress指定を決める。
- **breakpoint**: 最初は少数のPC比較器を候補とし、比較時点・resume時の再停止抑制・ROM上での動作を設計する。
- **clock domain crossing**: JTAG TCKとsystem clock間のcommand/responseを同期し、busy/ack、timeout、reset中の応答を規定する。
- **計測**: 命令完了eventとcounterを後続profilerの接続点として検討する。trace bufferの容量・overflow・取得方法は別deliveryにする。

coreがこれらの信号を既に公開するか、HDL変更が必要かを選定時に確認する。
FPGAを書き込めることと、実行中coreのregister・memory・停止状態へアクセスできることを個別に検証する。

## 4. 将来採用する場合のdelivery案

| 段階 | 最小構成・作業 | 出口 |
| --- | --- | --- |
| 1: 構成選定 | SBC/FPGA/core/probeとhost toolを調査。最初はflat 16-bitのRAM/ROMとUARTを構成案にする | memory map、clock/reset、debug信号、最小C/ASM sample、機材一覧を固定 |
| 2: software契約 | emulator/mock backendでhalt/step/register/memoryと停止理由を定義。実物GDBの対象CPU対応も確認 | CLI/DAPまたはRSPで同じ操作を再現。protocol成功とhardware成功を別記録 |
| 3: HDL simulation | JTAG bridge、CPU停止制御、CDCとmemory調停をtestbenchで検証 | 既知programを命令境界で止め、1step後のPC/register/memoryを期待値と照合 |
| 4: 実機MVP | FPGA上でimage load→実行→PC breakpoint→状態確認→step→resume | 同じprogramのemulator/実機結果を照合。reset・再接続・切断を確認 |
| 5: 実用化 | C source debug、profiler、trace、OS/BIOS wrapper、複数board/profileを必要に応じて採用 | A8/T5、DB2、T13～T15へ接続し、配布consumerと対応matrixを更新 |

この参考構成を採用する場合、最初のprogramには **UART出力とcounter更新のC/ASM program** を提案する。
counterの処理前に停止し、memory/registerを読み、1命令ずつ進めて最終出力・memoryを確認する。
Cの型付き変数表示はA8/T5の別gateとし、実機MVPはaddress/registerで検証できるようにする。

### BIOS / monitorをどこで使うか

将来この構成を採用する際は **SCMonitorの移植と、小さな自作loader＋raw runtime hook** を比較する。
console・image load・実行・monitorへの復帰を先に確定し、disk/OS機能が必要になった段階でRomWBW/HBIOS等を検討する。
JTAGのimage転送を先行する場合も、UART出力を実行確認の独立した観測点に使う。

toolchain側では、console hookをmonitor/BIOS APIへ接続し、必要なC ABIとAPI側register規約をbridgeで整える。
CRTはDATA/BSS・予約stackを初期化し、終了時のstatusとmonitor側SP/registerの復元契約を固定する。
既存raw CRTの終了動作をそのままmonitor復帰に使えるかは、entry/exit wrapperの設計で確認する。

### Intel HEXの位置付け

SCMonitorの[受信loader](https://smallcomputercentral.com/scm-apps/)を利用する案では、Intel HEX出力・転送を調査する。
採用時はaddress、対応record type、checksum、終端、entry指定、transfer失敗の扱いを定義する。
これはAS1のIntel 8080ニーモニックとは別のimage表現であり、採否と実装を別に管理する。

## 5. 将来採用する際の確認事項

| 項目 | 確認すること |
| --- | --- |
| SBC / board | 既存SBCへFPGA拡張boardを接続するか、FPGA board自体をtarget SBCにするか、独自boardを作るか。手元機材、RAM/ROM、UART、JTAG端子 |
| FPGA / core | 合成環境、source/利用条件、必要資源、coreのdebug/命令境界信号、HDL変更の可否 |
| probe / host | 使用可能なprobeとdriver、vendor tool/既存server/独自host adapterの分担、OSと自動試験環境 |
| 停止・割込み | peripheralのclockを進めるか、割込みを保留するか、停止中のDMA/bus masterをどう扱うか |
| memory | 初回の配置、debug readのMMIO副作用、ROM breakpoint、後続のbank/外部memory対応 |
| GDB | CPUを扱えるbuild、register記述、実行image/symbol/debug形式。JTAG・RSP・source-level debugの個別検証 |
| BIOS / monitor | 自作最小loader、SCMonitor、HBIOS等のどこから始めるか。既存firmwareの移植量とcall/return条件 |
| profiler | 全命令trace、counter、samplingの採用範囲、停止による実行時間への影響、buffer容量 |

この資料は構想と参照先の整理であり、機材購入・FPGAへの書込み・firmware変更・新規hardware試験は行っていない。
