// F# sample
module Calc =
    type Counter(init: int) =
        member this.Next() = init + 1

    let add x y = x + y
