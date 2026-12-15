# TsSccCompiler Binary ABI and Stack Frame

更新日: 2026-12-10

## Status and Scope

この文書は `TsSccCompilerAdapter` が出力する current C Subset ABI の実装仕様である。対象は TypeScript source path の `.scc.asm` emitter である。

既定 compatibility profile は **Small-C** とする。これは `.scc.asm` syntax、bundled runtime、C call boundary を Small-C 系へ寄せる方針を表す。historic Small-C/SCC implementation と binary ABI の全細部が一致することは、external object/assembler interoperability test で個別に証明されるまで `P` とする。

**SDCC `__sdcccall(0)`** は将来の追加 compatibility profile 候補であり、既定 ABI ではない。stack-only、caller cleanup、16-bit `HL` return は近いが、8-bit return、argument layout、hidden aggregate-return slot を独立に検証する必要がある。

内部 TS ABI の stack/frame、call/return、byte-packed aggregate layout は source-path CP/M runtime で確認済みである。A6の通常C呼出しでは汎用registerをcaller-clobberedとし、external object互換とは区別する。

## Data Layout

| value | size | representation |
| --- | --- | --- |
| `char` | 1 byte | byte |
| `int` | 2 bytes | little-endian word |
| optional `float` (F1 Slice 1) | 4 bytes | IEEE binary32 little-endian; requires runtime feature float |
| scalar/aggregate/function pointer | 2 bytes | little-endian address |
| struct/union | semantic size bytes | byte-packed current layout |

- aggregate copy は semantic field offset を使う byte copy である。
- current layout に padding/alignment rule はない。Z80 の byte addressability を前提とし、`sizeof` と field offset は semantic layout の値を使う。
- `char` pointer arithmetic は stride 1、`int` は stride 2、`T (*)[N]` は `N * sizeof(T)` を row stride とする。`T (*)[N1][N2]...` の stride は `N1 * N2 * ... * sizeof(T)` であり、各 postfix subscript は残りの次元積を用いる。

## Stack Frame

frame pointer register は使わない。`IX` / `IY` は保存・frame access に利用せず、local/argument address は都度 `HL = SP + offset` で求める。

```text
lower address
SP + 0                 local slot 0 / first reserved byte
...                    user local slots
...                    compiler temporary aggregate slots
SP + localBytes        return address, low byte
SP + localBytes + 1    return address, high byte
SP + localBytes + 2    nearest argument slot
...                    remaining argument slots
higher address
```

- function entry で `localBytes` 回 `dec sp` し、全 return path で同じ回数 `inc sp` してから `ret` する。
- user locals を先に並べ、aggregate producer/return 用 temporary slot をその後ろに追加する。
- local offset は frame bottom (`SP + 0`) 基準、argument offset は `localBytes + 2 + trailingArgumentBytes` 基準で計算する。
- expression evaluation 中の `push` により `SP` が動くため、emitter は `stackDelta` を offset に加算して local/argument address を補正する。

### Internal variadic calls

Variadic functions are an internal TypeScript-source-path ABI only; external variadic declarations and object interoperability are not supported. A variadic call pushes every two-byte slot right-to-left. Thus fixed parameters appear after the return address in declaration order; an aggregate-return hidden destination pointer remains the nearest slot. The caller still pops every slot after return.

`va_list` is a two-byte pointer to the current variadic slot. `va_start(list, lastFixed)` initializes it to the first optional slot, `va_arg(list, T)` reads one two-byte slot then advances it by two, and `va_end(list)` is a no-op. `va_arg` accepts `int`, `char` (low-byte narrowing), scalar pointers, and function pointers only.

## Calls and Returns

| operation | contract |
| --- | --- |
| scalar/pointer argument | caller pushes ABI-width value; caller cleans pushed bytes after return |
| aggregate argument | caller materializes source to storage and passes its 2-byte address |
| scalar/pointer return | callee returns value in `HL` |
| aggregate return | caller allocates destination and passes its address as hidden argument slot 0; callee byte-copies to it and performs normal return |
| argument cleanup | caller pops every pushed argument, including aggregate hidden destination address |

For aggregate-returning functions, user parameter slot `n` is lowered as ABI slot `n + 1`; slot 0 is the hidden destination pointer.

## Compatibility Profiles

### Optional float transport and arithmetic (F1 Slice 1/2)

