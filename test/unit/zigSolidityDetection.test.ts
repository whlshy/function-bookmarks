import * as assert from 'assert';
import { detect, outline, ranges } from './helpers';

const zig = (...lines: string[]) => ranges('zig', ...lines);
const solidity = (...lines: string[]) => ranges('solidity', ...lines);

describe('Zig 的函式與型別寫法', () => {
  it('回傳型別帶有大括號時，結尾在函式本體', () => {
    assert.deepStrictEqual(
      zig('fn a(self: anytype) switch (@TypeOf(&self.b)) {', '    *u8 => []u8,', '    else => unreachable,', '} {', '    return 1;', '}', 'fn c(d: anytype) blk: {', '    const E = @TypeOf(d);', '    break :blk E;', '} {', '    return d;', '}', 'fn f() union(enum) {', '    g: struct {', '        h: u8,', '    },', '} {', '    return 1;', '}', 'fn i(comptime j: bool) if (j) struct { k: u8 } else error{L}!void {', '    return;', '}', 'fn m() callconv(blk: {', '    break :blk .C;', '}) struct { n: u8 } {', '    return 1;', '}'),
      ['a 1-6', 'c 7-12', 'f 13-19', 'i 20-22', 'm 23-27'],
    );
  });

  it('回傳型別的括號裡有大括號，或分支裡有巢狀大括號', () => {
    assert.deepStrictEqual(
      zig('fn a() Tuple(&.{ f32, f32 }) {', '    return 1;', '}', 'fn b(', '    c: anytype,', ') Stream(@TypeOf(c), .{ .d = 1 }) {', '    return 1;', '}', 'fn e() switch (@as(u8, blk: { break :blk (1); })) { 1 => struct { f: u8 }, else => u16 } {', '    return 1;', '}'),
      ['a 1-3', 'b 4-8', 'e 9-11'],
    );
  });

  it('anyopaque、anyerror 與 error.Name 不是型別的開頭', () => {
    assert.deepStrictEqual(
      zig('fn a() callconv(.C) *anyopaque {', '    return 1;', '}', 'const b = struct {', '    fn c() anyerror {', '        return 1;', '    }', '    fn d() ?*anyopaque {', '    }', '    fn e() error.F!void {', '    }', '};'),
      ['a 1-3', 'b 4-12', 'b.c 5-7', 'b.d 8-9', 'b.e 10-11'],
    );
  });

  it('參數有很多層括號，或宣告拆成很多行', () => {
    assert.deepStrictEqual(
      zig('fn a(b: fn (c: fn (d: fn (e: fn () void) void) void) void) void {', '}', 'pub', 'fn f', '(g: u8)', 'void', '{', '}'),
      ['a 1-2', 'f 3-8'],
    );
  });

  it('沒有內容的函式只到分號', () => {
    assert.deepStrictEqual(
      zig('extern "c" fn a(b: [*:0]const u8) c_int;', 'pub extern "kernel32" fn @"c d"(', '    e: u8,', ') callconv(.{ .f = 1 }) void;', 'extern fn g() extern struct { h: u8 };', 'fn i() void {', '}'),
      ['a 1-1', '@"c d" 2-4', 'g 5-5', 'i 6-7'],
    );
  });

  it('union(enum(u8)) 與寫在下一行的 struct 是型別', () => {
    assert.deepStrictEqual(
      zig('const A = union(enum(u8)) {', '    b,', '};', 'pub const C =', '    packed struct(@Type(.{ .D = .{ .e = f(1) } })) {', '        fn g() void {}', '    };', 'const H: type = // i', '    enum { j };', 'fn k() void {', '    comptime var L = opaque {', '        fn m() void {}', '    };', '}'),
      ['A 1-3', 'C 4-7', 'C.g 6-6', 'H 8-9', 'k 10-14', 'k.L 11-13', 'k.L.m 12-12'],
    );
  });

  it('從 struct 取出的函式與 struct 的值不是型別', () => {
    assert.deepStrictEqual(
      zig('const a = struct {', '    fn a() void {', '    }', '}.a;', 'pub const b = struct {', '    extern "c" fn c() *c_int;', '}', '    .c;', 'const d = struct { e: u8 }', '{', '    .e = 1 };', 'const f = packed struct(u8) { g: u8 } {', '    .g = 1,', '};', 'var h: struct { i: u8 } = undefined;', 'const J = struct {', '    fn k() void {', '        const l = struct {', '            fn l() void {}', '        }.l;', '    }', '};'),
      ['a 2-3', 'c 6-6', 'J 16-22', 'J.k 17-21', 'J.k.l 19-19'],
    );
  });

  it('test 的名稱有跳脫字元，或大括號在下一行', () => {
    assert.deepStrictEqual(
      zig('test "a \\"b\\" \\\\" {', '}', 'test "c"', '{', '}', 'test "d" // {', '{', '}', 'const e = "', 'test "f" ++ {', '}'),
      ['a \\"b\\" \\\\ 1-2', 'c 3-5', 'd 6-8'],
    );
  });

  it('字串、註解與字元裡的大括號不影響範圍', () => {
    assert.deepStrictEqual(
      zig('fn a() void {', '    const b = "}\\"}";', "    const c = '}';", "    const d = '\\'';", "    const e = '\\u{7d}';", '    const f =', '        \\\\fn g() void {', '        \\\\ } "', '    ;', '    // fn h() void {', '    const @"i } j" = 1;', '}', 'fn k() void {', '    const l = "沒有結尾 }', '}', 'fn m() void {', '}'),
      ['a 1-12', 'k 13-15', 'm 16-17'],
    );
  });

  it('CRLF 與 BOM 的檔案', () => {
    const text = '\uFEFFconst A = struct {\r\n    fn b() switch (1) {\r\n        else => u8,\r\n    }\r\n    {\r\n    }\r\n};\r\ntest "c"\r\n{\r\n}\r\n';
    assert.deepStrictEqual(ranges('zig', text), ['A 1-7', 'A.b 2-6', 'c 8-10']);
  });

  it('還沒寫完的函式不會讓後面的宣告消失', () => {
    assert.deepStrictEqual(zig('fn a(', 'fn b() void {', '}'), ['b 2-3']);
    assert.deepStrictEqual(zig('const A = struct {', '    fn b() u8', '};', 'fn c() void {', '}'), ['A 1-3', 'A.b 2-2', 'c 4-5']);
    assert.deepStrictEqual(zig('fn a() u8', '', 'pub fn b() struct {', '    c: u8,', '}', 'fn d() e', 'test "f" {', '}', 'fn g() *const h', 'const I = struct {', '};', 'fn j() void', 'fn k() void {', '}'), ['a 1-1', 'b 3-5', 'd 6-6', 'f 7-8', 'g 9-9', 'I 10-11', 'j 12-12', 'k 13-14']);
    assert.deepStrictEqual(zig('const A = struct {', '    fn b() void {', '        }', '    }', '    {', '        c();', '    }', '};'), ['A 1-4', 'A.b 2-3']);
    assert.deepStrictEqual(zig('const a: u8', 'const B = struct {', '};'), ['B 2-3']);
  });
});

