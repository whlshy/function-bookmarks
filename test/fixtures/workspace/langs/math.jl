# Julia sample
module Calc

struct Vec
    x::Float64
end

function norm(v::Vec)
    return abs(v.x)
end

double(x) = x * 2

end
