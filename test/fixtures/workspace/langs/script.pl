package App::Worker 1.0;

use strict;
use warnings;

=pod
sub in_pod {
}
=cut

sub run ($self, $job) {
    my $txt = q{ sub fake {} };
    return $job;
}

package App::Helper {
    sub format_item :lvalue {
        return 'ok';
    }
}

__END__
sub after_end {}