describe('Solidity 的合約與函式寫法', () => {
  it('contract 的 is 寫在下一行、帶有參數，或指定儲存位置', () => {
    assert.deepStrictEqual(
      solidity('contract A', '    is', '    B,', '    C', '{', '    function d() external {', '    }', '}', 'contract E is F(G.h = 2), I(J({k: 1})) {', '    constructor() {', '    }', '}', 'contract L layout at 0xAAAA + 0x11 {', '}', 'abstract', 'contract M is N layout at 2 ** 8', '{', '}', 'library O', '{', '}'),
      ['A 1-8', 'A.d 6-7', 'E 9-12', 'E.constructor 10-11', 'L 13-14', 'M 15-18', 'O 19-21'],
    );
  });

  it('大括號或小括號寫在下一行', () => {
    assert.deepStrictEqual(
      solidity('contract A {', '    modifier b', '    {', '        _;', '    }', '    modifier c', '        (uint d)', '        virtual;', '    constructor', '    (uint e)', '    {', '    }', '    function f', '    (', '        uint g', '    )', '        public', '    {', '    }', '    function', '    h() external;', '    event I', '    (', '        uint j', '    );', '    error K', '        (uint l);', '    struct M', '    {', '        uint n;', '    }', '}'),
      ['A 1-32', 'A.b 2-5', 'A.c 6-8', 'A.constructor 9-12', 'A.f 13-19', 'A.h 20-21', 'A.I 22-25', 'A.K 26-27', 'A.M 28-31'],
    );
  });

  it('receive 與 fallback 的修飾詞順序不固定', () => {
    assert.deepStrictEqual(
      solidity('contract A {', '    receive() b external payable {', '    }', '    fallback(bytes calldata c) d(1) external returns (bytes memory) {', '    }', '}', 'abstract contract E {', '    receive() external payable virtual;', '    fallback()', '        external', '    {', '    }', '}'),
      ['A 1-6', 'A.receive 2-3', 'A.fallback 4-5', 'E 7-13', 'E.receive 8-8', 'E.fallback 9-12'],
    );
  });

  it('呼叫 receive 與 fallback 不是宣告', () => {
    assert.deepStrictEqual(solidity('contract A {', '    function() payable {', '        receive();', '        fallback();', '    }', '    function b() public {', '        receive();', '    }', '}'), ['A 1-9', 'A.b 6-8']);
  });

  it('沒有名稱的函式型別不是函式', () => {
    assert.deepStrictEqual(
      solidity('contract A {', '    function (uint) external returns (uint) b;', '    function (uint)', '        external c;', '    function d(', '        function (uint) external e', '    ) external returns (function () external) {', '    }', '}'),
      ['A 1-9', 'A.d 5-8'],
    );
  });

  it('assembly 裡的函式', () => {
    assert.deepStrictEqual(
      solidity('library A {', '    function b() internal {', '        assembly ("memory-safe") {', '            function c(d, e) -> f, g {', '                f := d', '            }', '            function h() { leave }', '            c(1, 2)', '        }', '    }', '}'),
      ['A 1-11', 'A.b 2-10', 'A.b.c 4-6', 'A.b.h 7-7'],
    );
  });

  it('字串與註解裡的內容不影響範圍', () => {
    assert.deepStrictEqual(
      solidity('contract A {', '    /* contract B {', '    function c() {', '    */', '    string d = "}\\"}";', "    string e = '}\\'}';", '    string f = unicode"😀 }";', '    bytes g = hex"7d";', '    /// }', '    function h(uint i /* { */) public // {', '    {', '        revert("沒有結尾 }', '    }', '    function j() public {', '    }', '}', '/* function k() {'),
      ['A 1-16', 'A.h 10-13', 'A.j 14-15'],
    );
  });

  it('CRLF 與 BOM 的檔案', () => {
    const text = '\uFEFFcontract A\r\n    is B\r\n{\r\n    modifier c\r\n    {\r\n        _;\r\n    }\r\n}\r\n';
    assert.deepStrictEqual(ranges('solidity', text), ['A 1-8', 'A.c 4-7']);
  });

  it('還沒寫完的合約不會占用下一個合約', () => {
    assert.deepStrictEqual(solidity('contract A', 'contract B {', '}', 'struct C', 'enum D { E }'), ['B 2-3', 'D 5-5']);
  });
});

