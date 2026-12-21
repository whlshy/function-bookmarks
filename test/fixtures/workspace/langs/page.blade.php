{{-- Blade template sample --}}
@section('title', 'Home')
@section('content')
  @include('partials.header')
  @yield('body')
@endsection
@push('scripts')
  <script></script>
@endpush