floatのparameterは4-byte値渡しで、評価時にsnapshotする。calleeによる変更はcallerに伝播しない。
非variadicでは引数を左からpushし、float内はhigh word→low wordの順とする。
float returnはcallerの4-byte temporaryへのcopyで、user引数の後にdestination pointerをpushする。
callee入口のSP+2がこのpointerになり、cleanupはcallerが行う。HLにfloat値は返さない。

floatを値で含むsignature（aggregate内を含む）は `__ts_f32_v1_<name>`、static-frame側は
`__ts_static_frame_f32_v1_<name>` を使う。通常のinteger/pointer-only signatureは従来どおり。
float local/parameter/temporaryの静的frameは実際のbyte数を予約する。
既存のstatic-frame再入・callback・automatic aggregate等の制限は維持する。

固定float引数とinteger varargsは通常ABIで対応する。variadic callはuser引数を逆順pushし、
float returnのdestination pointerだけ最後にpushする。`va_start` は4-byte fixed引数を数える。
floatをoptional引数に渡す呼出しと `va_arg(float)` はdouble未対応のため拒否する。

Slice 1は宣言・初期化・搬送、Slice 2は四則演算・比較・真偽・整数変換を提供する。
式のfloat値は4-byte temporaryにsnapshotし、演算helperへpointer/intだけで渡す。
helperは通常のstack ABIで呼び、static-frame callerからも同じ入口を使う。
AF/BC/DE/HLは一時用途、IX/IYは保持、SPは各returnでbalanced。
生成Z80の検査でhelper最大追加stackは142 bytes（callee入口以降。callerの引数・return address・temporaryを除く）。
共有DATA/BSSとheapは使わない。compound lvalueのaddressは一度だけ評価し、postfixは更新前のsnapshotを返す。
literalのdecimal→binary32は整数計算でnearest-evenに直接丸め、signed zero/subnormalを保持する。
詳細と後続タスクは [F1 design](scc-float-design.md) を参照する。

opt-in `ts-static-frame` v1 は scalar/object-pointer direct-call MVP を提供する。
local / argument は BSS frame、return は HL、runtime bridge は既存 stack ABI。
公開関数名を version 付き symbol にし、compile program / project build の preflight が通常 ABI 参照との
不一致を拒否する。詳細は [static-frame design](scc-ts-static-frame-abi-design.md)。

| profile | role | current status | compatibility boundary |
| --- | --- | --- | --- |
| `smallc` | default target profile | P | current `.scc.asm` and bundled runtime pass; historic Small-C external object ABI needs proof |
| `z80scc-096-sp-v1` | optional managed foreign profile | S | Locked SP profile: typed scalar/pointer bridges, data and synchronous callbacks; CLI/project/archive/multiple TUs; CP/M/raw/MSX, numeric selection and package/VSIX consumers |
| `sdcccall0` | future optional profile | N | requires distinct return/register/argument lowering and interop tests |
| `sdcccall1` | not planned as default | N | register argument passing and different return registers conflict with the default profile |
| `msxc-nonrec` | not planned as default | N | register-first, non-recursive calling convention |
| `hitech-compiled` | research target | N | requires compiled auto/parameter blocks and linker overlay, not just call lowering |

Small-C proof obligations are: 8/16-bit return register, argument push order and byte widening, caller/callee cleanup, pointer/function-pointer call, and aggregate convention where the selected Small-C implementation supports it.

A4は [外部interop設計](scc-external-interop-design.md) の4 Sliceを完了した（100%）。
参照profileはZ80SCC/zcc 0.96の既定SP出力`z80scc-096-sp-v1`。
[Slice 1監査](scc-external-slice1-audit.md)のとおり、外部signed char helperをprivate namespaceへ分離し、
間接callの`$+5`式を再配置可能にした。TSのzero extensionは維持する。
型付きimport/export・data共有・同期callbackの再入・static-frame outboundを[Slice 2](scc-external-slice2-audit.md)で実装した。
[Slice 3](scc-external-slice3-audit.md)でCLI/project・native archive・複数TUと内容hash付きmetadata/ABI preflightを統合した。
[Slice 4](scc-external-slice4-audit.md)でplatform/numeric/通常・縮小配布/VSIXと実測・総合検証を完了した。
既存の`smallc`一般の評価はPを維持する。
取込み対象は外部生成ASMをmz80で再assembleしたnative REL/archive。ASxxxx等の元object形式は初期A4の対象外。

## Register Contract

