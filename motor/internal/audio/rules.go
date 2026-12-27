// SPDX-License-Identifier: AGPL-3.0-only

package audio

import (
	"regexp"
	"slices"
	"strings"
)

// Reason diz por que um som ficou de fora. Vazio: ele entra.
type Reason string

const (
	Allowed Reason = ""
	// Voice: Discord, em qualquer versão, ou um cliente dele.
	Voice Reason = "discord"
	// Own: o próprio Ghostseat. Sem isso, quem transmite e assiste devolveria o som ao outro.
	Own Reason = "ghostseat"
	// Replay: um programa que toca de novo o que ouve, com as vozes junto.
	Replay Reason = "repete"
	// Call: um navegador com o microfone em uso, que pode estar numa chamada do Discord.
	Call Reason = "navegador-em-chamada"
	// Unknown: não deu para saber de que programa é. Na dúvida, fica de fora.
	Unknown Reason = "desconhecido"
	// Other: não é do programa da janela transmitida.
	Other Reason = "outro"
)

// Rules decide o que entra na captura.
type Rules struct {
	Procs Procs
	// Self é o processo do aplicativo (o pai do motor). Tudo o que descende dele fica de fora.
	Self int
	// Window é o processo da janela transmitida. Zero: a tela inteira, com o som de todos.
	Window int
	// AllowCalls deixa entrar o navegador que está usando o microfone. A pessoa escolhe isso
	// sabendo que a chamada pode ir junto.
	AllowCalls bool
}

// voiceNames são o Discord e os clientes dele, como nome de arquivo, de processo ou de Flatpak.
// O nome tem de começar uma palavra: "discord" pega "DiscordCanary" e "com.discordapp.Discord",
// mas não uma palavra que só o contém no meio.
var voiceNames = regexp.MustCompile(`(?i)(?:^|[^a-z0-9])(?:discord|vesktop|vencord|legcord|armcord|equibop|equicord|webcord|goofcord|dorion|ripcord|abaddon|dissent|datcord|acord)`)

// voiceStream é o nome que o motor de voz do Discord dá ao som da chamada.
const voiceStream = "WEBRTC VoiceEngine"

// replayNames são os programas que tocam de novo o que ouvem, e o próprio servidor de som, dono
// dos filtros e repasses.
var replayNames = []string{
	"easyeffects", "pulseeffects", "jamesdsp", "noisetorch", "carla", "calf", "qpwgraph", "helvum",
	"pipewire", "pipewire-pulse", "pipewire-media-session", "wireplumber", "pw-loopback", "pw-filter-chain",
	"pulseaudio", "jackd", "obs", "gpu-screen-recorder", "voicemeeter", "soundux", "openlive-helper",
}

// ownNames são outras cópias do Ghostseat, abertas por fora deste aplicativo.
var ownNames = []string{"ghostseat", "ghostseat-motor"}

// runtimes rodam programas de outros: o nome que importa está nos argumentos.
var runtimes = regexp.MustCompile(`(?i)^(?:electron[0-9]*|node|python[0-9.]*|bwrap|sh|bash|chrome|chromium|java)$`)

// browsers são os navegadores. O Discord pode estar numa aba, e aba não tem processo de som próprio.
var browsers = regexp.MustCompile(`(?i)^(?:firefox|librewolf|floorp|waterfox|zen|zen-bin|zen-browser|mullvad-?browser|icecat|chrome|google-chrome|chromium|chromium-browser|brave|brave-browser|msedge|microsoft-edge|opera|vivaldi|vivaldi-bin|thorium|helium|yandex_browser|epiphany|falkon|konqueror|browser|webkitwebprocess)(?:[-_](?:stable|beta|dev|unstable|nightly|bin|esr))?$`)

// IsVoiceApp diz se o processo é o Discord, ou um cliente dele.
func IsVoiceApp(p Proc) bool { return isVoice(p) }

func isVoice(p Proc) bool {
	if voiceNames.MatchString(p.Comm) || voiceNames.MatchString(p.Exe) || voiceNames.MatchString(p.Unit) {
		return true
	}
	if !runtimes.MatchString(p.Exe) {
		return false
	}
	return slices.ContainsFunc(p.Args, voiceNames.MatchString)
}

// replayPrefixes são os do Windows, onde o nome muda com a versão ("voicemeeter8x64"). A lista vem do
// estudo do Backseat (docs/referencias.md).
var replayPrefixes = regexp.MustCompile(`(?i)^(?:steelseries|voicemeeter|vbvmaux|vbcable|nahimic|sonicstudio|fxsound|equalizerapo|goxlr|wavelink|elgato|streamlabs|obs(?:32|64)$|rtx ?voice|nvidia broadcast|krisp|audiorelay|audiodg$)`)

func isReplay(names ...string) bool {
	return named(replayNames, names...) || slices.ContainsFunc(names, replayPrefixes.MatchString)
}

