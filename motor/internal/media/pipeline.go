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
	nameMixer  = "mix"
	nameSource = "capsrc"
	nameSink   = "capsink"
	nameAudio  = "audio"
)

// mixerWait é a espera extra por um quadro atrasado. Com zero, um quadro um pouco atrasado viraria
// um quadro preto.
const mixerWait = 20 * time.Millisecond

// path é por onde a imagem passa até o codificador.
type path string

const (
	// pathGL e pathD3D mantêm a imagem na placa, no Linux e no Windows.
	pathGL  path = "opengl"
	pathD3D path = "d3d11"
	// pathCPU é a reserva: funciona em qualquer lugar, mas 1080p60 não se sustenta.
	pathCPU path = "processador"
)

// needs são os elementos de que cada caminho depende.
func (p path) needs(e Encoder) []string {
	switch p {
	case pathGL:
		n := []string{"glupload", "glcolorconvert", "glcolorscale", "glvideomixer", "gldownload"}
		if e == EncoderNVENC {
			return append(n, "cudaupload")
		}
		if e.va() {
			return append(n, "vapostproc")
		}
		return n
	case pathD3D:
		return []string{"d3d11compositor", "d3d11convert", "d3d11testsrc", "d3d11download"}
	}
	return []string{"compositor", "videoscale", "videoconvert"}
}

// attempt é um jeito de codificar.
type attempt struct {
	enc  Encoder
	path path
}

// attempts lista os jeitos possíveis aqui, do melhor para a última reserva: primeiro todos os
// codificadores com a imagem na placa, depois pelo processador.
func attempts(encoders []Encoder, gpu path, has func(string) bool) []attempt {
	var out []attempt
	for _, p := range []path{gpu, pathCPU} {
		for _, e := range encoders {
			ok := true
			for _, n := range p.needs(e) {
				ok = ok && has(n)
			}
			if ok {
				out = append(out, attempt{e, p})
			}
		}
	}
	return out
}

// Tier separa as duas versões do vídeo: a escolhida pela pessoa, e uma leve para quem tem internet
// lenta ou está vendo em miniatura. A leve só é feita quando alguém precisa dela.
type Tier int

const (
	Main Tier = iota
	Low
	tiers
)

func (t Tier) String() string  { return [...]string{"principal", "leve"}[t] }
func (t Tier) valve() string   { return [...]string{"valve0", "valve1"}[t] }
func (t Tier) encoder() string { return [...]string{"enc0", "enc1"}[t] }
func (t Tier) sink() string    { return [...]string{"video0", "video1"}[t] }

// lowOf é a versão leve de uma qualidade: 480 linhas a 30 quadros, na mesma proporção.
func lowOf(l Layer) Layer {
	q := Qualities["480p30"]
	q.FPS = min(q.FPS, l.FPS)
	q.Kbps = min(q.Kbps, l.Kbps)
	return q.Fit(l.Width, l.Height)
}

