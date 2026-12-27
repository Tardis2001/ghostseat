// SPDX-License-Identifier: AGPL-3.0-only

package nat

import (
	"net/netip"
	"testing"
)

func TestClassify(t *testing.T) {
	ap := netip.MustParseAddrPort
	local := ap("192.0.2.10:5000")
	for _, c := range []struct {
		want Kind
		seen []netip.AddrPort
	}{
		{Blocked, nil},
		{Open, []netip.AddrPort{local, local}},
		{Unknown, []netip.AddrPort{ap("203.0.113.5:5000")}},
		{Fixed, []netip.AddrPort{ap("203.0.113.5:7000"), ap("203.0.113.5:7000")}},
		{Varying, []netip.AddrPort{ap("203.0.113.5:7000"), ap("203.0.113.5:7001")}},
		{Varying, []netip.AddrPort{ap("203.0.113.5:7000"), ap("203.0.113.6:7000")}},
	} {
		if got := Classify(local, c.seen); got != c.want {
			t.Errorf("%v: %s, esperava %s", c.seen, got, c.want)
		}
	}
}
