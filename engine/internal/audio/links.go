// SPDX-License-Identifier: AGPL-3.0-only
// PortsOf comes from Openlive, helper/internal/audio/graph.go (https://github.com/henriquefps/openlive).

package audio

import (
	"slices"
	"strings"
)

// channelOrder sorts ports FL, FR, then the rest by name, so index pairing is stable.
var channelOrder = []string{"MONO", "FL", "FR", "FC", "LFE", "RL", "RR", "SL", "SR"}

// PortsOf returns a node's audio ports in one direction, monitors excluded, in channel order.
func (g *Graph) PortsOf(node uint32, output bool) []Port {
	var out []Port
	for _, p := range g.ports {
		if p.NodeID == node && p.Output == output && !p.Monitor {
			out = append(out, p)
		}
	}
	slices.SortFunc(out, func(a, b Port) int {
		ia, ib := slices.Index(channelOrder, a.Channel), slices.Index(channelOrder, b.Channel)
		if ia < 0 {
			ia = len(channelOrder)
		}
		if ib < 0 {
			ib = len(channelOrder)
		}
		if ia != ib {
			return ia - ib
		}
		return strings.Compare(a.Name, b.Name)
	})
	return out
}

// PlanLinks links the outputs of a sound to the two inputs of the capture (left and right). A mono sound goes to
// both. From a game in 5.1 or 7.1, the centre channel goes to both and the rear and side ones to their own side:
// without that, the voices, which sit in the centre, would vanish.
func PlanLinks(outs, ins []Port) []Link {
	if len(outs) == 0 || len(ins) == 0 {
		return nil
	}
	known := func(p Port) bool { return slices.Contains(channelOrder, p.Channel) }
	var links []Link
	if len(outs) == 1 || !slices.ContainsFunc(outs, known) {
		// No channel names: by order, repeating the last output if one is missing.
		for i, in := range ins {
			links = append(links, Link{Out: outs[min(i, len(outs)-1)].ID, In: in.ID})
		}
		return links
	}
	for _, out := range outs {
		for i, in := range ins {
			side := in.Channel
			if side != "FL" && side != "FR" {
				side = []string{"FL", "FR"}[i%2]
			}
			switch {
			case out.Channel == "MONO" || out.Channel == "FC",
				strings.HasSuffix(out.Channel, "L") && side == "FL",
				strings.HasSuffix(out.Channel, "R") && side == "FR":
				links = append(links, Link{Out: out.ID, In: in.ID})
			}
		}
	}
	return links
}
