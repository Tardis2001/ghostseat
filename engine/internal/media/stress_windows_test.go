// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo

package media

import (
	"context"
	"os"
	"os/exec"
	"runtime"
	"slices"
	"strconv"
	"syscall"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// These imitate what went wrong on the computers of the owner's friends. They are heavy, and only run when asked to:
// GHOSTSEAT_STRESS=1. A machine of GitHub has no graphics card, and Windows draws with the CPU: they show what gives way first
// and what comes back, not how much a real card takes.
func stress(t *testing.T) {
	if os.Getenv("GHOSTSEAT_STRESS") == "" {
		t.Skip("only with GHOSTSEAT_STRESS=1")
	}
}

type memory struct {
	size, load                                                      uint32
	total, free, totalPage, freePage, totalVirtual, freeVirtual, ex uint64
}

func freeMB() int {
	m := memory{size: uint32(unsafe.Sizeof(memory{}))}
	_, _, _ = windows.NewLazySystemDLL("kernel32.dll").NewProc("GlobalMemoryStatusEx").Call(uintptr(unsafe.Pointer(&m)))
	return int(m.free >> 20)
}

// mineMB is the memory only this process has.
func mineMB() int {
	var c struct {
		size, faults                                                                                    uint32
		peakWorking, working, peakPaged, paged, peakNonPaged, nonPaged, pagefile, peakPagefile, private uintptr
	}
	c.size = uint32(unsafe.Sizeof(c))
	_, _, _ = windows.NewLazySystemDLL("kernel32.dll").NewProc("K32GetProcessMemoryInfo").Call(uintptr(windows.CurrentProcess()), uintptr(unsafe.Pointer(&c)), uintptr(c.size))
	return int(c.private >> 20)
}

func startOn(t *testing.T, p path, q string) *gstScreen {
	t.Helper()
	before := gpuPaths
	gpuPaths = []path{p}
	defer func() { gpuPaths = before }()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	s, err := StartScreen(ctx, ScreenOptions{Kind: SourceScreen, Quality: Qualities[q], Log: testLog(t)})
	if err != nil {
		t.Fatal(err)
	}
	if got := s.(*gstScreen).chain.how.path; got != p {
		t.Errorf("wanted the way %s and got %s", p, got)
	}
	return s.(*gstScreen)
}

// opening is how long a program that uses the card takes to show its window.
func opening(t *testing.T) time.Duration {
	begin := time.Now()
	stop := busyWindow(t, 320, 180)
	defer stop()
	class, _ := windows.UTF16PtrFromString("GSTD3D11")
	for time.Since(begin) < 40*time.Second {
		if h, _, _ := procFindWindow.Call(uintptr(unsafe.Pointer(class)), 0); h != 0 {
			return time.Since(begin)
		}
		time.Sleep(20 * time.Millisecond)
	}
	return time.Since(begin)
}

// TestStressCard: a program that fills the card while streaming, in the way of 0.9.2 and in the new one.
func TestStressCard(t *testing.T) {
	stress(t)
	for _, p := range []path{pathD3DShort, pathCompute} {
		for _, priority := range []string{"on", "off"} {
			t.Run(string(p)+", priority "+priority, func(t *testing.T) {
				t.Setenv("GHOSTSEAT_TEST_PRIORITY", priority)
				s := startOn(t, p, "1080p60")
				defer func() { _ = s.Stop() }()
				count(t, s, time.Second)
				quiet, opens := perSecond(t, s, 3*time.Second), time.Duration(0)
				done := make(chan struct{})
				go func() { opens = opening(t); close(done) }()
				for open := true; open; {
					select {
					case <-done:
						open = false
					case <-s.Video():
					}
				}
				stop := busyWindow(t, 2560, 1440, "d3d11convert", "!", "video/x-raw(memory:D3D11Memory),width=3840,height=2160", "!", "d3d11convert", "!", "video/x-raw(memory:D3D11Memory),width=1600,height=900", "!")
				time.Sleep(4 * time.Second)
				count(t, s, 100*time.Millisecond)
				captured := s.Captured()
				due, _ := s.Due()
				full := perSecond(t, s, 8*time.Second)
				captured = (s.Captured() - captured) / 8
				owed, _ := s.Due()
				due = (owed - due) / 8
				s.Diagnose()
				stop()
				time.Sleep(2 * time.Second)
				count(t, s, 500*time.Millisecond)
				after := perSecond(t, s, 3*time.Second)
				t.Logf("RESULT %s priority=%s: %.0f fps quiet, %.0f with the card full (%d captured, %d due), %.0f after; a program opens in %v", p, priority, quiet, full, captured, due, after, opens.Round(10*time.Millisecond))
				if full < 1 || after < 8 {
					t.Error("the stream died")
				}
			})
		}
	}
}

// TestStressMemory: almost no memory left, as when the game loaded its world.
func TestStressMemory(t *testing.T) {
	if mb, _ := strconv.Atoi(os.Getenv("GHOSTSEAT_EAT_MB")); mb > 0 {
		// The other process: it takes the memory and holds it.
		var held [][]byte
		for freeMB() > mb {
			b := make([]byte, 64<<20)
			for i := range len(b) / 4096 {
				b[i*4096] = byte(i)
			}
			held = append(held, b)
		}
		time.Sleep(25 * time.Second)
		runtime.KeepAlive(held)
		return
	}
	stress(t)
	for _, p := range []path{pathD3DShort, pathCompute} {
		t.Run(string(p), func(t *testing.T) { withoutMemory(t, p) })
	}
}

func withoutMemory(t *testing.T, p path) {
	stop := busyWindow(t, 640, 360)
	defer stop()
	s := startOn(t, p, "1080p60")
	defer func() { _ = s.Stop() }()
	count(t, s, 2*time.Second)
	eater := exec.Command(os.Args[0], "-test.run", "TestStressMemory")
	eater.Env = append(os.Environ(), "GHOSTSEAT_EAT_MB=250")
	if err := eater.Start(); err != nil {
		t.Fatal(err)
	}
	ended := make(chan struct{})
	go func() { _ = eater.Wait(); close(ended) }()
	least, worst := freeMB(), 1e9
	for eating := true; eating; {
		select {
		case <-ended:
			eating = false
		default:
			worst = min(worst, perSecond(t, s, 2*time.Second))
			least = min(least, freeMB())
		}
	}
	after := perSecond(t, s, 3*time.Second)
	t.Logf("RESULT memory %s: down to %d MB free, never below %.0f fps, %.0f after", p, least, worst, after)
	if after < 10 {
		t.Error("the stream did not come back")
	}
}

// TestStressChanges: many changes of source and quality, one after the other, and then the memory.
func TestStressChanges(t *testing.T) {
	stress(t)
	onlyCompute(t)
	s := desktopOf(t, "720p30")
	count(t, s, time.Second)
	start := 0
	for i := range 60 {
		var err error
		if i%2 == 0 {
			err = s.SetSource(context.Background(), Choice{Kind: SourceScreen})
		} else {
			err = s.SetQuality(Qualities[[]string{"480p30", "1080p30", "720p60", "720p30"}[i/2%4]])
		}
		if err != nil {
			t.Fatalf("change %d: %v", i, err)
		}
		if n, _ := count(t, s, 700*time.Millisecond); n[Main] == 0 {
			t.Fatalf("no video after change %d", i)
		}
		if i == 5 {
			runtime.GC()
			start = mineMB()
		}
	}
	runtime.GC()
	time.Sleep(time.Second)
	t.Logf("RESULT changes: %d MB after 6 and %d MB after 60", start, mineMB())
	if grew := mineMB() - start; grew > 60 {
		t.Errorf("the memory grew %d MB", grew)
	}
}

// TestStressLong: some minutes in a row, looking at the memory.
func TestStressLong(t *testing.T) {
	stress(t)
	onlyCompute(t)
	stop := busyWindow(t, 640, 360)
	defer stop()
	s := desktopOf(t, "720p30")
	var used []int
	for range 5 {
		count(t, s, 40*time.Second)
		runtime.GC()
		used = append(used, mineMB())
	}
	t.Logf("RESULT long: MB each 40 s: %v", used)
	if last := used[len(used)-1]; last > slices.Min(used[:2])+40 {
		t.Error("the memory grows")
	}
}

// TestStressResolution: the size of the monitor changes in the middle, as when a game goes to full screen.
func TestStressResolution(t *testing.T) {
	stress(t)
	onlyCompute(t)
	change := user32.NewProc("ChangeDisplaySettingsW")
	s := desktopOf(t, "720p30")
	count(t, s, time.Second)
	was := [2]int32{s.chain.capW.Load(), s.chain.capH.Load()}
	dm := devMode{Size: uint16(unsafe.Sizeof(devMode{}))}
	dm.Fields, dm.Width, dm.Height = 0x80000|0x100000, 800, 600
	r, _, _ := change.Call(uintptr(unsafe.Pointer(&dm)), 0)
	if r != 0 {
		t.Skipf("this machine does not change its resolution (%d)", int32(r))
	}
	defer func() { _, _, _ = change.Call(0, 0) }()
	n, _ := count(t, s, 5*time.Second)
	now := [2]int32{s.chain.capW.Load(), s.chain.capH.Load()}
	_, _, _ = change.Call(0, 0)
	m, _ := count(t, s, 5*time.Second)
	back := [2]int32{s.chain.capW.Load(), s.chain.capH.Load()}
	t.Logf("RESULT resolution: %v to %v (%d frames in 5 s) and back to %v (%d)", was, now, n[Main], back, m[Main])
	if now == was || back != was || n[Main] < 40 || m[Main] < 40 {
		t.Error("the stream did not follow the monitor")
	}
}

// TestStressDevice: the driver of the card starts over. The stream goes on through another way.
func TestStressDevice(t *testing.T) {
	stress(t)
	s := startOn(t, pathCompute, "720p30")
	defer func() {
		_ = s.Stop()
		refused.Lock()
		clear(refused.ways)
		refused.Unlock()
	}()
	count(t, s, time.Second)
	s.chain.composer.queue.Break()
	time.Sleep(3 * time.Second)
	n, keys := count(t, s, 3*time.Second)
	t.Logf("RESULT driver: goes on through %v, %d frames in 3 s", s.chain.how, n[Main])
	if n[Main] < 30 || keys[Main] == 0 && s.chain.how.path == pathCompute {
		t.Error("the stream did not come back")
	}
}

// TestStressZLock is the last: nobody unlocks this machine. The people watching keep the last picture.
func TestStressZLock(t *testing.T) {
	stress(t)
	onlyCompute(t)
	s := desktopOf(t, "720p30")
	count(t, s, time.Second)
	if r, _, err := user32.NewProc("LockWorkStation").Call(); r == 0 {
		t.Skipf("it does not lock: %v", err.(syscall.Errno))
	}
	time.Sleep(3 * time.Second)
	n, _ := count(t, s, 15*time.Second)
	t.Logf("RESULT locked: %d frames in 15 s", n[Main])
	if n[Main] < 100 {
		t.Error("the stream died with the screen locked")
	}
}