C1の搬送経路は新しい整数型をsignatureに含む関数を `__ts_i16_v1_`、static-frameでは
`__ts_static_frame_i16_v1_` で識別する。float値渡しとの合成prefixもlink検査で区別する。
APIのintegerModel、CLIの--integer-model、projectのcc.integerModelでc89-16を選択できる。
8/16-bit整数演算を含むopt-in設定である。演算helperは必要時だけREL内へprivate生成し、両ABIでDE/HL operand・IX/IY/SP保存の契約を使う。
既知runtime providerは元のsymbol名を維持し、
同一TUの利用者定義は通常通りversion化する。
C1は4/4 Sliceを完了し、raw/MSX・numeric選択・配布の検証根拠は [platform監査](scc-integer-slice4-audit.md) を参照する。
prototype・pointer互換性と検証範囲は [C1 design](scc-integer-design.md) を参照する。
Slice 1の静的address・storage・別TU/private symbolの実行根拠は [監査表](scc-integer-slice1-audit.md) にまとめる。
Slice 2のsigned/unsigned演算・変換・helper契約は [演算監査](scc-integer-slice2-audit.md) を参照する。
Slice 3のfloat・size_t・variadic・library契約は [連携監査](scc-integer-slice3-audit.md) を参照する。
`c89-16`ではuint16/float変換にprivate `mz80_f32_v1_from_uint` / `mz80_f32_v1_to_uint`を使う。
numeric runtimeはlegacy16でbootstrapし、helperの整数wordは16-bitのbit値として受け渡す。
internal variadicは2-byte slotを維持し、char系・shortはint、unsigned shortはunsigned intへ昇格する。
非昇格型でのva_argは診断する。floatの既定昇格先double、およびstatic-frameのvariadicは未対応。
static-frameの固定引数native bridgeはstring・ctype・stdlib・heapを扱う。callbackを要するqsort/bsearchは対象外。

| register | current use | contractual status |
| --- | --- | --- |
| `HL` | expression result, address calculation, scalar/pointer return | caller-clobbered; return value in HL |
| `DE`, `BC`, `AF` | emitter/helper temporaries | caller-clobbered |
| `IX`, `IY` | not used as frame pointer by current emitter | caller-clobbered; no general preservation promise |
| `SP` | frame base and evaluation stack | must be balanced at every return/call boundary |

## Verification Matrix

| ABI feature | code authority | runtime evidence | status |
| --- | --- | --- | --- |
| SP-relative local byte/word access | `emitLoadStackAddrToHl()` | local char/int adapter tests | S |
| positive-offset argument access | `layoutFunction()` | one/two argument runtime tests | S |
| caller argument cleanup | call emitter | nested and multi-argument runtime tests | S |
| scalar/pointer `HL` return | return emitter | scalar/pointer return runtime tests | S |
| aggregate hidden return slot | lowering `paramSlotBase = 1` | struct/union aggregate return tests | S |
| aggregate temporary slots | lowering allocation + frame layout | aggregate call/field consumer runtime tests | S |
| Z80SCC 0.96 SP managed interoperability | A4 fixed profile `z80scc-096-sp-v1` | 4 Slice完了。参照lock/bridge/data/callback、CLI/project・archive・複数TU、platform/numeric/配布/VSIXを検証 | S |
| Small-C external assembler/object interoperability (general) | compatibility family | 他のSmall-C実装・flags・native object形式へ固定profileの成功を一般化しない | P |
| SDCC `__sdcccall(0)` interoperability | compatibility profile | no implementation/test | N |
| byte-packed aggregate layout | semantic layout + emitter | unaligned `char`/`int`/`char` struct と union の by-value call/hidden-return CP/M test | S |
| register preserved/clobbered set | A6: AF/BC/DE/HL/IX/IY caller-clobbered, SP balanced | searchRuntime callback destroys all general registers while caller locals survive | S |
| stack alignment | none required/defined | Z80 byte-addressable stack only | N |

## Non-Goals

A6の詳細とcomparator境界は [search design](scc-search-design.md) を参照する。
numeric helper固有のIX/IY保存とstartupのBIOS caller-context復元は、それぞれの既存契約を維持する。
alternate register / I / R / IFFは一般C ABIの値受渡しAPIにしない。

- This is not an ABI stability promise for external object modules yet.
- External varargs、double、`%f`、VLA、および external object ABI interoperability は current contract の外である。
  floatの専用parse/format APIは通常のpointer/int引数で呼び出す（[F1 design](scc-float-design.md)）。
- Fixed-size recursive array descriptors are supported internally: `T [D0][D1]...[Dn]` decays to `T (*)[D1]...[Dn]`, and pointer add/difference stride is the product of all trailing bounds and the final element size. This frame model applies to every fixed dimension count.
