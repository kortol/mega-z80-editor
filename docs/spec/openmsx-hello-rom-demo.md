# Hello ROMを実際のopenMSXでデバッグ

- Status: 実物openMSXの表示・breakpoint・step・register/memory確認を実施。Slice 3とは別のROM実験
- Audience: MSX ROMとopenMSXの操作を確認する開発者
- Related: [基本debug設計](dual-debug-design.md)、[Slice 2監査](dual-debug-slice2-audit.md)

## 実行したもの

[Hello ROM source](examples/openmsx-hello-rom.asm)をMZ80 CLIのassembler/linkerでbuildした。
AB headerを持つ16 KiBのNormal cartridgeで、4000H～7FFFHへ配置する。
RAM imageのwriteによる代用ではなく、openMSXの`-cart`から実際に起動した。
実行環境はWindows / openMSX 21.0 / C-BIOS_MSX1。

BIOSのINITXT/CLS/CHPUTを使い、次の2行を表示する。

```text
Hello from MZ80 ROM!
openMSX ROM debug demo
```

cartridge初期化中の状態に依存しないよう文字色・背景色・border色・表示有効化をROMで初期化した。
最後にC000Hへ完了marker=1を書き、EI/HALTの待機loopに入る。

## 観測結果

| 操作 | 実物で確認した値 |
| --- | --- |
| ROM entry breakpoint | PC=4010H、SP=F2ECH |
| 最初のDIをstep | PC=4011H |
| 表示loopのLD A,(HL)をstep | PC=4031H、A=48H（`H`）、HL=4043H |
| 完了markerのstore前 | PC=403CH、A=1、[C000H]=F0H（起動時の値） |
| store後 | PC=403FH、[C000H]=1 |
| 表示確認後の停止 | PC=4041H、A=1、SP=F2ECH、marker=1 |
| GUI上の追加step | HALT待機から割込み入口0038Hへ進み、SP=F2EAHを確認 |
| GUI確認の最後 | 4040Hへbreakpointを置いてresume、PC=4040H / SP=F2ECHで停止 |

実際のSDL windowとPNGの両方で青地のHello表示を確認した。
openMSXのDebuggerメニューからDisassembly / CPU registersを開き、現在PCと命令・register値を表示した。
GUI pane表示はopenMSX自身の機能であり、toolchainのDAP/editor統合済みとは扱わない。

ユーザーから、同じROMが別のエミュレータでも動いたとの報告と画面画像を受領した。
画像のwindow titleは`ASCII MSX2+ - 60 fps (100 %)`で、同じHelloの2行表示を確認できる。
これはユーザー実施の追加動作実績。エミュレータ名・versionやdebug操作の互換性までは確認していない。

高速bootでVRAMの文字列だけを確認した段階では、描画frameが省略されてwindow/PNGが黒いままだった。
表示確認前にthrottleをon、maxframeskipを0にし、1秒の実行で実frameを描画させてから停止・撮影するようにした。
`get_screen`だけを表示成功の証拠にはしない。

## 再現方法

[demo-openmsx-hello-rom.cjs](../../scripts/demo-openmsx-hello-rom.cjs)がbuild、起動、breakpoint/step、表示照合と撮影を行う。
Slice 2のXML transport/helperを使うが、RAM専用の公開adapterにはROMを渡さない。
Windows helperは既定で非表示を維持し、この明示的なデモだけ`visible: true`でopenMSX windowを表示する。
helper自身は引き続きconsoleを持たず、XML stdoutを保持する。

```text
pnpm --filter @mz80/core run build
pnpm --filter @mz80/cli run build
node scripts/demo-openmsx-hello-rom.cjs --keep-open
```

`MZ80_OPENMSX`で実行fileを指定できる。`--build-only`はROM生成のみ。
`--keep-open`なしでは検証と撮影後に終了する。`--output-dir .tmp/openmsx-hello-rom-final`等で成果物の場所を変更できる。
再build時は、そのROMを開いた古いopenMSXを閉じておく（WindowsではROM fileがlockされる）。

成果物は指定directory（既定`.tmp/openmsx-hello-rom/`）の`hello.rom`、`.sym`、`.smap`、`.lst`、
`hello-rom.png`、`screen.txt`、`debug-report.json`。
今回最後に画面確認した成果物は`.tmp/openmsx-hello-rom-final/`に保持した。
ROM SHA-256は`daea46656559a645aed987230123933eeabf2a03aa0e3c4c1300650a1255256f`。

demo専用の`OPENMSX_HOME`を成果物directory内へ設定し、元の環境値はhelper起動後に戻す。
これは[openMSXのuser directory指定](https://openmsx.org/manual/setup.html)を使い、通常のDocuments下の設定や撮影directoryを変更しない。

keep-open中は通常のopenMSX GUIを操作できる。起動元のstdinへJSON行`{"id":"pc","command":"reg PC"}`を送ると、
同じXML接続で追加のデバッグcommandも実行できる。これはローカル実験用の操作口。

## 回帰確認と残る範囲

visible指定の追加後、XML/transport/adapterの3 suites / 42 testsとCLI typecheckを確認した。
ROM sampleは上記の実物実行で検証した。
汎用cartridge/slot/bank契約、project・CLI/DAPのbackend選択、source breakpointの製品統合は未完了。
基本MVPの進捗は2/3 Slice（66.7%）を維持する。
