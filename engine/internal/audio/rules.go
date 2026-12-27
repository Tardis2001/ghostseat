// SPDX-License-Identifier: AGPL-3.0-only

package audio

import (
	"regexp"
	"slices"
	"strings"
)

// Reason says why a sound stayed out. Empty: it goes in.
type Reason string

const (
	Allowed Reason = ""
	// Voice: Discord, any version, or one of its clients.
	Voice Reason = "discord"
	// Own: Ghostseat itself. Without this, whoever streams and watches would send the sound back to the other.
	Own Reason = "ghostseat"
	// Replay: a program that plays again what it hears, voices included.
	Replay Reason = "replay"
	// Unknown: there was no way to know which program it is. When in doubt, it stays out.
	Unknown Reason = "unknown"
	// Other: it does not belong to the program of the shared window.
	Other Reason = "other"
)

// Rules decides what goes into the capture.
type Rules struct {
	Procs Procs
	// Self is the app's process. Everything that descends from it stays out.
	Self int
	// Window is the process of the shared window. Zero: the whole screen, with everyone's sound.
	Window int
}

// voiceNames are Discord and its clients, as a file, process or Flatpak name. The name has to start a word:
// "discord" matches "DiscordCanary" and "com.discordapp.Discord", but not a word that only contains it in the
// middle.
var voiceNames = regexp.MustCompile(`(?i)(?:^|[^a-z0-9])(?:discord|vesktop|vencord|legcord|armcord|equibop|equicord|webcord|goofcord|dorion|ripcord|abaddon|dissent|datcord|acord)`)

// voiceStream is the name Discord's voice engine gives to the sound of the call.
const voiceStream = "WEBRTC VoiceEngine"

// replayNames are the programs that play again what they hear, and the sound server itself, which owns the
// filters and loopbacks.
var replayNames = []string{
	"easyeffects", "pulseeffects", "jamesdsp", "noisetorch", "carla", "calf", "qpwgraph", "helvum",
	"pipewire", "pipewire-pulse", "pipewire-media-session", "wireplumber", "pw-loopback", "pw-filter-chain",
	"pulseaudio", "jackd", "obs", "gpu-screen-recorder", "voicemeeter", "soundux", "openlive-helper",
}

// ownNames are other copies of Ghostseat, opened outside this app.
var ownNames = []string{"ghostseat", "ghostseat-engine", "ghostseat-motor"}

// runtimes run other people's programs: the name that matters is in the arguments.
var runtimes = regexp.MustCompile(`(?i)^(?:electron[0-9]*|node|python[0-9.]*|bwrap|sh|bash|chrome|chromium|java)$`)

// IsVoiceApp says if the process is Discord, or one of its clients.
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

// replayPrefixes are the Windows ones, where the name changes with the version ("voicemeeter8x64"). The list
// comes from studying Backseat (docs/references.md).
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

// owners are the processes that may own a sound. The number a program reports only counts if the process really
// has that name: inside a Flatpak the counting is another one, and the number would point to some other
// program. In that case the search is by name.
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

// sameName compares with the file name, or with the short name, which the system cuts at 15 letters.
func sameName(binary string, p Proc) bool {
	return p.Exe == binary || (p.Comm != "" && (p.Comm == binary || (len(p.Comm) == 15 && strings.HasPrefix(binary, p.Comm))))
}

// JudgeTree says if the sound of a process may go in when the capture brings its children along, as on Windows.
// A forbidden child at any level leaves the whole tree out.
func (r Rules) JudgeTree(n Node) Reason {
	if reason := r.Judge(n); reason != Allowed {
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

// Judge says if a sound may go in. Any doubt leaves it out.
func (r Rules) Judge(n Node) Reason {
	// By what the sound says about itself, before looking at the processes.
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
	// If there is more than one possible owner, a single forbidden one leaves the sound out.
	inWindow := !r.shell()
	for _, o := range owners {
		for _, p := range lineage(r.Procs, o.PID) {
			switch {
			case isVoice(p):
				return Voice
			case p.PID == r.Self, named(ownNames, p.Exe, p.Comm):
				return Own
			case len(p.Args) == 0 && strings.EqualFold(p.Exe, "electron"):
				// It could be any app, and without the arguments there is no way to know which.
				return Unknown
			}
		}
		if isReplay(o.Exe, o.Comm) {
			return Replay
		}
		inWindow = inWindow && descends(r.Procs, o.PID, r.Window)
	}
	if r.Window > 0 && !inWindow {
		return Other
	}
	return Allowed
}

// shell says if the window belongs to the system itself, like a Windows folder. Almost every program is its
// child, so "the sound of the window" would be everyone's sound.
func (r Rules) shell() bool {
	if r.Window == 0 {
		return false
	}
	p, ok := r.Procs.Get(r.Window)
	return ok && named([]string{"explorer", "plasmashell", "gnome-shell", "systemd", "svchost", "sihost"}, p.Exe)
}
