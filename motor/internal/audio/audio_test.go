// SPDX-License-Identifier: AGPL-3.0-only

package audio

import (
	"slices"
	"strings"
	"sync"
	"testing"
)

type fakeProcs map[int]Proc

func (f fakeProcs) Get(pid int) (Proc, bool) { p, ok := f[pid]; return p, ok }
func (f fakeProcs) All() []Proc {
	var out []Proc
	for _, p := range f {
		out = append(out, p)
	}
	return out
}

func procs(list ...Proc) fakeProcs {
	f := fakeProcs{}
	for _, p := range list {
		if p.Comm == "" {
			p.Comm = p.Exe
		}
		f[p.PID] = p
	}
	return f
}

func desktop() fakeProcs {
	return procs(
		Proc{PID: 100, Parent: 1, Exe: "ghostseat"},
		Proc{PID: 101, Parent: 100, Exe: "ghostseat-motor"},
		Proc{PID: 102, Parent: 100, Exe: "ghostseat", Args: []string{"ghostseat", "--type=utility"}},
		Proc{PID: 200, Parent: 1, Exe: "Discord"},
		Proc{PID: 201, Parent: 200, Exe: "Discord", Args: []string{"--type=utility"}},
		Proc{PID: 210, Parent: 1, Exe: "DiscordCanary"},
		Proc{PID: 220, Parent: 1, Exe: "electron37", Args: []string{"/usr/lib/electron37/electron", "/usr/lib/vesktop/app.asar"}},
		Proc{PID: 230, Parent: 1, Exe: "electron", Unit: "app-flatpak-app.legcord.Legcord-99.scope"},
		Proc{PID: 240, Parent: 239, Exe: "Discord", Unit: "app-flatpak-com.discordapp.Discord-5.scope"},
		Proc{PID: 300, Parent: 1, Exe: "spotify"},
		Proc{PID: 400, Parent: 1, Exe: "steam"},
		Proc{PID: 401, Parent: 400, Exe: "wine64-preloader", Comm: "Jogo.exe"},
		Proc{PID: 402, Parent: 401, Exe: "wine64-preloader", Comm: "Launcher.exe"},
		Proc{PID: 500, Parent: 1, Exe: "helium"},
		Proc{PID: 501, Parent: 500, Exe: "helium", Args: []string{"--type=utility"}},
		Proc{PID: 600, Parent: 1, Exe: "easyeffects"},
		Proc{PID: 700, Parent: 1, Exe: "electron37", Args: []string{"/usr/lib/electron37/electron", "/usr/lib/obsidian/app.asar"}},
		Proc{PID: 45, Parent: 2, Exe: "", Comm: "ksoftirqd/5"},
		Proc{PID: 800, Parent: 1, Exe: "supertux2", Unit: "app-flatpak-org.supertuxproject.SuperTux-7.scope"},
	)
}

func TestTelaInteiraDeixaODiscordDeFora(t *testing.T) {
	r := Rules{Procs: desktop(), Self: 100}
	for name, c := range map[string]struct {
		n    Node
		want Reason
	}{
		"discord":                        {Node{PID: 200, Binary: "Discord", AppName: "WEBRTC VoiceEngine"}, Voice},
		"filho do discord":               {Node{PID: 201, Binary: "Discord", AppName: "Chromium"}, Voice},
		"canary":                         {Node{PID: 210, Binary: "DiscordCanary"}, Voice},
		"vesktop no electron do sistema": {Node{PID: 220, Binary: "electron37", AppName: "Chromium"}, Voice},
		"legcord em flatpak":             {Node{PID: 45, Binary: "electron", AppName: "Chromium"}, Voice},
		"discord em flatpak, número de outra contagem": {Node{PID: 45, Binary: "Discord", AppName: "x"}, Voice},
		"só o nome do motor de voz":                    {Node{AppName: "WEBRTC VoiceEngine"}, Voice},
		"flatpak informado pelo pipewire":              {Node{PID: 3, SandboxID: "dev.vencord.Vesktop"}, Voice},
		"o próprio aplicativo":                         {Node{PID: 102, Binary: "ghostseat"}, Own},
		"outra cópia, rodando no electron":             {Node{PID: 700, Binary: "electron37", AppName: "Ghostseat"}, Own},
		"easyeffects":                                  {Node{PID: 600, Binary: "easyeffects"}, Replay},
		"repasse do pipewire":                          {Node{PID: 300, Group: "loopback-1-2"}, Replay},
		"spotify":                                      {Node{PID: 300, Binary: "spotify"}, Allowed},
		"jogo no wine":                                 {Node{PID: 401, Binary: "wine64-preloader", AppName: "Jogo.exe"}, Allowed},
		"outro electron":                               {Node{PID: 700, Binary: "electron37"}, Allowed},
		"navegador só tocando":                         {Node{PID: 501, Binary: "helium"}, Allowed},
		"jogo em flatpak":                              {Node{PID: 45, Binary: "supertux2"}, Allowed},
		"sem dono":                                     {Node{PID: 9999, Binary: "sumiu"}, Unknown},
		"sem informação nenhuma":                       {Node{Name: "misterio"}, Unknown},
	} {
		if got := r.Judge(c.n, nil); got != c.want {
			t.Errorf("%s: %q, esperava %q", name, got, c.want)
		}
	}
}

