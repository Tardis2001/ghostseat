// SPDX-License-Identifier: AGPL-3.0-only

package media

import (
	"testing"
	"time"
)

func TestTestVideo(t *testing.T) {
	frames := SplitAccessUnits(clipVideo)
	if len(frames) != 5*clipFPS {
		t.Fatalf("%d frames, want %d", len(frames), 5*clipFPS)
	}
	total := 0
	for i, f := range frames {
		total += len(f)
		if IsKeyframe(f) != (i%clipFPS == 0) {
			t.Fatalf("frame %d: keyframe = %v", i, IsKeyframe(f))
		}
	}
	if total != len(clipVideo) {
		t.Fatalf("bytes left over: %d of %d", total, len(clipVideo))
	}
	packets, err := opusPackets(clipAudio)
	if err != nil || len(packets) < 250 || len(packets) > 252 {
		t.Fatalf("%d sound packets, error %v", len(packets), err)
	}
}

func TestClipFollowsTheClock(t *testing.T) {
	c, err := NewClip()
	if err != nil {
		t.Fatal(err)
	}
	video, audio := 0, 0
	end := time.After(500 * time.Millisecond)
	for run := true; run; {
		select {
		case <-c.Video():
			video++
		case <-c.Audio():
			audio++
		case <-end:
			run = false
		}
	}
	if video < 28 || video > 32 || audio < 24 || audio > 27 {
		t.Fatalf("in half a second: %d frames and %d sound packets", video, audio)
	}
	if err := c.Stop(); err != nil {
		t.Fatal(err)
	}
}
