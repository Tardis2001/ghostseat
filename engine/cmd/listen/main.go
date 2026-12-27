// SPDX-License-Identifier: AGPL-3.0-only

//go:build linux

// listen shows, for a few seconds, which sounds would go into a stream. It does not send or keep anything: it
// only measures the volume. Usage: go run ./cmd/listen [-window PID] [-s seconds]
package main

import (
	"encoding/binary"
	"encoding/json"
	"flag"
	"fmt"
	"log/slog"
	"math"
	"os"
	"time"

	"github.com/wycktor-dev/ghostseat/engine/internal/audio"
)

func main() {
	window := flag.Int("window", 0, "only the sound of this process")
	secs := flag.Int("s", 5, "seconds")
	flag.Parse()
	start := time.Now()
	c, err := audio.StartCapture(audio.Rules{Procs: audio.System{}, Self: os.Getpid(), Window: *window}, slog.Default(), func(s audio.Sound) {
		b, _ := json.Marshal(s)
		fmt.Printf("%5.2fs %s\n", time.Since(start).Seconds(), b)
	})
	if err != nil {
		fmt.Println(err)
		os.Exit(1)
	}
	go func() {
		buf := make([]byte, audio.SampleRate*audio.Channels*2)
		for n := 0; ; {
			k, err := c.PCM().Read(buf[n:])
			if err != nil {
				return
			}
			if n += k; n < len(buf) {
				continue
			}
			n = 0
			sum := 0.0
			for i := 0; i < len(buf); i += 2 {
				v := float64(int16(binary.LittleEndian.Uint16(buf[i:]))) / 32768
				sum += v * v
			}
			fmt.Printf("%5.2fs volume %.0f dB\n", time.Since(start).Seconds(), 10*math.Log10(sum/float64(len(buf)/2)+1e-12))
		}
	}()
	time.Sleep(time.Duration(*secs) * time.Second)
	c.Stop()
}
