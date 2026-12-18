# Z80用OSの参考資料

更新日・資料確認日: 2026-12-16

CP/M、MSX-DOS、S-OS以外のOSを調査する際の入口。
この一覧は参考資料であり、[Feature Plan](scc-feature-plan.md)への正式採用や本toolchainの対応実績を表さない。
採用時の調査手順は[実現性・論点台帳](scc-feature-feasibility.md)を参照する。
OSより下の層とFPGA Z80のJTAG構想は[SBC向けBIOS・monitor・実行環境](scc-sbc-environment-references.md)を参照する。

## OS一覧と参照先

| OS | 系統・主な対象 | 参照資料 | 対応を検討する際の確認点 |
| --- | --- | --- | --- |
| Z-System / ZSDOS | CP/M互換・拡張系。ZSDOSとZCPR系command processorの組合せ | [RomWBW User Guide](https://wwarthen.github.io/RomWBW/UserGuide/)、[ZSDOS配布資料](https://www.gaby.de/ftp/pub/cpm/znode51/specials/zsdossrc/zsdos.htm) | 組合せとversionを固定し、既存CP/M runtimeで動く範囲と拡張APIを検証 |
| MP/M II | Digital Researchのマルチユーザー・マルチタスクOS | [MP/M II User's Guide](https://www.cpm.z80.de/manuals/mpm2ug.pdf)、[System Implementor's Guide](https://www.bitsavers.org/pdf/digitalResearch/mpm_II/MPM_II_System_Implementors_Guide_1981.pdf) | processごとのmemory・console・終了処理と、runtimeの共有状態・再入条件を確認 |
| TurboDOS | Z80向けのCP/M系OS。複数ユーザー・network構成も対象 | [Software 2000 User's Guide](https://www.bitsavers.org/pdf/software2000/Users_Guide_to_TurboDOS_Sep1981.pdf)、[Z80 Programmer's Guide](https://bitsavers.trailing-edge.com/pdf/northstar/turbodos/NorthStar_TurboDOS_Z80_PrgGuide.pdf) | 対象version・機種を固定し、programのload/復帰、互換APIと固有serviceを確認 |
| SymbOS | MSX、Amstrad CPC/PCW等のZ80機向けGUI・マルチタスクOS | [公式site](https://www.symbos.org/)、[User Manual](https://www.symbos.org/download/20170830-V30/symbos-manual.pdf) | 対象機種・OS版、application形式・ABI、memoryとGUI/message APIを調査。manualの版を確認 |
| UZI | Unix: Z80 Implementation。歴史的なUnix系実装 | [作者の配布page](https://www.dougbraun.com/uzi.html) | Z80版とZ280版の対象を選び、build環境・実行形式・syscall・libraryを調査 |
| FUZIX | Z80を含む複数CPU向けのUnix系OS | [公式site・release情報](https://www.fuzix.org/) | 公式siteが案内するrepository/tagと対象boardを固定し、compiler・実行形式・syscall ABIを確認 |
| TRSDOS / LDOS / LS-DOS | TRS-80系の機種・世代別OS群 | [Misosys Software and Documents](https://www.tim-mann.org/misosys.html) | 最初の機種とOS version、program形式・OS entry・memory配置を選定。公開manual/imageを照合 |
| TR-DOS | ZX SpectrumとBeta Disk interface系のdisk OS | [概要・資料入口](https://en.wikipedia.org/wiki/TR-DOS) | 対象interface/ROM・機種を固定し、loader・disk API・BASIC/ROMへの依存を一次資料で確認 |
| iS-DOS | ZX Spectrum互換機向けdisk OS | [概要・資料入口](https://en.wikipedia.org/wiki/IS-DOS) | 対象版のmanual/source・system call表を確保し、memory占有とprogramの実行条件を確認 |
| Zeal 8-bit OS | Z80 assemblyで実装された移植可能なOS | [公式repository・SDK/source](https://github.com/Zeal8bit/Zeal-8-bit-OS)、[機種側の導入資料](https://www.zeal8bit.com/getting-started/) | 対象release/board、SDKのABI・link配置、OS call、emulator/実機での実行を確認 |
| NostOS | RC2014等のZ80/8080機向け独自OS | [公式repository・仕様](https://github.com/sbelectronics/nostos) | 独自APIとdisk形式、対象CPU・board、対応deviceとtoolchain連携を調査 |

概要pageは調査入口として使い、採用時には対象版の一次資料・source・実物生成物を揃える。
公式siteやrepositoryの移転・更新に備え、採用するrelease/commit、manualの版、imageのhashをT14で記録する。

## 今回のtoolchainでの調査順の案

| 順序 | 対象 | 調査の狙い | 最初の出口 |
| --- | --- | --- | --- |
| 1 | Z-System / ZSDOS | 既存CP/M runtimeを再利用できる範囲の確認 | 固定したOS構成上でconsole・startup・終了を含む既存programを実行 |
| 2 | SymbOS | MSXを含む機種上のGUI application対応を調査 | applicationの最小imageを既存toolで再現し、必要ABI/APIを一覧化 |
| 3 | Zeal 8-bit OS | 公開source/SDKを使った独立targetの検討 | SDK sampleを再現し、本compilerとのABI・format差分を固定 |
| 4 | FUZIX | Unix系application対応の規模を調査 | 1 board/tagのsampleを再現し、実行形式・syscall・libraryの必要変更を記録 |

これは調査順の提案であり、実装順・互換性・工数の確定ではない。
他OSも、利用したい機種/programと検証環境が揃えば個別に採用判断できる。

## 共通して区別する対応範囲

1. OS自体をemulator/実機で起動できること。
2. 本assembler/linkerでそのOS向けimageを生成できること。
3. 本compilerとCRT/runtimeでapplicationをbuild・実行・終了できること。
4. OS固有API、file I/O、GUI、複数process等の採用機能が動くこと。
5. debugger/profilerと配布済みconsumerで同じ構成を再現できること。

各段階を別のgateとして記録する。今回実施したのは資料の整理であり、新たなOSのbuild・起動・実行検証は行っていない。