func TestJanelaSoTemOSomDela(t *testing.T) {
	r := Rules{Procs: desktop(), Self: 100, Window: 401}
	for _, c := range []struct {
		pid  int
		bin  string
		want Reason
	}{
		{401, "wine64-preloader", Allowed}, {402, "wine64-preloader", Allowed},
		{300, "spotify", Other}, {501, "helium", Other}, {200, "Discord", Voice},
	} {
		if got := r.Judge(Node{PID: c.pid, Binary: c.bin}, nil); got != c.want {
			t.Errorf("%d: %q, esperava %q", c.pid, got, c.want)
		}
	}
	// Transmitir a janela do Discord mostra a imagem, mas nunca o som.
	r.Window = 200
	if got := r.Judge(Node{PID: 201, Binary: "Discord"}, nil); got != Voice {
		t.Errorf("janela do Discord: %q", got)
	}
}

func TestArvoreDoWindows(t *testing.T) {
	ps := procs(
		Proc{PID: 10, Parent: 9999, Exe: "explorer", Unit: `C:\Windows\explorer.exe`, Started: 10},
		Proc{PID: 20, Parent: 10, Exe: "Discord", Unit: `C:\Users\usuario\AppData\Local\Discord\app-1\Discord.exe`, Started: 20},
		Proc{PID: 30, Parent: 10, Exe: "jogo", Unit: `C:\Jogos\jogo.exe`, Started: 30},
		Proc{PID: 31, Parent: 30, Exe: "jogo-som", Started: 31},
		Proc{PID: 40, Parent: 10, Exe: "steam", Started: 40},
		Proc{PID: 41, Parent: 40, Exe: "renomeado", Unit: `C:\Users\usuario\AppData\Local\Discord\renomeado.exe`, Started: 41},
		Proc{PID: 50, Parent: 10, Exe: "electron", Started: 50},
		Proc{PID: 60, Parent: 10, Exe: "Ghostseat", Started: 60},
		Proc{PID: 70, Parent: 10, Exe: "voicemeeter8x64", Started: 70},
		// O pai verdadeiro do 80 fechou, e o número dele hoje é de um programa mais novo.
		Proc{PID: 80, Parent: 81, Exe: "musica", Started: 80},
		Proc{PID: 81, Parent: 10, Exe: "Discord", Started: 90},
	)
	node := func(pid int) Node { return Node{PID: pid, Binary: ps[pid].Exe} }
	screen := Rules{Procs: ps, Self: 60}
	for pid, want := range map[int]Reason{10: Voice, 20: Voice, 30: Allowed, 31: Allowed, 40: Voice, 41: Voice, 50: Unknown, 60: Own, 70: Replay, 80: Allowed} {
		if got := screen.JudgeTree(node(pid), nil); got != want {
			t.Errorf("tela inteira, %s: %q, esperava %q", ps[pid].Exe, got, want)
		}
	}
	game := Rules{Procs: ps, Self: 60, Window: 30}
	for pid, want := range map[int]Reason{30: Allowed, 31: Allowed, 80: Other, 20: Voice} {
		if got := game.JudgeTree(node(pid), nil); got != want {
			t.Errorf("janela do jogo, %s: %q, esperava %q", ps[pid].Exe, got, want)
		}
	}
	// Uma pasta aberta não é dona do som dos programas abertos por ela.
	folder := Rules{Procs: ps, Self: 60, Window: 10}
	if got := folder.JudgeTree(node(30), nil); got != Other {
		t.Errorf("janela de uma pasta: %q", got)
	}
}

