import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { run } from '../../src/cli/run';
import { DEFAULT_PROJECT_INCLUDE } from '../../src/core/settings';
import { maskText } from '../../src/detection/mask';
import { Syntax } from '../../src/detection/types';
import { parseStore, StoreData } from '../../src/storage/marks';
import { languageForPath, languageFromContent, matchesAny, resolveDocumentLanguage } from '../../src/util/paths';
import { detect, lines, outline } from './helpers';
import {
  BLADE_SAMPLE,
  FORTRAN_FIXED_SAMPLE,
  FORTRAN_FREE_SAMPLE,
  FSHARP_SAMPLE,
  GRAPHQL_SAMPLE,
  JULIA_SAMPLE,
  MATLAB_LEGACY_SAMPLE,
  MATLAB_SAMPLE,
  PRISMA_SAMPLE,
  VB_SAMPLE,
  VBA_CLS_SAMPLE,
  VERILOG_SAMPLE,
} from './batchLanguageSamples';

const crlf = (t: string) => t.replace(/\n/g, '\r\n');

function assertMaskShape(src: string, syntax: Syntax): void {
  for (const input of [src, crlf(src)]) {
    const out = maskText(input, syntax);
    assert.strictEqual(out.length, input.length, `${syntax} 遮罩後長度改變`);
    assert.strictEqual(
      [...out].every((c, i) => (c === '\n') === (input[i] === '\n') && (c === '\r') === (input[i] === '\r')),
      true,
      `${syntax} 遮罩後換行位置改變`,
    );
  }
}

function checkBoth(sample: string, languageId: string, want: object): void {
  const r = detect(sample, languageId);
  assert.deepStrictEqual(r.errors, [], `${languageId} 規則錯誤`);
  assert.deepStrictEqual(outline(r.symbols), want, languageId);
  assert.deepStrictEqual(outline(detect(crlf(sample), languageId).symbols), want, `${languageId}（CRLF）`);
}

