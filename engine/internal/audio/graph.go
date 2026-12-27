// SPDX-License-Identifier: AGPL-3.0-only
// The graph model comes from Openlive, helper/internal/audio/graph.go
// (https://github.com/henriquefps/openlive). The continuous reading and the rules are ours.

// Package audio captures the sound of programs on Linux. The system never links the capture node by itself:
// only the sounds approved by the rules (rules.go) go in, one by one. The general output of the system is never
// used, because it carries the Discord call.
package audio

import (
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"sync"
)

// Node is a PipeWire node: a sound playing, a microphone in use, a sound card.
type Node struct {
	ID         uint32
	Serial     uint64
	Name       string
	AppName    string
	Binary     string
	MediaClass string
	Running    bool
	// PID is what the program reported. Inside a Flatpak it means nothing to the rest of the system.
	PID int
	// SandboxID is the name of the Flatpak, when PipeWire reports it.
	SandboxID string
	// Group marks the two sides of a filter or loopback.
	Group    string
	ClientID uint32
}

// Port is an input or output of a node.
type Port struct {
	ID      uint32
	NodeID  uint32
	Name    string
	Channel string
	Output  bool
	Monitor bool
}

// Link joins an output to an input.
type Link struct {
	ID  uint32
	Out uint32
	In  uint32
}

const (
	classPlayback = "Stream/Output/Audio"
	classRecord   = "Stream/Input/Audio"
)

// Graph is the current state of the system's sound, kept by Apply.
type Graph struct {
	nodes   map[uint32]Node
	ports   map[uint32]Port
	links   map[uint32]Link
	clients map[uint32]client
}

type client struct {
	pid     int
	sandbox string
}

// NewGraph returns an empty graph.
func NewGraph() *Graph {
	return &Graph{nodes: map[uint32]Node{}, ports: map[uint32]Port{}, links: map[uint32]Link{}, clients: map[uint32]client{}}
}

type object struct {
	ID   uint32 `json:"id"`
	Type string `json:"type"`
	Info *struct {
		Direction    string         `json:"direction"`
		State        string         `json:"state"`
		OutputPortID uint32         `json:"output-port-id"`
		InputPortID  uint32         `json:"input-port-id"`
		Props        map[string]any `json:"props"`
	} `json:"info"`
}

// Read applies every list that `pw-dump --monitor` writes, holding mu, and calls changed after each one. It
// returns when the output ends.
func (g *Graph) Read(r io.Reader, mu *sync.Mutex, changed func()) error {
	d := json.NewDecoder(r)
	for {
		var objs []object
		if err := d.Decode(&objs); err != nil {
			return err
		}
		mu.Lock()
		g.apply(objs)
		mu.Unlock()
		changed()
	}
}

func (g *Graph) apply(objs []object) {
	for _, o := range objs {
		if o.Info == nil {
			// Gone. An identifier belongs to only one object at a time.
			delete(g.nodes, o.ID)
			delete(g.ports, o.ID)
			delete(g.links, o.ID)
			delete(g.clients, o.ID)
			continue
		}
		p := o.Info.Props
		switch o.Type[strings.LastIndex(o.Type, ":")+1:] {
		case "Node":
			g.nodes[o.ID] = Node{
				ID:         o.ID,
				Serial:     uint64(num(p["object.serial"])),
				Name:       str(p["node.name"]),
				AppName:    str(p["application.name"]),
				Binary:     str(p["application.process.binary"]),
				MediaClass: str(p["media.class"]),
				Running:    o.Info.State == "running",
				PID:        int(num(p["application.process.id"])),
				SandboxID:  str(p["pipewire.access.portal.app_id"]),
				Group:      str(p["node.link-group"]),
				ClientID:   uint32(num(p["client.id"])),
			}
		case "Port":
			g.ports[o.ID] = Port{
				ID:      o.ID,
				NodeID:  uint32(num(p["node.id"])),
				Name:    str(p["port.name"]),
				Channel: str(p["audio.channel"]),
				Output:  o.Info.Direction == "output",
				Monitor: p["port.monitor"] == true,
			}
		case "Link":
			g.links[o.ID] = Link{ID: o.ID, Out: o.Info.OutputPortID, In: o.Info.InputPortID}
		case "Client":
			c := client{pid: int(num(p["application.process.id"])), sandbox: str(p["pipewire.access.portal.app_id"])}
			if c.pid == 0 {
				c.pid = int(num(p["pipewire.sec.pid"]))
			}
			g.clients[o.ID] = c
		}
	}
}

// ofClass lists the nodes of a class, with the process and Flatpak that only the client reports.
func (g *Graph) ofClass(class string) []Node {
	var out []Node
	for _, n := range g.nodes {
		if n.MediaClass != class {
			continue
		}
		c := g.clients[n.ClientID]
		if n.PID == 0 {
			n.PID = c.pid
		}
		if n.SandboxID == "" {
			n.SandboxID = c.sandbox
		}
		out = append(out, n)
	}
	return out
}

func (g *Graph) nodeByName(name string) (Node, bool) {
	for _, n := range g.nodes {
		if n.Name == name {
			return n, true
		}
	}
	return Node{}, false
}

func str(v any) string {
	s, _ := v.(string)
	return s
}

// num reads a number, or a number that pw-dump wrote as text.
func num(v any) float64 {
	switch v := v.(type) {
	case float64:
		return v
	case string:
		var f float64
		_, _ = fmt.Sscan(v, &f)
		return f
	}
	return 0
}

// plan is the change that leaves the capture listening to exactly the approved sounds.
type plan struct {
	create []Link
	// remove are links in the capture that should not exist.
	remove []Link
}

// planCapture compares the graph with what it should be.
func (g *Graph) planCapture(capture uint32, allowed []Node) plan {
	ins := g.PortsOf(capture, false)
	inSet := map[uint32]bool{}
	for _, p := range ins {
		inSet[p.ID] = true
	}
	want := map[[2]uint32]bool{}
	var order []Link
	for _, n := range allowed {
		for _, l := range PlanLinks(g.PortsOf(n.ID, true), ins) {
			if key := [2]uint32{l.Out, l.In}; !want[key] {
				want[key] = true
				order = append(order, l)
			}
		}
	}
	have := map[[2]uint32]bool{}
	var p plan
	for _, l := range g.links {
		if !inSet[l.In] {
			continue
		}
		if key := [2]uint32{l.Out, l.In}; want[key] {
			have[key] = true
		} else {
			p.remove = append(p.remove, l)
		}
	}
	for _, l := range order {
		if !have[[2]uint32{l.Out, l.In}] {
			p.create = append(p.create, l)
		}
	}
	return p
}