func TestNavegadorEmChamadaFicaDeFora(t *testing.T) {
	r := Rules{Procs: desktop(), Self: 100}
	play := Node{PID: 501, Binary: "helium"}
	mic := Node{PID: 500, Binary: "helium", MediaClass: classRecord, Running: true}
	if got := r.Judge(play, []Node{mic}); got != Call {
		t.Errorf("microfone em uso: %q", got)
	}
	if got := r.Judge(Node{PID: 300, Binary: "spotify"}, []Node{mic}); got != Allowed {
		t.Errorf("outro programa: %q", got)
	}
	idle := mic
	idle.Running = false
	if got := r.Judge(play, []Node{idle}); got != Allowed {
		t.Errorf("microfone parado: %q", got)
	}
	r.AllowCalls = true
	if got := r.Judge(play, []Node{mic}); got != Allowed {
		t.Errorf("a pessoa deixou: %q", got)
	}
}

func TestNomesDeVoz(t *testing.T) {
	for _, s := range []string{"Discord", "DiscordPTB", "discord-canary", "com.discordapp.Discord", "vesktop.bin", "app-discord-6781.scope", "legcord", "/opt/Equibop/equibop"} {
		if !voiceNames.MatchString(s) {
			t.Errorf("não reconheceu %q", s)
		}
	}
	for _, s := range []string{"spotify", "nodiscordhere", "firefox", "accordion"} {
		if voiceNames.MatchString(s) {
			t.Errorf("confundiu %q", s)
		}
	}
}

const dumpA = `[
 {"id":10,"type":"PipeWire:Interface:Client","info":{"props":{"application.process.id":300}}},
 {"id":20,"type":"PipeWire:Interface:Node","info":{"state":"running","props":{"node.name":"Spotify","media.class":"Stream/Output/Audio","client.id":10,"object.serial":"77"}}},
 {"id":21,"type":"PipeWire:Interface:Port","info":{"direction":"output","props":{"node.id":20,"audio.channel":"FL"}}},
 {"id":22,"type":"PipeWire:Interface:Port","info":{"direction":"output","props":{"node.id":20,"audio.channel":"FR"}}},
 {"id":30,"type":"PipeWire:Interface:Node","info":{"props":{"node.name":"captura","media.class":"Stream/Input/Audio"}}},
 {"id":31,"type":"PipeWire:Interface:Port","info":{"direction":"input","props":{"node.id":30,"audio.channel":"FL"}}},
 {"id":32,"type":"PipeWire:Interface:Port","info":{"direction":"input","props":{"node.id":30,"audio.channel":"FR"}}},
 {"id":40,"type":"PipeWire:Interface:Link","info":{"output-port-id":21,"input-port-id":31}},
 {"id":41,"type":"PipeWire:Interface:Link","info":{"output-port-id":99,"input-port-id":32}}
]`

func TestGrafoSegueAsMudancas(t *testing.T) {
	g := NewGraph()
	turns := 0
	var first plan
	_ = g.Read(strings.NewReader(dumpA+`[{"id":20,"info":null},{"id":21,"info":null}]`), &sync.Mutex{}, func() {
		turns++
		if turns != 1 {
			return
		}
		play := g.ofClass(classPlayback)
		if len(play) != 1 || play[0].PID != 300 || play[0].Serial != 77 || !play[0].Running {
			t.Errorf("sons: %+v", play)
		}
		c, _ := g.nodeByName("captura")
		first = g.planCapture(c.ID, play)
	})
	if turns != 2 || len(g.ofClass(classPlayback)) != 0 {
		t.Fatalf("%d leituras, sons %v", turns, g.ofClass(classPlayback))
	}
	if len(first.create) != 1 || first.create[0] != (Link{Out: 22, In: 32}) {
		t.Errorf("ligar: %+v", first.create)
	}
	// Uma ligação que ninguém aprovou sai.
	if len(first.remove) != 1 || first.remove[0].ID != 41 {
		t.Errorf("desligar: %+v", first.remove)
	}
}

func TestSomDeCinemaNaoPerdeAsFalas(t *testing.T) {
	var outs []Port
	for i, c := range []string{"FL", "FR", "FC", "LFE", "RL", "RR"} {
		outs = append(outs, Port{ID: uint32(i + 1), Channel: c})
	}
	ins := []Port{{ID: 11, Channel: "FL"}, {ID: 12, Channel: "FR"}}
	got := PlanLinks(outs, ins)
	for _, want := range []Link{{Out: 1, In: 11}, {Out: 2, In: 12}, {Out: 3, In: 11}, {Out: 3, In: 12}, {Out: 5, In: 11}, {Out: 6, In: 12}} {
		if !slices.Contains(got, want) {
			t.Errorf("falta %+v em %+v", want, got)
		}
	}
	if len(got) != 6 {
		t.Errorf("%d ligações: %+v", len(got), got)
	}
	if got := PlanLinks([]Port{{ID: 1, Channel: "MONO"}}, ins); len(got) != 2 {
		t.Errorf("mono: %+v", got)
	}
}
