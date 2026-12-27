// SPDX-License-Identifier: AGPL-3.0-only

// Package nat descobre como a rede deste computador trata conexões diretas. A resposta é só o
// tipo da rede: os endereços não saem daqui.
package nat

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"strings"
	"time"

	"github.com/pion/stun/v4"
)

// Kind é o comportamento da rede.
type Kind string

const (
	// Open: o endereço público é o do próprio computador.
	Open Kind = "aberta"
	// Fixed: a mesma porta pública para todos os destinos. Conecta com quase todo mundo.
	Fixed Kind = "fixa"
	// Varying: uma porta para cada destino (CGNAT, 4G, algumas empresas). Só conecta direto com
	// quem tem uma rede aberta ou fixa.
	Varying Kind = "variavel"
	// Blocked: nenhuma resposta.
	Blocked Kind = "bloqueada"
	// Unknown: só um servidor respondeu, não dá para comparar.
	Unknown Kind = "incerta"
)

// Report é o resultado.
type Report struct {
	IPv4 Kind `json:"ipv4"`
	IPv6 bool `json:"ipv6"`
	// CGNAT: a operadora divide um endereço entre vários clientes (faixa reservada para isso).
	CGNAT bool `json:"cgnat"`
	// Servers é quanto cada servidor levou para responder, em ms (-1: não respondeu).
	Servers map[string]int `json:"servers"`
}

// Classify compara o que dois servidores viram do mesmo soquete.
func Classify(local netip.AddrPort, seen []netip.AddrPort) Kind {
	switch {
	case len(seen) == 0:
		return Blocked
	case seen[0] == local:
		return Open
	case len(seen) == 1:
		return Unknown
	}
	for _, s := range seen[1:] {
		if s != seen[0] {
			return Varying
		}
	}
	return Fixed
}

// Check pergunta a cada servidor STUN ("stun:nome:porta") qual endereço ele vê.
func Check(ctx context.Context, servers []string) Report {
	r := Report{Servers: map[string]int{}}
	var seen []netip.AddrPort
	var local netip.AddrPort
	// O mesmo soquete para todos: é a comparação que revela o tipo da rede.
	if c, err := net.ListenUDP("udp4", nil); err == nil {
		defer func() { _ = c.Close() }()
		local = c.LocalAddr().(*net.UDPAddr).AddrPort()
		if ip := outbound("udp4", "192.0.2.1:9"); ip.IsValid() {
			local = netip.AddrPortFrom(ip, local.Port())
			r.CGNAT = netip.MustParsePrefix("100.64.0.0/10").Contains(ip)
		}
		for _, s := range servers {
			t := time.Now()
			a, err := ask(ctx, c, "udp4", s)
			if err != nil {
				r.Servers[s] = -1
				continue
			}
			r.Servers[s] = int(time.Since(t).Milliseconds())
			seen = append(seen, a)
		}
	}
	r.IPv4 = Classify(local, seen)
	if c, err := net.ListenUDP("udp6", nil); err == nil {
		defer func() { _ = c.Close() }()
		for _, s := range servers {
			if _, err := ask(ctx, c, "udp6", s); err == nil {
				r.IPv6 = true
				break
			}
		}
	}
	return r
}

// outbound é o endereço local que o sistema usaria para sair. Nada é enviado.
func outbound(network, to string) netip.Addr {
	c, err := net.Dial(network, to)
	if err != nil {
		return netip.Addr{}
	}
	defer func() { _ = c.Close() }()
	return c.LocalAddr().(*net.UDPAddr).AddrPort().Addr().Unmap()
}

func ask(ctx context.Context, c *net.UDPConn, network, server string) (netip.AddrPort, error) {
	ctx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	host, port, err := net.SplitHostPort(strings.TrimPrefix(server, "stun:"))
	if err != nil {
		return netip.AddrPort{}, err
	}
	family := map[string]string{"udp4": "ip4", "udp6": "ip6"}[network]
	ips, err := net.DefaultResolver.LookupNetIP(ctx, family, host)
	if err != nil || len(ips) == 0 {
		return netip.AddrPort{}, errors.Join(errors.New("sem endereço"), err)
	}
	p, err := net.DefaultResolver.LookupPort(ctx, "udp", port)
	if err != nil {
		return netip.AddrPort{}, err
	}
	to := net.UDPAddrFromAddrPort(netip.AddrPortFrom(ips[0].Unmap(), uint16(p)))
	req := stun.MustBuild(stun.TransactionID, stun.BindingRequest)
	buf := make([]byte, 1500)
	deadline, _ := ctx.Deadline()
	for time.Now().Before(deadline) {
		if _, err := c.WriteToUDP(req.Raw, to); err != nil {
			return netip.AddrPort{}, err
		}
		_ = c.SetReadDeadline(time.Now().Add(400 * time.Millisecond))
		for {
			n, _, err := c.ReadFromUDP(buf)
			if err != nil {
				break
			}
			m := &stun.Message{Raw: append([]byte(nil), buf[:n]...)}
			if m.Decode() != nil || m.TransactionID != req.TransactionID {
				continue
			}
			var x stun.XORMappedAddress
			if err := x.GetFrom(m); err != nil {
				return netip.AddrPort{}, err
			}
			ip, _ := netip.AddrFromSlice(x.IP)
			return netip.AddrPortFrom(ip.Unmap(), uint16(x.Port)), nil
		}
	}
	return netip.AddrPort{}, errors.New("sem resposta")
}
