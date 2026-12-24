use strict;
use warnings;

my ($file) = @ARGV;
BEGIN { $^P |= 0x10 | 0x100 | 0x200; }
use B ();
use File::Spec;
local $SIG{__WARN__} = sub { };
local $SIG{ALRM}     = sub { die "timeout\n" };
open(my $answers, '>&', \*STDOUT) or die;
open(STDOUT, '>', File::Spec->devnull) or die;
open(STDERR, '>', File::Spec->devnull) or die;
my $loaded = eval { alarm 10; require $file; alarm 0; 1 };
for my $name (sort keys %DB::sub) {
    print $answers "sub\t$name\t$1\t$2\n" if $DB::sub{$name} =~ /^\Q$file\E:(\d+)-(\d+)$/;
}

sub defined_names {
    my ($package, $seen) = @_;
    return if $seen->{$package}++;
    no strict 'refs';
    for my $entry (keys %$package) {
        if ($entry =~ /^(\w+)::$/) {
            defined_names("$package$entry", $seen) unless $entry eq 'main::';
        }
        elsif (exists &{"$package$entry"}) {
            my $code = \&{"$package$entry"};
            print $answers "defined\t$entry\n" if !defined &$code || B::svref_2object($code)->FILE eq $file;
        }
    }
}
eval { defined_names('main::', {}) };
print $answers "loaded\n" if $loaded;
close $answers;
require POSIX;
POSIX::_exit(0);
