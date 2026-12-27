// SPDX-License-Identifier: AGPL-3.0-only
// Adaptado do Openlive, helper/internal/media/linux.go (https://github.com/henriquefps/openlive):
// aqui há uma qualidade só por vez e nenhuma miniatura.

package media

import (
	"fmt"
	"strings"
	"sync"
	"time"
)

// Nomes dos elementos que o código procura no GStreamer.
const (
	nameMixer   = "mix"
	nameSource  = "capsrc"
	nameSink    = "capsink"
	nameVideo   = "video"
	nameAudio   = "audio"
	nameCapture = "vsrc"
)

// mixerWait é a espera extra por um quadro atrasado. Com zero, um quadro um pouco atrasado viraria
// um quadro preto.
const mixerWait = 20 * time.Millisecond

// useGL diz se a imagem pode ficar na placa do começo ao fim. Pelo processador, 1080p60 não se
// sustenta.
func useGL(e Encoder, has func(string) bool) bool {
	need := []string{"glupload", "glcolorconvert", "glvideomixer", "gldownload"}
	switch {
	case e == EncoderNVENC:
		need = append(need, "cudaupload")
	case e.va():
		need = append(need, "vapostproc")
	}
	for _, n := range need {
		if !has(n) {
			return false
		}
	}
	return true
}

// encodePipeline é a parte que codifica. Ela não para enquanto a transmissão existir: a captura
// entra por uma ponte (proxysrc) e pode ser trocada no meio, por exemplo quando a janela muda de
// tamanho. A entrada preta do misturador garante quadros mesmo sem captura, e é a borda de quem não
// tem a mesma proporção.
//
// A placa já entrega a imagem em NV12, o formato do codificador. Dois motivos: é menos da metade dos
// dados, e o vapostproc troca as cores de uma imagem RGBA nas placas AMD (medido com Mesa 26.3 e
// GStreamer 1.28; docs/verificacoes.md).
func encodePipeline(gl bool, l Layer, e Encoder) (string, error) {
	enc, err := encoderElement(e, l)
	if err != nil {
		return "", err
	}
	bridge := fmt.Sprintf("proxysrc name=%s ! queue name=capq max-size-buffers=1 max-size-bytes=0 max-size-time=100000000 leaky=downstream", nameSource)
	mixer := fmt.Sprintf("name=%s background=black latency=%d start-time-selection=first sink_0::width=%d sink_0::height=%d sink_0::zorder=0",
		nameMixer, mixerWait.Nanoseconds(), l.Width, l.Height)
	var b strings.Builder
	if gl {
		size := fmt.Sprintf("video/x-raw(memory:GLMemory),format=RGBA,width=%d,height=%d,framerate=%d/1,pixel-aspect-ratio=1/1", l.Width, l.Height, l.FPS)
		convert := "glcolorconvert ! video/x-raw(memory:GLMemory),format=I420 ! gldownload"
		switch {
		case e == EncoderNVENC:
			convert = "cudaupload ! video/x-raw(memory:CUDAMemory)"
		case e.va():
			convert = "glcolorconvert ! video/x-raw(memory:GLMemory),format=NV12 ! gldownload ! vapostproc ! video/x-raw(memory:VAMemory),format=NV12"
		}
		fmt.Fprintf(&b, "glvideomixer %s ! %s ! queue max-size-buffers=2 leaky=downstream ! %s ", mixer, size, convert)
	} else {
		format := "I420"
		if e.Hardware() {
			format = "NV12"
		}
		fmt.Fprintf(&b, "compositor %s ! video/x-raw,format=I420,width=%d,height=%d,framerate=%d/1,pixel-aspect-ratio=1/1 "+
			"! queue max-size-buffers=2 leaky=downstream ! videoconvert ! video/x-raw,format=%s ", mixer, l.Width, l.Height, l.FPS, format)
	}
	fmt.Fprintf(&b, "! %s ! h264parse config-interval=-1 ! video/x-h264,stream-format=byte-stream,alignment=au "+
		"! appsink name=%s emit-signals=true sync=false max-buffers=4 drop=false ", enc, nameVideo)
	if gl {
		fmt.Fprintf(&b, "gltestsrc is-live=true pattern=black ! video/x-raw(memory:GLMemory),format=RGBA,width=16,height=16,framerate=%d/1 "+
			"! queue name=bgq max-size-buffers=1 leaky=downstream ! %s.sink_0 "+
			"%s ! glupload ! glcolorconvert ! video/x-raw(memory:GLMemory),format=RGBA ! %s.sink_1", l.FPS, nameMixer, bridge, nameMixer)
	} else {
		fmt.Fprintf(&b, "videotestsrc is-live=true pattern=black ! video/x-raw,width=16,height=16,framerate=%d/1 "+
			"! queue name=bgq max-size-buffers=1 leaky=downstream ! %s.sink_0 "+
			"%s ! videoconvert ! %s.sink_1", l.FPS, nameMixer, bridge, nameMixer)
	}
	return b.String(), nil
}

// captureSpec diz o que uma captura lê.
type captureSpec struct {
	// fd é a conexão que o sistema abriu só para esta captura; serial, o nó dela.
	fd     int
	serial uint64
	// width e height prendem o tamanho (uma tela). Zero segue a fonte (uma janela).
	width, height int
	fps           int
	// shm pede quadros pela memória do computador em vez de direto da placa.
	shm     bool
	pattern string
}