describe('GraphQL、Prisma、Blade、MATLAB、Julia、Fortran、Verilog／SystemVerilog、F#、VB', () => {
  describe('遮罩（maskText）', () => {
    it('GraphQL：# 註解、""" 說明字串（含 \\""" 跳脫）、"..." 字串，單引號不吃掉整行', () => {
      const src = lines(
        '# type FakeComment {}',
        '"""',
        'escaped \\""" still doc type FakeDoc {}',
        '"""',
        'type Real { desc: "type FakeStr {}" }',
        "type AfterApostrophe { id: ID! }",
      );
      assertMaskShape(src, 'graphql');
      const out = maskText(src, 'graphql');
      assert.ok(!out.includes('FakeComment'));
      assert.ok(!out.includes('FakeDoc'));
      assert.ok(!out.includes('FakeStr'));
      assert.ok(out.includes('type Real'));
      assert.ok(out.includes('type AfterApostrophe'));
    });

    it('Prisma：//、///、/* */ 註解與 "..." 字串，單引號不誤吃後續程式碼', () => {
      const src = lines(
        '// model FakeLine {}',
        '/// model FakeDoc {}',
        '/* model FakeBlock {} */',
        'model Real { note String @default("model FakeStr {}") }',
      );
      assertMaskShape(src, 'prisma');
      const out = maskText(src, 'prisma');
      assert.ok(!out.includes('FakeLine'));
      assert.ok(!out.includes('FakeDoc'));
      assert.ok(!out.includes('FakeBlock'));
      assert.ok(!out.includes('FakeStr'));
      assert.ok(out.includes('model Real'));
    });

    it('Blade：{{-- --}} 與 HTML 註解遮蔽，未閉合 {{-- 線性結束', () => {
      const src = lines(
        "{{-- @section('fake1') --}}",
        "<!-- @section('fake2') -->",
        "@section('real')",
        '{{-- unclosed comment',
        "@section('fake3')",
      );
      assertMaskShape(src, 'blade');
      const out = maskText(src, 'blade');
      assert.ok(!out.includes('fake1'));
      assert.ok(!out.includes('fake2'));
      assert.ok(!out.includes('fake3'));
      assert.ok(out.includes("@section('real')"));
    });

    it('MATLAB：% 與巢狀 %{ %} 註解、%% 保留標記但遮蔽標題內關鍵字、... 接續註解、字串與轉置符號分辨', () => {
      const src = lines(
        '% function fakeLine()',
        '%{',
        '  %{',
        '    function fakeNested()',
        '  %}',
        '  %% FakeSection',
        '%}',
        '%% Real section with function and end',
        "a = 'it''s function fakeSingle end';",
        'b = "say ""function fakeDouble end""";',
        "c = A' + B.' + (A + B)' + [1 2]' + C{1}' + A'';",
        'd = 1 + ... function fakeCont end',
        '    2;',
      );
      assertMaskShape(src, 'matlab');
      const out = maskText(src, 'matlab');
      assert.ok(!out.includes('fakeLine'));
      assert.ok(!out.includes('fakeNested'));
      assert.ok(!out.includes('FakeSection'));
      assert.ok(!out.includes('fakeSingle'));
      assert.ok(!out.includes('fakeDouble'));
      assert.ok(!out.includes('fakeCont'));
      assert.ok(out.includes('%%                                   '));
      assert.ok(out.includes("A' + B.' + (A + B)' + [1 2]' + C{1}' + A''"));
    });

    it('Julia：# 與巢狀 #= =# 註解、"""、$(...) 插值、字元字面值與轉置符號分辨、大量未閉合 "$((" 不溢位', () => {
      const src = lines(
        '# function fakeLine() end',
        '#= outer #= inner function fakeNested() end =# still comment =#',
        's1 = """',
        'function fakeTriple() end',
        '"""',
        's2 = "val $(foo("function fakeInterp() end")) end"',
        "c = 'x'; t = A' + (A + B)' + v[1]'",
        'cmd = `echo function fakeCmd end`',
      );
      assertMaskShape(src, 'julia');
      const out = maskText(src, 'julia');
      assert.ok(!out.includes('fakeLine'));
      assert.ok(!out.includes('fakeNested'));
      assert.ok(!out.includes('fakeTriple'));
      assert.ok(!out.includes('fakeInterp'));
      assert.ok(!out.includes('fakeCmd'));
      assert.ok(out.includes("c = ' '; t = A' + (A + B)' + v[1]'"));
      const deep = Array.from({ length: 3000 }, () => 'x = "$("').join('\n');
      assert.doesNotThrow(() => maskText(deep, 'julia'));
    });

    it('Fortran：自由格式 ! 與字串雙引號跳脫；固定格式第 1 欄 C/c/*/!/D 註解與第 6 欄 ! 續行', () => {
      const freeSrc = lines(
        '! subroutine fakeFree()',
        's = "subroutine ""fakeStr""()"',
        "t = 'end ''function'' fake'",
        'subroutine realFree()',
      );
      assertMaskShape(freeSrc, 'fortranFree');
      const freeOut = maskText(freeSrc, 'fortranFree');
      assert.ok(!freeOut.includes('fakeFree'));
      assert.ok(!freeOut.includes('fakeStr'));
      assert.ok(freeOut.includes('subroutine realFree()'));

      const fixedSrc = lines(
        'C     SUBROUTINE FAKE1()',
        'c     SUBROUTINE FAKE2()',
        '*     SUBROUTINE FAKE3()',
        'D     SUBROUTINE FAKE4()',
        '      X = A +',
        '     ! B ! inline comment FAKE5',
        '      SUBROUTINE REAL_FIXED()',
      );
      assertMaskShape(fixedSrc, 'fortranFixed');
      const fixedOut = maskText(fixedSrc, 'fortranFixed');
      assert.ok(!fixedOut.includes('FAKE1'));
      assert.ok(!fixedOut.includes('FAKE2'));
      assert.ok(!fixedOut.includes('FAKE3'));
      assert.ok(!fixedOut.includes('FAKE4'));
      assert.ok(!fixedOut.includes('FAKE5'));
      assert.ok(fixedOut.includes('     ! B '));
      assert.ok(fixedOut.includes('SUBROUTINE REAL_FIXED()'));
    });

    it('Verilog／SystemVerilog：//、/* */、"..." 遮蔽，位元字面值 8\'hFF 與 \'0 不被當字串', () => {
      const src = lines(
        '// module fakeLine; endmodule',
        '/* module fakeBlock; endmodule */',
        'localparam A = 8\'hFF; localparam B = \'0; localparam C = \'1;',
        'string msg = "module fakeStr; endmodule";',
        'module real_mod; endmodule',
      );
      assertMaskShape(src, 'verilog');
      const out = maskText(src, 'verilog');
      assert.ok(!out.includes('fakeLine'));
      assert.ok(!out.includes('fakeBlock'));
      assert.ok(!out.includes('fakeStr'));
      assert.ok(out.includes("localparam A = 8'hFF; localparam B = '0; localparam C = '1;"));
      assert.ok(out.includes('module real_mod; endmodule'));
    });

    it('F#：// 與巢狀 (* *) 註解、"""、@""、$""、字元與泛型 \'T 分辨、大量未閉合 "$" 不溢位', () => {
      const src = lines(
        '// let fakeLine x = x',
        '(* outer (* inner let fakeNested x = x *) *)',
        'let a = """let fakeTriple x = x"""',
        'let b = @"path\\""let fakeVerbatim x = x"""',
        'let c = $"hi {format "let fakeInterp x = x"} {{literal}}"',
        "let ch = 'z'",
        "let id (x: 'T) = x'",
      );
      assertMaskShape(src, 'fsharp');
      const out = maskText(src, 'fsharp');
      assert.ok(!out.includes('fakeLine'));
      assert.ok(!out.includes('fakeNested'));
      assert.ok(!out.includes('fakeTriple'));
      assert.ok(!out.includes('fakeVerbatim'));
      assert.ok(!out.includes('fakeInterp'));
      assert.ok(out.includes("let ch = ' '"));
      assert.ok(out.includes("let id (x: 'T) = x'"));
      const deep = Array.from({ length: 3000 }, () => 'let x = $"{"').join('\n');
      assert.doesNotThrow(() => maskText(deep, 'fsharp'));
    });

    it('VB：\' 與 Rem 註解（行首與冒號後、含 CRLF，不誤傷 Remove）、"" 跳脫與 $"" 插值', () => {
      const src = lines(
        "' Sub FakeQuote()",
        'Rem Sub FakeRem()',
        'REM',
        'x = 1 : Rem Sub FakeColonRem()',
        'Remove(x)',
        's = "Sub ""FakeStr""()"',
        't = $"val {Format("Sub FakeInterp()")} {{ok}}"',
        'Sub RealSub()',
      );
      assertMaskShape(src, 'vb');
      const out = maskText(src, 'vb');
      assert.ok(!out.includes('FakeQuote'));
      assert.ok(!out.includes('FakeRem'));
      assert.ok(!out.includes('FakeColonRem'));
      assert.ok(!out.includes('FakeStr'));
      assert.ok(!out.includes('FakeInterp'));
      assert.ok(out.includes('Remove(x)'));
      assert.ok(out.includes('Sub RealSub()'));
      const deep = Array.from({ length: 3000 }, () => 'Dim x = $"{"').join('\n');
      assert.doesNotThrow(() => maskText(deep, 'vb'));
    });
  });

  describe('偵測規則與不可誤判', () => {
    it('GraphQL：type／interface／input／enum／union／scalar／extend type、具名操作、fragment、directive（LF 與 CRLF）', () => {
      checkBoth(GRAPHQL_SAMPLE, 'graphql', {
        'macro auth@7-7': {},
        'class DateTime@9-9': {},
        'class Role@11-14': {},
        'class Node@16-18': {},
        'class Product@20-25': {},
        'class CreateProductInput@27-30': {},
        'class SearchHit@32-32': {},
        'class Query@34-36': {},
        'block ProductFields@38-41': {},
        'function GetProduct@43-47': {},
        'function AddProduct@49-53': {},
        'function OnProductUpdated@55-59': {},
      });
    });

    it('GraphQL：匿名 query、schema 欄位與型別內欄位名稱不會誤判', () => {
      const src = lines(
        'schema {',
        '  query: Query',
        '  mutation: Mutation',
        '}',
        'query {',
        '  viewer { id }',
        '}',
        'query ($id: ID!) {',
        '  node(id: $id) { id }',
        '}',
        '{ ping }',
      );
      assert.deepStrictEqual(outline(detect(src, 'graphql').symbols), {});
    });

    it('Prisma：model、enum、type、view、generator、datasource（LF 與 CRLF），欄位名不誤判', () => {
      checkBoth(PRISMA_SAMPLE, 'prisma', {
        'block db@4-7': {},
        'block client@9-12': {},
        'class OrderStatus@14-18': {},
        'class Address@20-24': {},
        'class Order@26-32': {},
        'class ActiveOrderSummary@34-38': {},
      });
    });

    it('Blade：@section（含行內兩參數、@show、@stop、@endsection）、@push、@prepend、@yield、@component、@include（LF 與 CRLF）', () => {
      checkBoth(BLADE_SAMPLE, 'blade', {
        'block title@3-3': {},
        'block sidebar@5-8': {
          'reference partials.menu@6-6': {},
        },
        'block content@10-21': {
          'block banner@12-12': {},
          'partial components.alert@13-16': {
            'reference partials.notice@14-14': {},
          },
          'block summary@17-19': {},
        },
        'block scripts@23-25': {},
        'block styles@27-29': {},
      });
      const r = detect(BLADE_SAMPLE, 'blade');
      const menu = r.symbols[1].children[0];
      assert.strictEqual(menu.kind, 'reference');
      assert.strictEqual(menu.target, 'partials.menu');
      assert.strictEqual(menu.ruleId, 'blade-include');
    });

    it('MATLAB：classdef、methods 內方法（含多回傳值與 get.Prop）、頂層與巢狀 function、%% 區段標題、a(end) 索引（LF 與 CRLF）', () => {
      checkBoth(MATLAB_SAMPLE, 'matlab', {
        'class SignalFilter@7-40': {
          'method SignalFilter@13-15': {},
          'method apply@17-28': {},
          'method get.Gain@30-32': {},
          'method unitFilter@36-38': {},
        },
        'heading Script Helper Section@42-42': {},
        'function smoothSignal@43-49': {
          'function helperStep@46-48': {},
        },
      });
    });

    it('MATLAB：沒有 end 的舊式 function 與各種回傳寫法（LF 與 CRLF），控制流程與賦值不誤判', () => {
      checkBoth(MATLAB_LEGACY_SAMPLE, 'matlab', {
        'function legacyMain@0-6': {},
        'function legacyHelper@8-13': {},
        'function legacyNoArgs@15-16': {},
      });
      const noise = lines(
        'x = 1;',
        'y = sin(x(end));',
        'function_handle = @cos;',
        'if x > 0',
        '    disp(x);',
        'end',
        '%%% triple percent comment',
        '%%',
      );
      assert.deepStrictEqual(outline(detect(noise, 'matlab').symbols), {});
    });

    it('Julia：module、abstract type、mutable struct、struct、macro、function、單行函式、do／let／try／if／for 與索引 end（LF 與 CRLF）', () => {
      checkBoth(JULIA_SAMPLE, 'julia', {
        'block SignalLab@4-57': {
          'class AbstractFilter@6-6': {},
          'class MovingAverage@8-12': {
            'function MovingAverage@11-11': {},
          },
          'class GainConfig@14-16': {},
          'macro timed_log@18-23': {},
          'function apply!@25-48': {},
          'function scale@50-50': {},
          'function normalize!@51-51': {},
          'function compute_block@52-55': {},
        },
      });
    });

    it('Julia：x[i] = …、a == b、f(x) == b、關鍵字參數呼叫與流程控制不可誤判成函式', () => {
      const noise = lines(
        'x[i] = 1',
        'arr[1:end] = zeros(5)',
        'a == b',
        'f(x) == 42',
        'f(x) != 0',
        'f(x) => y',
        'plot(x, y; color = :red, lw = 2)',
        'foo(a = 1, b = 2)',
        'val = bar(k = 3)',
        'if check(x)',
        '    println(x)',
        'end',
        'for i in 1:10',
        '    x[i] += 1',
        'end',
        'return compute(x)',
      );
      assert.deepStrictEqual(outline(detect(noise, 'julia').symbols), {});
    });

    it('Fortran（自由格式與固定格式）：program／module／submodule／subroutine／function（各前綴與 result）／type／interface，所有語言 ID 皆適用（LF 與 CRLF）', () => {
      const wantFree = {
        'block GeometryMod@1-43': {
          'class Vec2@4-7': {},
          'block norm@9-11': {},
          'block interface@13-17': {
            'function Integrand@14-16': {},
          },
          'function norm_vec2@21-24': {},
          'function scale_all@26-36': {},
          'function legacy_sum@38-41': {},
        },
        'block GeometryExtra@45-51': {
          'function dump_vec@47-50': {},
        },
        'block Runner@53-56': {},
      };
      for (const lang of ['FortranFreeForm', 'fortran', 'fortran-modern']) {
        checkBoth(FORTRAN_FREE_SAMPLE, lang, wantFree);
      }

      const wantFixed = {
        'function COMPUTE@3-13': {},
        'function DOT2@14-17': {},
      };
      for (const lang of ['FortranFixedForm', 'fortran_fixed-form']) {
        checkBoth(FORTRAN_FIXED_SAMPLE, lang, wantFixed);
      }
    });

    it('Fortran：call foo(...)、type(X) 變數宣告、type is (...)、module procedure、end function 不誤判', () => {
      const noise = lines(
        'type(Vec2) :: p',
        'type is (Vec2)',
        'call compute(a, b)',
        'module procedure helper_impl',
        'end function foo',
        'end subroutine bar',
        'endfunction baz',
        'read(10, *, end=99) x',
      );
      assert.deepStrictEqual(outline(detect(noise, 'FortranFreeForm').symbols), {});
    });

    it('Verilog／SystemVerilog：package、class、interface、module、program、function、task、extern 與 DPI-C 無本體（LF 與 CRLF）', () => {
      const want = {
        'block alu_pkg@2-18': {
          'function c_crc32@3-3': {},
          'function c_delay@4-4': {},
          'function mask_byte@6-8': {},
          'class Packet@10-17': {
            'method validate@12-12': {},
            'method transmit@13-13': {},
            'method new@14-16': {},
          },
        },
        'class bus_if@20-27': {
          'method reset_bus@23-26': {},
        },
        'class alu_top@29-38': {
          'method add_one@32-34': {},
          'method pulse@35-37': {},
        },
        'block test_bench@40-44': {},
      };
      for (const lang of ['verilog', 'systemverilog']) {
        checkBoth(VERILOG_SAMPLE, lang, want);
      }
    });

    it('Verilog／SystemVerilog：模組實例化、virtual interface 變數、typedef class、export DPI-C 不誤判', () => {
      const noise = lines(
        'typedef class ForwardPacket;',
        'virtual interface bus_if vif;',
        'export "DPI-C" function sv_callback;',
        'foo u_foo (.clk(clk), .rst(rst));',
        'bar #(.W(8)) u_bar (a, b);',
        'extern module ext_mod(input logic a);',
      );
      assert.deepStrictEqual(outline(detect(noise, 'systemverilog').symbols), {});
    });

    it('F#：namespace、module、type、member／static member／override／abstract、let／let rec／let inline 與區域函式（LF 與 CRLF）', () => {
      checkBoth(FSHARP_SAMPLE, 'fsharp', {
        'block Acme.Analytics@0-0': {},
        'block Metrics@6-44': {
          'class IReporter@11-13': {
            'method Report@12-12': {},
            'method Flush@13-13': {},
          },
          'class Series@15-33': {
            'method Name@23-23': {},
            'method Average@25-27': {
              'function sumList@26-26': {},
            },
            'method Create@29-30': {},
            'method ToString@32-33': {},
          },
          'function factorial@35-36': {},
          'function clamp@38-39': {},
          'function normalize@41-44': {
            'function scaleItem@43-43': {},
          },
        },
      });
    });

    it('F#：頂層無參數 let 值綁定、mutable、解構、let! 不誤判成函式', () => {
      const noise = lines(
        'let x = 1',
        'let count: int = 42',
        'let mutable state = 0',
        'let (a, b) = (1, 2)',
        'let a, b = 1, 2',
        'let h :: t = [1; 2]',
        'let _ = printfn "hi"',
        'let [<Literal>] Max = 10',
        'let! res = asyncOp()',
      );
      assert.deepStrictEqual(outline(detect(noise, 'fsharp').symbols), {});
    });

    it('VB.NET／VB6／VBA：Namespace、Interface（無本體成員）、Enum、Structure、Class、Property、Sub、Function、接續 _、Lambda、Declare（LF 與 CRLF）', () => {
      const want = {
        'block Acme.Payroll@2-60': {
          'class ICalculator@3-7': {
            'method Reset@4-4': {},
            'method Evaluate@5-5': {},
            'method Currency@6-6': {},
          },
          'class TaxBracket@9-12': {},
          'class Money@14-19': {
            'method FormatLabel@16-18': {},
          },
          'class TaxCalculator@21-52': {
            'method Country@25-25': {},
            'method Currency@27-34': {},
            'method Reset@36-41': {},
            'method Evaluate@43-51': {},
          },
          'block Helpers@54-59': {
            'function GetTickCount@55-55': {},
            'function LogLine@56-58': {},
          },
        },
      };
      for (const lang of ['vb', 'vba', 'vb6', 'vbscript', 'vbs']) {
        checkBoth(VB_SAMPLE, lang, want);
      }

      checkBoth(VBA_CLS_SAMPLE, 'vba', {
        'function Total@9-11': {},
        'function Total@13-15': {},
        'function AddAmount@17-20': {},
      });
    });

    it('VB：End Sub、Exit Sub、Delegate Sub、Lambda Function(x) 不誤判', () => {
      const noise = lines(
        'Delegate Sub NotifyHandler(ByVal msg As String)',
        'Delegate Function Predicate(ByVal x As Integer) As Boolean',
        'Dim fn = Function(x As Integer) x + 1',
        'Dim act = Sub(x As Integer) Console.WriteLine(x)',
        'Exit Sub',
        'Exit Function',
        'End Sub',
        'End Function',
        'Rem Function Ignored()',
      );
      assert.deepStrictEqual(outline(detect(noise, 'vb').symbols), {});
    });
  });

  describe('容易抓錯的寫法', () => {
    it('GraphQL：多行 union 的範圍包含所有成員', () => {
      checkBoth(lines('union Result @tag =', '  | User', '  # note', '  | Post', 'scalar Date', 'union One = User'), 'graphql', {
        'class Result@0-3': {},
        'class Date@4-4': {},
        'class One@5-5': {},
      });
    });

    it('Julia：單行函式的括號內有 for／if、do 區塊與跨行運算式', () => {
      checkBoth(
        lines(
          'module M',
          'total(xs) = sum(x for x in xs)',
          'evens(xs) = [x for x in xs if iseven(x)]',
          'doubled(xs) = map(xs) do x',
          '    2x',
          'end',
          'long(a, b) = foo(a,',
          '    b)',
          'short(x) =',
          '    x + 1',
          'function run(x)',
          '    x',
          'end',
          'end',
        ),
        'julia',
        {
          'block M@0-13': {
            'function total@1-1': {},
            'function evens@2-2': {},
            'function doubled@3-5': {},
            'function long@6-7': {},
            'function short@8-9': {},
            'function run@10-12': {},
          },
        },
      );
    });

    it('F#：(*) 是乘法運算子不是註解，雙反引號名稱裡的引號不當字串', () => {
      checkBoth(
        lines(
          'let product xs = List.fold (*) 1 xs',
          '(* note (*) let hidden x = 1 *)',
          'let ``returns "a" // when it\'s b`` () = 1',
          'let after x = x',
        ),
        'fsharp',
        { 'function product@0-0': {}, 'function returns "a" // when it\'s b@2-2': {}, 'function after@3-3': {} },
      );
    });

    it('F#：and 型別與函式、主動模式、fun／function 與跨行參數', () => {
      checkBoth(
        lines(
          'type Tree = Leaf of int',
          'and Forest = Tree list',
          'let rec isEven n = n = 0 || isOdd (n - 1)',
          'and isOdd n = n <> 0 && isEven (n - 1)',
          'let (|Even|Odd|) n = if n % 2 = 0 then Even else Odd',
          'let handler : int -> int = function',
          '    | 0 -> 1',
          '    | _ -> 2',
          'let twice = fun x -> x * 2',
          'let longOne',
          '    (a: int)',
          '    (b: int) =',
          '    a + b',
          'type Box() =',
          '    member this.P with get() = 1',
          '                  and set (v: int) = ()',
          'let pair = (1, 2)',
          'let value = twice 2',
        ),
        'fsharp',
        {
          'class Tree@0-0': {},
          'class Forest@1-1': {},
          'function isEven@2-2': {},
          'function isOdd@3-3': {},
          'function (|Even|Odd|)@4-4': {},
          'function handler@5-7': {},
          'function twice@8-8': {},
          'function longOne@9-12': {},
          'class Box@13-15': { 'method P@14-15': {} },
        },
      );
    });

    it('GraphQL：implements 與 @directive 換行時範圍包含欄位，沒有欄位的宣告只佔一行', () => {
      checkBoth(
        lines('type Post', '  implements Node', '  @key(fields: "id")', '{', '  id: ID!', '}', 'extend type Query @shareable', 'scalar Date', 'type User {', '  id: ID!', '}'),
        'graphql',
        { 'class Post@0-5': {}, 'class Query@6-6': {}, 'class Date@7-7': {}, 'class User@8-10': {} },
      );
    });

    it('Blade：@php、<?php、@verbatim 裡的內容不當指令，不會搶走 @endsection', () => {
      checkBoth(
        lines(
          "@section('content')",
          '  @php',
          "    $s = \"@include('fake.in.php')\";",
          "    // @section('fake_in_php')",
          '  @endphp',
          '  @php($x = 1)',
          '  @verbatim',
          "    @include('fake.in.verbatim')",
          '  @endverbatim',
          "  <?php /* @section('fake_php_tag') */ ?>",
          "  @include('real')",
          '@endsection',
        ),
        'blade',
        { 'block content@0-11': { 'reference real@10-10': {} } },
      );
    });

    it('MATLAB：跨行的 methods 屬性、多輸出換行、function[ 沒空白', () => {
      checkBoth(
        lines(
          'classdef MyClass',
          '  methods (Access = public, ...',
          '           Sealed = false)',
          '    function foo(obj)',
          '      disp(1);',
          '    end',
          '  end',
          '  methods (Static)',
          '    function bar()',
          '    end',
          '  end',
          'end',
          'function [a, ...',
          '          b] = multi(x)',
          '  a = x; b = x;',
          'end',
          'function[p] = noSpace(x)',
          '  p = x;',
          'end',
        ),
        'matlab',
        {
          'class MyClass@0-11': { 'method foo@3-5': {}, 'method bar@8-9': {} },
          'function multi@12-15': {},
          'function noSpace@16-18': {},
        },
      );
    });

    it('MATLAB：不寫 end 的函式範圍不含下一個 %% 區段標題', () => {
      checkBoth(lines('function y = one(x)', '  y = x;', '', '%% Next', 'function z = two(x)', '  z = x;'), 'matlab', {
        'function one@0-1': {},
        'heading Next@3-3': {},
        'function two@4-5': {},
      });
    });

    it('Julia：r"…" 不做插值、if!cond 沒空白、運算子換行', () => {
      checkBoth(
        lines(
          'module M',
          'function a(xs)',
          '    re = r"foo$(bar"',
          '    if!isempty(xs)',
          '        return re',
          '    end',
          'end',
          'sum2(x, y) = x^2 +',
          '    y^2',
          'pick(x) = x > 0 ?',
          '    x :',
          '    -x',
          'end',
        ),
        'julia',
        { 'block M@0-12': { 'function a@1-6': {}, 'function sum2@7-8': {}, 'function pick@9-11': {} } },
      );
    });

    it('Fortran：帶行號標籤的 END 也能結束副程式', () => {
      checkBoth(lines('      SUBROUTINE SOLVE(N)', '      INTEGER N', '  999 END', '      SUBROUTINE NEXT', '      END'), 'FortranFixedForm', {
        'function SOLVE@0-2': {},
        'function NEXT@3-4': {},
      });
    });

    it('SystemVerilog：回傳寬度含函式呼叫、參數化型別與同行屬性', () => {
      checkBoth(
        lines(
          '(* keep = "true" *) module top;',
          '  function logic [$clog2(N)-1:0] first_set(input logic [N-1:0] v);',
          '    return 0;',
          '  endfunction',
          '  function logic [ clog2(N)-1:0 ] second_set(input int x);',
          '  endfunction',
          '  function my_pkg::vec_t#(8) make_vec(int x);',
          '  endfunction',
          'endmodule',
        ),
        'systemverilog',
        { 'class top@0-8': { 'method first_set@1-3': {}, 'method second_set@4-5': {}, 'method make_vec@6-7': {} } },
      );
    });

    it('F#：大寫開頭的 and 函式、解構不誤判、換行的 function、自訂運算子與模組別名', () => {
      checkBoth(
        lines(
          'let rec EvalExpr e = EvalTerm e',
          'and EvalTerm t = t',
          'let Some unwrapped = Some 42',
          'let parse =',
          '    function',
          '    | "a" -> 1',
          '    | _ -> 0',
          'let compute',
          '    x',
          '    y = x + y',
          'let (>>=) m f = Option.bind f m',
          'module Alias = System.Collections.Generic',
          'type A = B of int',
          'and private Repo(x: int) =',
          '    member _.X = x',
          'and [<CLIMutable>] Row =',
          '    { Id: int }',
        ),
        'fsharp',
        {
          'function EvalExpr@0-0': {},
          'function EvalTerm@1-1': {},
          'function parse@3-6': {},
          'function compute@7-9': {},
          'function (>>=)@10-10': {},
          'class A@12-12': {},
          'class Repo@13-14': { 'method X@14-14': {} },
          'class Row@15-16': {},
        },
      );
    });

    it('VB：多行 Lambda 的陣列參數不會提前結束外層方法', () => {
      checkBoth(
        lines(
          'Public Class C',
          '    Public Sub Work()',
          '        Dim s = Sub(arr() As Integer)',
          '                    Console.WriteLine(arr.Length)',
          '                End Sub',
          '        s({1})',
          '    End Sub',
          'End Class',
        ),
        'vb',
        { 'class C@0-7': { 'method Work@1-6': {} } },
      );
    });

    it('VBA：Type … End Type 列為型別，VB.NET 不套用', () => {
      const src = lines('Public Type Point', '    X As Long', 'End Type', 'Private Type Size', '    W As Long', 'End Type');
      checkBoth(src, 'vba', { 'class Point@0-2': {}, 'class Size@3-5': {} });
      checkBoth(src, 'vb', {});
    });
  });

  describe('路徑副檔名與看內容分辨', () => {
    it('languageForPath 辨識所有新增語言副檔名（含大小寫與複合副檔名 .blade.php 不影響 .php）', () => {
      const cases: [string, string][] = [
        ['schema.graphql', 'graphql'],
        ['queries/user.gql', 'graphql'],
        ['types.graphqls', 'graphql'],
        ['prisma/schema.prisma', 'prisma'],
        ['resources/views/home.blade.php', 'blade'],
        ['app/views/nested.admin.blade.php', 'blade'],
        ['HOME.BLADE.PHP', 'blade'],
        ['app/Http/Controller.php', 'php'],
        ['src/model.jl', 'julia'],
        ['src/MODEL.JL', 'julia'],
        ['src/math.f90', 'FortranFreeForm'],
        ['src/math.F90', 'FortranFreeForm'],
        ['src/math.f95', 'FortranFreeForm'],
        ['src/math.F95', 'FortranFreeForm'],
        ['src/math.f03', 'FortranFreeForm'],
        ['src/math.F03', 'FortranFreeForm'],
        ['src/math.f08', 'FortranFreeForm'],
        ['src/math.F08', 'FortranFreeForm'],
        ['src/legacy.f', 'FortranFixedForm'],
        ['src/legacy.F', 'FortranFixedForm'],
        ['src/legacy.for', 'FortranFixedForm'],
        ['src/legacy.FOR', 'FortranFixedForm'],
        ['src/legacy.f77', 'FortranFixedForm'],
        ['src/legacy.F77', 'FortranFixedForm'],
        ['rtl/alu.v', 'verilog'],
        ['rtl/defs.vh', 'verilog'],
        ['rtl/alu.sv', 'systemverilog'],
        ['rtl/defs.svh', 'systemverilog'],
        ['src/Program.fs', 'fsharp'],
        ['src/Types.fsi', 'fsharp'],
        ['scripts/build.fsx', 'fsharp'],
        ['src/Service.vb', 'vb'],
        ['macro/Utils.bas', 'vba'],
        ['scripts/deploy.vbs', 'vbscript'],
      ];
      for (const [p, expected] of cases) {
        assert.strictEqual(languageForPath(p), expected, p);
      }
      assert.strictEqual(languageForPath('foo.m'), 'objective-c');
      assert.strictEqual(languageForPath('foo.cls'), undefined);
      assert.strictEqual(languageForPath('foo.frm'), undefined);
    });

    it('.m 看內容分辨 MATLAB 與 Objective-C，不確定時維持 objective-c', () => {
      const matlabCases = [
        '% Script header\nx = 1;\n',
        '%% Section Title\nx = linspace(0, 1, 10);\n',
        'function y = foo(x)\n  y = x + 1;\nend\n',
        'classdef Point < handle\nend\n',
        '\n\n%{ block comment %}\nfunction bar()\nend\n',
        'x = 1;\n%% Later Section\nplot(x);\n',
      ];
      for (const text of matlabCases) {
        assert.strictEqual(languageForPath('calc.m', text), 'matlab', text);
        assert.strictEqual(languageFromContent('.m', text), 'matlab', text);
      }

      const objcCases = [
        '#import <Foundation/Foundation.h>\n@implementation Foo\n@end\n',
        '// Objective-C file\n@interface Bar : NSObject\n@end\n',
        '/* license */\n@implementation Baz\n- (void)run {}\n@end\n',
        '- (NSInteger)count { return 1; }\n',
        'int add(int a, int b) { return a + b; }\n',
        '',
        'x = 1;\ny = 2;\n',
      ];
      for (const text of objcCases) {
        assert.strictEqual(languageForPath('view.m', text), 'objective-c', text);
      }
    });

    it('.cls 與 .frm 僅在內容能確定是 VB 時回傳 vba，其他格式回傳 undefined', () => {
      assert.strictEqual(languageForPath('Invoice.cls', VBA_CLS_SAMPLE), 'vba');
      assert.strictEqual(languageForPath('Main.frm', 'VERSION 5.00\nBegin VB.Form Form1\nEnd\nAttribute VB_Name = "Form1"\n'), 'vba');
      assert.strictEqual(languageForPath('Helper.cls', 'Option Explicit\nPublic Sub Run()\nEnd Sub\n'), 'vba');
      assert.strictEqual(languageForPath('thesis.cls', '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesClass{thesis}\n'), undefined);
      assert.strictEqual(languageForPath('AccountTrigger.cls', 'public with sharing class AccountService {\n  public void run() {}\n}\n'), undefined);
      assert.strictEqual(languageForPath('table.frm', 'binary table metadata'), undefined);
    });

    it('resolveDocumentLanguage：編輯器明確給 matlab 時保留；plaintext／objective-c／php 開 .blade.php 正確分辨', () => {
      assert.strictEqual(resolveDocumentLanguage('matlab', 'a.m', 'x = 1;'), 'matlab');
      assert.strictEqual(resolveDocumentLanguage('objective-c', 'a.m', 'function y = f(x)\nend'), 'matlab');
      assert.strictEqual(resolveDocumentLanguage('objective-c', 'a.m', '#import <UIKit/UIKit.h>\n'), 'objective-c');
      assert.strictEqual(resolveDocumentLanguage('plaintext', 'a.m', '% MATLAB\nfunction f()\nend'), 'matlab');
      assert.strictEqual(resolveDocumentLanguage('plaintext', 'a.m', 'x = 1;'), 'objective-c');
      assert.strictEqual(resolveDocumentLanguage('php', 'views/home.blade.php', BLADE_SAMPLE), 'blade');
      assert.strictEqual(resolveDocumentLanguage('php', 'app/Controller.php', '<?php class A {}'), 'php');
      assert.strictEqual(resolveDocumentLanguage('plaintext', 'Invoice.cls', VBA_CLS_SAMPLE), 'vba');
      assert.strictEqual(resolveDocumentLanguage('plaintext', 'thesis.cls', '\\documentclass{article}'), 'plaintext');
    });

    it('DEFAULT_PROJECT_INCLUDE 涵蓋新增副檔名（含 Fortran 大小寫），不包含 .frm 與 .cls', () => {
      for (const rel of [
        'api/schema.graphql',
        'api/query.gql',
        'api/types.graphqls',
        'prisma/schema.prisma',
        'resources/views/home.blade.php',
        'src/signal.m',
        'src/sim.jl',
        'src/a.f90',
        'src/a.F90',
        'src/a.f',
        'src/a.F',
        'src/a.FOR',
        'src/a.F77',
        'rtl/alu.v',
        'rtl/alu.sv',
        'src/App.fs',
        'src/App.fsx',
        'src/Main.vb',
        'macro/Util.bas',
        'scripts/run.vbs',
      ]) {
        assert.ok(matchesAny([DEFAULT_PROJECT_INCLUDE], rel), rel);
      }
      assert.ok(!matchesAny([DEFAULT_PROJECT_INCLUDE], 'forms/Main.frm'), '.frm 不應加入整個專案清單');
      assert.ok(!matchesAny([DEFAULT_PROJECT_INCLUDE], 'docs/thesis.cls'), '.cls 不應加入整個專案清單');
    });
  });

  describe('CLI 支援所有新增語言', () => {
    let root: string;

    const write = (rel: string, text: string) => {
      const p = path.join(root, ...rel.split('/'));
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, text);
    };
    const read = (rel: string) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
    const store = (): StoreData => parseStore(read('.vscode/function-bookmarks.json'))!;

    async function fb(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
      let out = '';
      let err = '';
      const code = await run(argv, { cwd: root, out: (t) => (out += `${t}\n`), err: (t) => (err += `${t}\n`) });
      return { code, out, err };
    }

    async function ok(...argv: string[]): Promise<string> {
      const r = await fb(...argv);
      assert.strictEqual(r.code, 0, `${argv.join(' ')}\n${r.err}`);
      return r.out;
    }

    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-batch-cli-'));
      write('.git/HEAD', 'ref: refs/heads/main\n');
      write('api/schema.graphql', `${GRAPHQL_SAMPLE}\n`);
      write('prisma/schema.prisma', `${PRISMA_SAMPLE}\n`);
      write('views/order.blade.php', `${BLADE_SAMPLE}\n`);
      write('dsp/filter.m', `${MATLAB_SAMPLE}\n`);
      write('ios/Helper.m', '#import <Foundation/Foundation.h>\nint add(int a, int b) {\n  return a + b;\n}\n');
      write('sim/signal.jl', `${JULIA_SAMPLE}\n`);
      write('num/Geometry.F90', `${FORTRAN_FREE_SAMPLE}\n`);
      write('rtl/alu.sv', `${VERILOG_SAMPLE}\n`);
      write('src/Metrics.fs', `${FSHARP_SAMPLE}\n`);
      write('src/Payroll.vb', `${VB_SAMPLE}\n`);
      write('vba/InvoiceItem.cls', `${VBA_CLS_SAMPLE}\n`);
    });

    afterEach(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    it('每種語言皆能用 CLI functions 列出並用 add 檔案#名稱 加入函式書籤', async () => {
      const targets: [string, string, string][] = [
        ['api/schema.graphql', 'GetProduct', 'function'],
        ['prisma/schema.prisma', 'Order', 'class'],
        ['views/order.blade.php', 'content.summary', 'block'],
        ['dsp/filter.m', 'SignalFilter.apply', 'method'],
        ['ios/Helper.m', 'add', 'function'],
        ['sim/signal.jl', 'SignalLab.apply!', 'function'],
        ['num/Geometry.F90', 'GeometryMod.scale_all', 'function'],
        ['rtl/alu.sv', 'alu_top.add_one', 'method'],
        ['src/Metrics.fs', 'Metrics.Series.Average', 'method'],
        ['src/Payroll.vb', 'Acme.Payroll.TaxCalculator.Evaluate', 'method'],
        ['vba/InvoiceItem.cls', 'AddAmount', 'function'],
      ];

      for (const [file, symPath, kind] of targets) {
        const out = await ok('functions', file);
        assert.ok(out.includes(`${kind} ${symPath}`), `${file} 應列出 ${kind} ${symPath}\n${out}`);
        await ok('add', `${file}#${symPath}`);
      }

      const saved = store().symbols.map((s) => `${s.file}#${s.path}:${s.kind}`).sort();
      const want = targets.map(([file, symPath, kind]) => `${file}#${symPath}:${kind}`).sort();
      assert.deepStrictEqual(saved, want);
    });
  });

  describe('效能與防範正規表示式災難性回溯', () => {
    it('每種語言約 5,000 行檔案皆在 2 秒內完成偵測', () => {
      const cases: [string, string][] = [
        [GRAPHQL_SAMPLE, 'graphql'],
        [PRISMA_SAMPLE, 'prisma'],
        [BLADE_SAMPLE, 'blade'],
        [MATLAB_SAMPLE, 'matlab'],
        [JULIA_SAMPLE, 'julia'],
        [FORTRAN_FREE_SAMPLE, 'FortranFreeForm'],
        [FORTRAN_FIXED_SAMPLE, 'FortranFixedForm'],
        [VERILOG_SAMPLE, 'systemverilog'],
        [FSHARP_SAMPLE, 'fsharp'],
        [VB_SAMPLE, 'vb'],
      ];
      for (const [sample, lang] of cases) {
        const lineCount = sample.split('\n').length;
        const repeats = Math.ceil(5000 / lineCount);
        const big = Array(repeats).fill(sample).join('\n');
        assert.ok(big.split('\n').length >= 5000, `${lang} 應達 5000 行`);
        const t0 = Date.now();
        const r = detect(big, lang);
        const elapsed = Date.now() - t0;
        assert.deepStrictEqual(r.errors, [], lang);
        assert.ok(r.symbols.length > 0, `${lang} 應偵測到符號`);
        assert.ok(elapsed < 2000, `${lang} 耗時過久：${elapsed}ms`);
      }
    });

    it('MATLAB 舊式不寫 end 的長檔也能很快完成', () => {
      const big = Array.from({ length: 1500 }, (_, i) => lines(`function y = f${i}(x)`, 'if x > 1', '  y = x;', 'end', '')).join('\n');
      const started = Date.now();
      const r = detect(big, 'matlab');
      assert.strictEqual(r.symbols.length, 1500);
      assert.strictEqual(r.symbols[1].endLine, 8);
      assert.ok(Date.now() - started < 800, `花了 ${Date.now() - started} 毫秒`);
    });

    it('未閉合字串與大量未閉合括號的長檔不會變慢或卡死', () => {
      const unclosedCases: [string, string][] = [
        ['graphql', 'type Foo {\n' + '"""unclosed ' + 'a '.repeat(2000) + '\n' + 'query q(' + '('.repeat(3000)],
        ['prisma', 'model A {\n  x String @default("' + 'a'.repeat(4000) + '\n  ' + '('.repeat(3000)],
        ['blade', "{{-- unclosed " + "@section('a') ".repeat(500) + '\n' + '@section(' + '('.repeat(3000)],
        ['matlab', 'function y = f(' + '('.repeat(3000) + '\n' + "s = '" + 'a'.repeat(4000) + '\n%{\n' + 'x = 1;\n'.repeat(1000)],
        ['julia', 'foo' + '('.repeat(3000) + '\n' + 's = """' + 'a'.repeat(4000) + '\n' + 'bar(' + '()'.repeat(1000)],
        ['FortranFreeForm', 'real real '.repeat(500) + 'foo\n' + 'subroutine s(' + '('.repeat(3000) + '\n' + 'x = "' + 'a'.repeat(3000)],
        ['systemverilog', 'function ' + 'logic '.repeat(500) + 'no_paren\n' + 'module m(' + '('.repeat(3000) + '\n' + 's = "' + 'a'.repeat(3000)],
        ['fsharp', 'let ' + 'inline '.repeat(500) + 'x\n' + 'let s = """' + 'a'.repeat(4000) + '\n(* ' + '(* '.repeat(1000)],
        ['vb', 'Public '.repeat(500) + 'Sub NoEnd\n' + 'Dim s = "' + 'a'.repeat(4000) + '\nDim f = Function(' + '('.repeat(3000)],
      ];
      for (const [lang, text] of unclosedCases) {
        const t0 = Date.now();
        assert.doesNotThrow(() => detect(text, lang), lang);
        const elapsed = Date.now() - t0;
        assert.ok(elapsed < 1000, `${lang} 惡意長檔耗時過久：${elapsed}ms`);
      }
    });
  });
});
