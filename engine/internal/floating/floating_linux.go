// SPDX-License-Identifier: AGPL-3.0-only

package floating

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/wycktor-dev/ghostseat/engine/internal/compositor"
)

// script runs inside KWin, the only one that can move windows on Wayland. It gets the app's process and the
// request, and returns a Result.
const script = `
const names = /discord|vesktop|vencord|legcord|armcord|equibop|webcord|goofcord|dorion/i;
const rect = (g) => ({x: Math.round(g.x), y: Math.round(g.y), w: Math.round(g.width), h: Math.round(g.height)});
function run(pid, want) {
  let me = null, anchor = null;
  // From top to bottom: the Discord the person is seeing counts.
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
    // Never off the screen: the Discord corner may be hidden.
    const free = rect(workspace.clientArea(KWin.PlacementArea, anchor || me));
    const x = Math.min(Math.max(area.x + area.w - want.w - want.dx, free.x), free.x + free.w - want.w);
    const y = Math.min(Math.max(area.y + want.dy, free.y), free.y + free.h - want.h);
    me.frameGeometry = {x: x, y: y, width: want.w, height: want.h};
  } else {
    me.keepAbove = false;
    me.onAllDesktops = false;
    me.noBorder = false;
    if (want.back) {
      const b = want.back;
      // KWin ignores a place it already asked for, even if the window ended up somewhere else.
      if (was.x !== b.x || was.y !== b.y || was.w !== b.w || was.h !== b.h) me.frameGeometry = {x: b.x + 1, y: b.y + 1, width: b.w, height: b.h};
      me.frameGeometry = {x: b.x, y: b.y, width: b.w, height: b.h};
    }
  }
  return {done: true, found: !!anchor, anchor: area, was: was};
}
`

// dragScript makes the app's window follow the mouse. The person is holding the strip at the top, and an app cannot move
// itself on Wayland.
const dragScript = `
function run(pid) {
  const me = Array.from(workspace.stackingOrder).reverse().find((w) => w.normalWindow && w.pid === pid);
  if (!me) return false;
  const from = {x: workspace.cursorPos.x, y: workspace.cursorPos.y};
  const at = {x: me.frameGeometry.x, y: me.frameGeometry.y};
  workspace.cursorPosChanged.connect(() => {
    const g = me.frameGeometry;
    me.frameGeometry = {x: at.x + workspace.cursorPos.x - from.x, y: at.y + workspace.cursorPos.y - from.y, width: g.width, height: g.height};
  });
  return true;
}
`

// Drag keeps the window following the mouse until ctx ends.
func Drag(ctx context.Context, pid int) error {
	k, err := compositor.WatchKWinAs(ctx, "ghostseat-drag")
	if err != nil {
		return errors.Join(ErrUnsupported, err)
	}
	defer k.Close()
	raw, release, err := k.Hold(dragScript, "run", pid)
	if err != nil {
		return err
	}
	defer release()
	if raw != "true" {
		return ErrUnsupported
	}
	<-ctx.Done()
	return nil
}

// Apply puts the window of the process pid on top of the others, or takes it away from there.
func Apply(ctx context.Context, pid int, r Request) (Result, error) {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	k, err := compositor.WatchKWinAs(ctx, "ghostseat-floating")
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