// capturePipeline é a parte que captura. max-framerate é fixo: sem ele o KDE manda na velocidade do
// monitor, e quadros a mais são trabalho jogado fora.
func capturePipeline(gl bool, s captureSpec) string {
	size := ""
	if s.width > 0 && s.height > 0 {
		size = fmt.Sprintf(",width=%d,height=%d", s.width, s.height)
	}
	if s.pattern != "" {
		return fmt.Sprintf("videotestsrc name=%s is-live=true pattern=%s horizontal-speed=6 ! video/x-raw,format=BGRx,framerate=%d/1%s ! proxysink name=%s",
			nameCapture, s.pattern, s.fps, size, nameSink)
	}
	caps := fmt.Sprintf("video/x-raw(memory:DMABuf),max-framerate=%d/1%s", s.fps, size)
	if s.shm || !gl {
		caps = fmt.Sprintf("video/x-raw,format=BGRx,max-framerate=%d/1%s", s.fps, size)
	}
	return fmt.Sprintf("pipewiresrc name=%s fd=%d target-object=%d do-timestamp=true keepalive-time=1000 resend-last=true ! %s ! proxysink name=%s",
		nameCapture, s.fd, s.serial, caps, nameSink)
}

// audioPipeline codifica o som que chega por fd. O silêncio constante mantém o som correndo quando
// nenhum programa toca.
func audioPipeline(fd, rate, channels int) string {
	return fmt.Sprintf("audiomixer name=amix ! opusenc bitrate=128000 frame-size=20 audio-type=generic "+
		"! appsink name=%s emit-signals=true sync=false max-buffers=16 drop=false "+
		"fdsrc fd=%d do-timestamp=true blocksize=3840 "+
		"! rawaudioparse use-sink-caps=false format=pcm pcm-format=s16le sample-rate=%d num-channels=%d "+
		"! audioconvert ! audioresample ! audio/x-raw,rate=48000,channels=2 ! queue max-size-time=200000000 max-size-buffers=0 max-size-bytes=0 leaky=downstream ! amix. "+
		"audiotestsrc wave=silence is-live=true samplesperbuffer=960 ! audio/x-raw,rate=48000,channels=2 ! amix.",
		nameAudio, fd, rate, channels)
}

// restartReason diz por que a captura precisa recomeçar.
type restartReason string

const (
	restartNone    restartReason = ""
	restartResize  restartReason = "mudou de tamanho"
	restartTimeout restartReason = "sem quadros"
)

// capturePolicy decide quando a captura recomeça. Vem do Openlive, sourcePolicy.
//
//   - Mudou de tamanho: recomeça, porque o pipewiresrc negocia o tamanho novo e emperra.
//   - Sem quadros por frameTimeout: recomeça uma vez. Se continuar sem nada, a captura morreu.
//   - Os recomeços têm limite, para uma janela sendo arrastada não recomeçar sem parar.
type capturePolicy struct {
	frameTimeout time.Duration
	burst        int
	burstWindow  time.Duration

	mu        sync.Mutex
	w, h      int
	started   time.Time
	lastFrame time.Time
	frames    uint64
	restarts  []time.Time
	timedOut  bool
}

func newCapturePolicy(now time.Time) *capturePolicy {
	return &capturePolicy{frameTimeout: 10 * time.Second, burst: 6, burstWindow: 30 * time.Second, started: now}
}

func (p *capturePolicy) onCaps(w, h int) restartReason {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.w == 0 && p.h == 0 {
		p.w, p.h = w, h
		return restartNone
	}
	if w == p.w && h == p.h {
		return restartNone
	}
	return restartResize
}

func (p *capturePolicy) onFrame(now time.Time) {
	p.mu.Lock()
	p.lastFrame = now
	p.frames++
	p.timedOut = false
	p.mu.Unlock()
}

func (p *capturePolicy) count() uint64 {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.frames
}

func (p *capturePolicy) check(now time.Time) (restartReason, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	since := p.started
	if p.lastFrame.After(since) {
		since = p.lastFrame
	}
	if now.Sub(since) < p.frameTimeout {
		return restartNone, nil
	}
	if p.timedOut {
		return restartNone, ErrStalled
	}
	return restartTimeout, nil
}

// allow diz se cabe mais um recomeço, e o conta.
func (p *capturePolicy) allow(now time.Time, reason restartReason) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	kept := p.restarts[:0]
	for _, t := range p.restarts {
		if now.Sub(t) < p.burstWindow {
			kept = append(kept, t)
		}
	}
	p.restarts = kept
	if len(p.restarts) >= p.burst {
		return false
	}
	p.restarts = append(p.restarts, now)
	p.w, p.h = 0, 0
	p.started = now
	p.timedOut = reason == restartTimeout
	return true
}

// sourceEnded reconhece o erro do pipewiresrc quando a janela fecha.
func sourceEnded(text string) bool {
	t := strings.ToLower(text)
	return strings.Contains(t, "target not found") || strings.Contains(t, "stream error: unconnected") || strings.Contains(t, "node has been removed")
}