// encodePipeline é a parte que codifica. Ela não para enquanto a transmissão existir: a captura
// entra por uma ponte (proxysrc) e pode ser trocada no meio, por exemplo quando a janela muda de
// tamanho. A entrada preta do misturador garante quadros mesmo sem captura, e é a borda de quem não
// tem a mesma proporção.
//
// Na AMD do Linux, a placa já entrega a imagem em NV12, o formato do codificador. Dois motivos: é
// menos da metade dos dados, e o vapostproc troca as cores de uma imagem RGBA (medido com Mesa 26.3 e
// GStreamer 1.28; docs/verificacoes.md).
func encodePipeline(a attempt, layers [tiers]Layer) (string, error) {
	top := layers[Main]
	bridge := fmt.Sprintf("proxysrc name=%s ! queue name=capq max-size-buffers=1 max-size-bytes=0 max-size-time=100000000 leaky=downstream", nameSource)
	mixer := fmt.Sprintf("name=%s background=black latency=%d start-time-selection=first sink_0::width=%d sink_0::height=%d sink_0::zorder=0",
		nameMixer, mixerWait.Nanoseconds(), top.Width, top.Height)
	size := fmt.Sprintf("width=%d,height=%d,framerate=%d/1,pixel-aspect-ratio=1/1", top.Width, top.Height, top.FPS)
	black := fmt.Sprintf("width=16,height=16,framerate=%d/1 ! queue name=bgq max-size-buffers=1 leaky=downstream ! %s.sink_0", top.FPS, nameMixer)

	var b strings.Builder
	switch a.path {
	case pathGL:
		fmt.Fprintf(&b, "glvideomixer %s ! video/x-raw(memory:GLMemory),format=RGBA,%s ! tee name=t "+
			"gltestsrc is-live=true pattern=black ! video/x-raw(memory:GLMemory),format=RGBA,%s "+
			"%s ! glupload ! glcolorconvert ! video/x-raw(memory:GLMemory),format=RGBA ! %s.sink_1 ", mixer, size, black, bridge, nameMixer)
	case pathD3D:
		fmt.Fprintf(&b, "d3d11compositor %s ! video/x-raw(memory:D3D11Memory),format=BGRA,%s ! tee name=t "+
			"d3d11testsrc is-live=true pattern=black ! video/x-raw(memory:D3D11Memory),format=BGRA,%s "+
			"%s ! d3d11upload ! d3d11convert ! video/x-raw(memory:D3D11Memory),format=BGRA ! %s.sink_1 ", mixer, size, black, bridge, nameMixer)
	default:
		fmt.Fprintf(&b, "compositor %s ! video/x-raw,format=I420,%s ! tee name=t "+
			"videotestsrc is-live=true pattern=black ! video/x-raw,%s "+
			"%s ! videoconvert ! %s.sink_1 ", mixer, size, black, bridge, nameMixer)
	}
	for t := range tiers {
		l := layers[t]
		enc, err := encoderElement(a.enc, l, t.encoder())
		if err != nil {
			return "", err
		}
		// A válvula fechada não deixa nem a conversão acontecer: uma versão que ninguém vê não custa.
		fmt.Fprintf(&b, "t. ! queue max-size-buffers=2 leaky=downstream ! valve name=%s drop=%t ! %s ! %s "+
			"! h264parse config-interval=-1 ! video/x-h264,stream-format=byte-stream,alignment=au "+
			"! appsink name=%s emit-signals=true sync=false async=false max-buffers=4 drop=false ",
			t.valve(), t != Main, prepare(a, l, l.FPS != top.FPS), enc, t.sink())
	}
	return strings.TrimSpace(b.String()), nil
}

// prepare leva a imagem do misturador ao tamanho, ao ritmo e ao formato do codificador.
func prepare(a attempt, l Layer, slower bool) string {
	rate := func(mem string) string {
		if !slower {
			return ""
		}
		return fmt.Sprintf("videorate drop-only=true ! video/x-raw%s,framerate=%d/1 ! ", mem, l.FPS)
	}
	size := fmt.Sprintf("width=%d,height=%d", l.Width, l.Height)
	switch a.path {
	case pathGL:
		const gl = "(memory:GLMemory)"
		scale := rate(gl) + "glcolorscale ! video/x-raw" + gl + "," + size + " ! "
		switch {
		case a.enc == EncoderNVENC:
			return scale + "cudaupload ! video/x-raw(memory:CUDAMemory)"
		case a.enc.va():
			return scale + "glcolorconvert ! video/x-raw" + gl + ",format=NV12 ! gldownload ! vapostproc ! video/x-raw(memory:VAMemory),format=NV12"
		}
		return scale + "glcolorconvert ! video/x-raw" + gl + ",format=I420 ! gldownload"
	case pathD3D:
		const d3d = "(memory:D3D11Memory)"
		out := rate(d3d) + "d3d11convert ! video/x-raw" + d3d + ",format=NV12," + size
		if !a.enc.Hardware() {
			return out + " ! d3d11download ! videoconvert ! video/x-raw,format=I420"
		}
		return out
	}
	format := "I420"
	if a.enc.Hardware() {
		format = "NV12"
	}
	return rate("") + "videoscale ! videoconvert ! video/x-raw,format=" + format + "," + size
}

// audioPipeline codifica o som que chega por src. O silêncio constante mantém o som correndo quando
// nenhum programa toca.
func audioPipeline(src string) string {
	return fmt.Sprintf("audiomixer name=amix ! opusenc bitrate=128000 frame-size=20 audio-type=generic "+
		"! appsink name=%s emit-signals=true sync=false max-buffers=16 drop=false "+
		"%s ! audioconvert ! audioresample ! audio/x-raw,rate=48000,channels=2 ! queue max-size-time=200000000 max-size-buffers=0 max-size-bytes=0 leaky=downstream ! amix. "+
		"audiotestsrc wave=silence is-live=true samplesperbuffer=960 ! audio/x-raw,rate=48000,channels=2 ! amix.",
		nameAudio, src)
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
