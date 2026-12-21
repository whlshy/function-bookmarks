! Fortran sample
module SolverMod
  implicit none
  type :: State
    real :: x
  end type State
contains
  subroutine step(s)
    type(State), intent(inout) :: s
    s%x = s%x + 1.0
  end subroutine step
end module SolverMod
