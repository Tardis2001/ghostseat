// SPDX-License-Identifier: AGPL-3.0-only

package floating

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/wycktor-dev/ghostseat/motor/internal/compositor"
)

// script roda dentro do KWin, o único que pode mover janelas no Wayland. Recebe o processo do aplicativo e
// o pedido, e devolve um Result.
const script = `
const names = /discord|vesktop|vencord|legcord|armcord|equibop|webcord|goofcord|dorion/i;
const rect = (g) => ({x: Math.round(g.x), y: Math.round(g.y), w: Math.round(g.width), h: Math.round(g.height)});
function run(pid, want) {
  let me = null, anchor = null;
  // De cima para baixo: vale o Discord que a pessoa está vendo.
  for (const w of Array.from(workspace.stackingOrder).reverse()) {
    if (!w.normalWindow) continue;
    if (w.pid === pid) me = me || w;
    else if (!anchor && !w.minimized && names.test(w.resourceClass)) anchor = w;
  }
  if (!me) return {done: false};
  const was = rect(me.frameGeometry);
  const area = rect(anchor ? anchor.frameGeometry : workspace.clientArea(KWin.PlacementArea, me));
  if (want.on) {
    me.fullScreen = false;
    me.setMaximize(false, false);
    me.noBorder = true;
    me.keepAbove = true;
    me.onAllDesktops = true;
    // Nunca fora da tela: o Discord pode estar com o canto escondido.
    const free = rect(workspace.clientArea(KWin.PlacementArea, anchor || me));
    const x = Math.min(Math.max(area.x + area.w - want.w - want.dx, free.x), free.x + free.w - want.w);
    const y = Math.min(Math.max(area.y + want.dy, free.y), free.y + free.h - want.h);
    me.frameGeometry = {x: x, y: y, width: want.w, height: want.h};
  } else {
    me.keepAbove = false;
    me.onAllDesktops = false;
    me.noBorder = false;
    if (want.back) me.frameGeometry = {x: want.back.x, y: want.back.y, width: want.back.w, height: want.back.h};
  }
  return {done: true, found: !!anchor, anchor: area, was: was};
}
`

// Apply põe ou tira a janela do processo pid de cima das outras.
func Apply(ctx context.Context, pid int, r Request) (Result, error) {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	k, err := compositor.WatchKWinAs(ctx, "ghostseat-janelinha")
	if err != nil {
		return Result{}, errors.Join(ErrUnsupported, err)
	}
	defer k.Close()
	raw, err := k.Ask(script, "run", pid, r)
	if err != nil {
		return Result{}, err
	}
	var out Result
	return out, json.Unmarshal([]byte(raw), &out)
}
