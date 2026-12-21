% MATLAB sample
classdef Filter < handle
    methods
        function y = apply(obj, x)
            y = x(1:end);
        end
    end
end

function z = scale(x)
    z = x * 2;
end
