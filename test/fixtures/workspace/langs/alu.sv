// SystemVerilog sample
module alu (input logic clk);
  function logic [7:0] inc(input logic [7:0] a);
    return a + 8'd1;
  endfunction
endmodule
