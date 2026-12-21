cmake_minimum_required(VERSION 3.20)
project(Sample)

#[[
function(commented_fn)
endfunction()
]]

function(configure_target target_name)
    target_compile_features(${target_name} PRIVATE cxx_std_20)
endfunction()

macro(add_unit_test test_name)
    add_executable(${test_name} ${test_name}.cpp)
endmacro()
