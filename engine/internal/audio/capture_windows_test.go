// SPDX-License-Identifier: AGPL-3.0-only

package audio

import (
	"bytes"
	"encoding/binary"
	"io"
	"log/slog"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// These tests play real sounds: a copy of the test itself, under another name, plays the part of each program.
// They need a sound card, even a virtual one.

var procPlaySound = windows.NewLazySystemDLL("winmm.dll").NewProc("PlaySoundW")

func TestMain(m *testing.M) {
	if wav := os.Getenv("GHOSTSEAT_PLAY"); wav != "" {
		if child := os.Getenv("GHOSTSEAT_CHILD"); child != "" {
			// After a while, opens another program as a child of this one.
			go func() {
				time.Sleep(2 * time.Second)
				cmd := exec.Command(child)
				cmd.Env = append(os.Environ(), "GHOSTSEAT_CHILD=", "GHOSTSEAT_PLAY="+os.Getenv("GHOSTSEAT_PLAY_CHILD"))
				_ = cmd.Start()
			}()
		}
		name, _ := windows.UTF16PtrFromString(wav)
		const sync, file, noDefault = 0, 0x20000, 2
		if r, _, _ := procPlaySound.Call(uintptr(unsafe.Pointer(name)), 0, file|noDefault|sync); r == 0 {
			os.Exit(3)
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func tone(t *testing.T, dir string, hz float64, seconds int) string {
	t.Helper()
	var b bytes.Buffer
	n := SampleRate * seconds
	w := func(v any) { _ = binary.Write(&b, binary.LittleEndian, v) }
	b.WriteString("RIFF")
	w(uint32(36 + n*4))
	b.WriteString("WAVEfmt ")
	w(uint32(16))
	w([]uint16{1, 2})
	w([]uint32{SampleRate, SampleRate * 4})
	w([]uint16{4, 16})
	b.WriteString("data")
	w(uint32(n * 4))
	for i := range n {
		s := int16(8000 * math.Sin(2*math.Pi*hz*float64(i)/SampleRate))
		w([]int16{s, s})
	}
	f, err := os.CreateTemp(dir, "tone-*.wav")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.Write(b.Bytes()); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	return f.Name()
}

// player copies this test under another name and makes it play.
func player(t *testing.T, dir, name, wav string, env ...string) *exec.Cmd {
	t.Helper()
	exe := copySelf(t, dir, name)
	cmd := exec.Command(exe)
	cmd.Env = append(append(os.Environ(), "GHOSTSEAT_PLAY="+wav), env...)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
	return cmd
}

func copySelf(t *testing.T, dir, name string) string {
	t.Helper()
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(self)
	if err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(dir, name)
	if err := os.WriteFile(exe, raw, 0o700); err != nil {
		t.Fatal(err)
	}
	return exe
}

// level measures how much of a frequency there is in one second of sound, in dB.
func level(pcm []byte, hz float64) float64 {
	n := len(pcm) / 4
	var re, im float64
	for i := range n {
		v := float64(int16(binary.LittleEndian.Uint16(pcm[i*4:]))) / 32768
		a := 2 * math.Pi * hz * float64(i) / SampleRate
		re += v * math.Cos(a)
		im += v * math.Sin(a)
	}
	return 20 * math.Log10(2*math.Hypot(re, im)/float64(n)+1e-9)
}

func hear(t *testing.T, c *Capture, d time.Duration) []byte {
	t.Helper()
	pcm := make([]byte, int(d.Seconds()*SampleRate)*4)
	if _, err := io.ReadFull(c.PCM(), pcm); err != nil {
		t.Fatal(err)
	}
	return pcm
}

func needSound(t *testing.T) string {
	t.Helper()
	if testing.Short() {
		t.Skip("test with sound")
	}
	dir := t.TempDir()
	cmd := player(t, dir, "probe.exe", tone(t, dir, 200, 1))
	if err := cmd.Wait(); err != nil {
		t.Skip("no sound card on this computer")
	}
	return dir
}

const (
	music, voiceHz = 440.0, 1000.0
	audible        = -40.0
	silent         = -70.0
)

func TestWholeScreenSoundWithoutDiscord(t *testing.T) {
	dir := needSound(t)
	player(t, dir, "music.exe", tone(t, dir, music, 30))
	player(t, dir, "Discord.exe", tone(t, dir, voiceHz, 30))
	time.Sleep(time.Second)
	var last Sound
	c, err := StartCapture(Rules{Self: 1 << 30}, slog.Default(), func(s Sound) { last = s; t.Logf("%+v", s) })
	if err != nil {
		t.Fatal(err)
	}
	defer c.Stop()
	hear(t, c, 1500*time.Millisecond)
	pcm := hear(t, c, time.Second)
	m, v := level(pcm, music), level(pcm, voiceHz)
	t.Logf("music %.0f dB, Discord %.0f dB, list %+v", m, v, last)
	if m < audible {
		t.Errorf("the music did not get in: %.0f dB", m)
	}
	if v > silent {
		t.Errorf("Discord got in: %.0f dB", v)
	}
}

func TestOnlyTheWindowsSound(t *testing.T) {
	dir := needSound(t)
	game := player(t, dir, "game.exe", tone(t, dir, music, 30))
	player(t, dir, "other.exe", tone(t, dir, 700, 30))
	time.Sleep(time.Second)
	c, err := StartCapture(Rules{Self: 1 << 30, Window: game.Process.Pid}, slog.Default(), func(s Sound) { t.Logf("%+v", s) })
	if err != nil {
		t.Fatal(err)
	}
	defer c.Stop()
	hear(t, c, 1500*time.Millisecond)
	pcm := hear(t, c, time.Second)
	if g, o := level(pcm, music), level(pcm, 700); g < audible || o > silent {
		t.Errorf("game %.0f dB, other program %.0f dB", g, o)
	}
}

func TestDiscordOpenedAsChildMutesTheProgram(t *testing.T) {
	dir := needSound(t)
	child := copySelf(t, dir, "DiscordPTB.exe")
	player(t, dir, "launcher.exe", tone(t, dir, music, 30), "GHOSTSEAT_CHILD="+child, "GHOSTSEAT_PLAY_CHILD="+tone(t, dir, voiceHz, 20))
	t.Cleanup(func() { _ = exec.Command("taskkill", "/F", "/IM", "DiscordPTB.exe").Run() })
	time.Sleep(300 * time.Millisecond)
	c, err := StartCapture(Rules{Self: 1 << 30}, slog.Default(), func(s Sound) { t.Logf("%+v", s) })
	if err != nil {
		t.Fatal(err)
	}
	defer c.Stop()
	hear(t, c, 700*time.Millisecond)
	if m := level(hear(t, c, 500*time.Millisecond), music); m < audible {
		t.Errorf("the program was not in before: %.0f dB", m)
	}
	hear(t, c, 2500*time.Millisecond)
	worst := -200.0
	for range 4 {
		worst = max(worst, level(hear(t, c, 500*time.Millisecond), voiceHz))
	}
	if worst > silent {
		t.Errorf("Discord got in as a child: %.0f dB", worst)
	}
}