describe('跨行的修飾詞重複很多次', function () {
  this.timeout(120_000);

  it('Zig、Solidity 與 VB 都不會卡住', () => {
    for (const [languageId, part, count] of [
      ['zig', 'pub\n', 60_000],
      ['zig', 'extern\n', 60_000],
      ['zig', 'const A = union(enum(\n', 20_000],
      ['solidity', 'contract A is B\n', 20_000],
      ['solidity', 'contract A is B(\n', 20_000],
      ['vb', '<A> _\n', 20_000],
    ] as const) {
      const start = performance.now();
      detect(part.repeat(count), languageId);
      assert.ok(performance.now() - start < 5000, `${languageId} ${part.trim()}：${Math.round(performance.now() - start)} 毫秒`);
    }
  });
});

describe('Zig、Solidity 還沒寫完的宣告', () => {
  it('Zig：後面是 extern fn、有引號的名稱或 comptime', () => {
    assert.deepStrictEqual(ranges('zig', 'fn a() u8', '', 'extern "c" fn b() void {', '}', 'fn c() u8', '', 'const @"D" = struct {', '};', 'fn e() u8', '', 'comptime {', '}', 'fn f() u8', '', 'comptime var g: u8 = 1;'), ['a 1-1', 'b 3-4', 'c 5-5', '@"D" 7-8', 'e 9-9', 'f 13-13']);
  });

  it('Solidity：合約與函式都停在自己的標頭', () => {
    assert.deepStrictEqual(
      outline(detect(['contract A is Base', 'abstract contract B {', '  function a() public', '', '  function b() public {', '    return;', '  }', '  modifier c()', '  constructor()', '  function d(function (uint) external e)', '    external', '    returns (uint)', '  {', '  }', '  function f() public;', '}'].join('\n'), 'solidity').symbols),
      { 'class A@0-0': {}, 'class B@1-15': { 'method a@2-2': {}, 'method b@4-6': {}, 'method c@7-7': {}, 'method constructor@8-8': {}, 'method d@9-13': {}, 'method f@14-14': {} } },
    );
  });
});
