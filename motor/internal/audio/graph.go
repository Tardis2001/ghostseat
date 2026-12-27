// SPDX-License-Identifier: AGPL-3.0-only
// O modelo do grafo vem do Openlive, helper/internal/audio/graph.go
// (https://github.com/henriquefps/openlive). A leitura contínua e as regras são daqui.

// Package audio captura o som dos programas no Linux. O nó de captura nunca é ligado sozinho
// pelo sistema: só entram nele os sons que as regras (rules.go) aprovam, um por um. A saída geral
// do sistema nunca é usada, porque ela traz a chamada do Discord junto.
package audio

import (
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"sync"
)

// Node é um nó do PipeWire: um som tocando, um microfone em uso, uma placa.
type Node struct {
	ID         uint32
	Serial     uint64
	Name       string
	AppName    string
	Binary     string
	MediaClass string
	Running    bool
	// PID é o que o programa informou. Dentro de um Flatpak ele não vale para o resto do sistema.
	PID int
	// SandboxID é o nome do Flatpak, quando o PipeWire informa.
	SandboxID string
	// Group marca os dois lados de um filtro ou de um repasse (loopback).
	Group    string
	ClientID uint32
}

// Port é uma entrada ou saída de um nó.
type Port struct {
	ID      uint32
	NodeID  uint32
	Name    string
	Channel string
	Output  bool
	Monitor bool
}

// Link liga uma saída a uma entrada.
type Link struct {
	ID  uint32
	Out uint32
	In  uint32
}

const (
	classPlayback = "Stream/Output/Audio"
	classRecord   = "Stream/Input/Audio"
)

// Graph é o estado atual do som do sistema, mantido por Apply.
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

// NewGraph devolve um grafo vazio.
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

// Read aplica cada lista que o `pw-dump --monitor` escreve, com mu preso, e chama changed depois de
// cada uma. Volta quando a saída acaba.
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
			// Sumiu. Um identificador só pertence a um objeto por vez.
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

// ofClass lista os nós de uma classe, com o processo e o Flatpak que só o cliente informa.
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

// num lê um número, ou um número que o pw-dump escreveu como texto.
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

// plan é a mudança que deixa a captura ouvindo exatamente os sons aprovados.
type plan struct {
	create []Link
	// remove são ligações na captura que não deveriam existir.
	remove []Link
}

// planCapture compara o grafo com o que ele deveria ser.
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