func named(list []string, names ...string) bool {
	return slices.ContainsFunc(names, func(n string) bool {
		n = strings.ToLower(strings.TrimSuffix(n, ".exe"))
		return n != "" && slices.Contains(list, n)
	})
}

func isBrowser(p Proc) bool { return browsers.MatchString(p.Exe) || browsers.MatchString(p.Comm) }

// owners são os processos que podem ser donos de um som. O número que o programa informa só vale se
// o processo tiver mesmo aquele nome: dentro de um Flatpak a contagem é outra, e o número apontaria
// para um programa qualquer. Nesse caso, a busca é pelo nome.
func (r Rules) owners(n Node) []Proc {
	if p, ok := r.Procs.Get(n.PID); ok && n.PID > 1 && n.SandboxID == "" {
		if n.Binary == "" || sameName(n.Binary, p) {
			return []Proc{p}
		}
	}
	if n.Binary == "" {
		return nil
	}
	var out []Proc
	for _, p := range r.Procs.All() {
		if sameName(n.Binary, p) {
			out = append(out, p)
		}
	}
	return out
}

// sameName compara com o nome do arquivo, ou com o nome curto, que o sistema corta em 15 letras.
func sameName(binary string, p Proc) bool {
	return p.Exe == binary || (p.Comm != "" && (p.Comm == binary || (len(p.Comm) == 15 && strings.HasPrefix(binary, p.Comm))))
}

// JudgeTree diz se o som de um processo pode entrar quando a captura traz os filhos dele junto, como
// no Windows. Um filho proibido em qualquer nível deixa a árvore inteira de fora.
func (r Rules) JudgeTree(n Node, recording []Node) Reason {
	if reason := r.Judge(n, recording); reason != Allowed {
		return reason
	}
	found := Allowed
	for _, p := range r.Procs.All() {
		voice := isVoice(p)
		if p.PID == n.PID || (!voice && p.PID != r.Self && !named(ownNames, p.Exe, p.Comm)) || !descends(r.Procs, p.PID, n.PID) {
			continue
		}
		if voice {
			return Voice
		}
		found = Own
	}
	return found
}

// Judge diz se um som pode entrar. Qualquer dúvida deixa o som de fora.
func (r Rules) Judge(n Node, recording []Node) Reason {
	// Pelo que o próprio som diz de si, antes de olhar os processos.
	if n.AppName == voiceStream || n.Name == voiceStream || voiceNames.MatchString(n.Binary) ||
		voiceNames.MatchString(n.AppName) || voiceNames.MatchString(n.Name) || voiceNames.MatchString(n.SandboxID) {
		return Voice
	}
	if named(ownNames, n.Binary, n.AppName) {
		return Own
	}
	if n.Group != "" || isReplay(n.Binary, n.AppName, n.Name) {
		return Replay
	}
	owners := r.owners(n)
	if len(owners) == 0 {
		return Unknown
	}
	// Se houver mais de um dono possível, basta um proibido para o som ficar de fora.
	inWindow := !r.shell()
	browser := false
	for _, o := range owners {
		for _, p := range lineage(r.Procs, o.PID) {
			switch {
			case isVoice(p):
				return Voice
			case p.PID == r.Self, named(ownNames, p.Exe, p.Comm):
				return Own
			case len(p.Args) == 0 && strings.EqualFold(p.Exe, "electron"):
				// Pode ser qualquer aplicativo, e sem os argumentos não dá para saber qual.
				return Unknown
			}
		}
		if isReplay(o.Exe, o.Comm) {
			return Replay
		}
		inWindow = inWindow && descends(r.Procs, o.PID, r.Window)
		browser = browser || isBrowser(o)
	}
	if r.Window > 0 && !inWindow {
		return Other
	}
	if browser && !r.AllowCalls && r.inCall(owners, recording) {
		return Call
	}
	return Allowed
}

// shell diz se a janela é do próprio sistema, como uma pasta do Windows. Quase todo programa é filho
// dela, então "o som da janela" seria o som de todos.
func (r Rules) shell() bool {
	if r.Window == 0 {
		return false
	}
	p, ok := r.Procs.Get(r.Window)
	return ok && named([]string{"explorer", "plasmashell", "gnome-shell", "systemd", "svchost", "sihost"}, p.Exe)
}

// inCall diz se o navegador dono do som está com o microfone em uso.
func (r Rules) inCall(owners []Proc, recording []Node) bool {
	for _, rec := range recording {
		if !rec.Running {
			continue
		}
		for _, a := range r.owners(rec) {
			for _, b := range owners {
				if a.PID == b.PID || a.Exe == b.Exe || descends(r.Procs, a.PID, b.PID) || descends(r.Procs, b.PID, a.PID) {
					return true
				}
			}
		}
	}
	return false
}
