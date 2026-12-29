// SPDX-License-Identifier: AGPL-3.0-only

package covered

import (
	"context"
	"errors"
	"time"

	"github.com/wycktor-dev/ghostseat/engine/internal/compositor"
)

// script runs inside KWin, the only one that knows where the windows are on Wayland. It answers at the start and at every
// change.
const script = `
let slack = 0, me = null, gone = null, said = null, tell = () => {};
const hides = (a, b, slack) => a.x <= b.x + slack && a.y <= b.y + slack && a.x + a.width >= b.x + b.width - slack && a.y + a.height >= b.y + b.height - slack;
function covered() {
  if (!me || me.minimized) return false;
  let above = false;
  for (const w of workspace.stackingOrder) {
    if (w === me) above = true;
    else if (above && w !== gone && !w.deleted && w.normalWindow && !w.minimized && w.opacity === 1 && hides(w.frameGeometry, me.frameGeometry, slack)
      && (w.onAllDesktops || w.desktops.includes(workspace.currentDesktop))) return true;
  }
  return false;
}
function look() {
  const now = covered();
  if (now !== said) tell(said = now);
}
function follow(w) {
  if (!w.normalWindow) return;
  w.frameGeometryChanged.connect(look);
  w.minimizedChanged.connect(look);
}
function run(pid, forgiven) {
  slack = forgiven;
  me = Array.from(workspace.stackingOrder).reverse().find((w) => w.normalWindow && w.pid === pid) || null;
  workspace.windowList().forEach(follow);
  workspace.windowAdded.connect((w) => (follow(w), look()));
  workspace.windowRemoved.connect((w) => {
    gone = w; // KWin still counts it here.
    if (w === me) me = null;
    look();
  });
  workspace.windowActivated.connect(look);
  workspace.currentDesktopChanged.connect(look);
  tell = (v) => answer(v);
  said = covered();
  return said;
}
`

func watch(ctx context.Context, pid int, tell func(bool)) error {
	k, err := compositor.WatchKWinAs(ctx, "ghostseat-covered")
	if err != nil {
		return errors.Join(ErrUnsupported, err)
	}
	defer k.Close()
	raw, release, err := k.Follow(script, "run", pid, slack)
	if err != nil {
		return err
	}
	defer release()
	said := false
	for {
		if now := raw == "true"; now != said {
			// Going by another window does not count.
			if now {
				select {
				case <-ctx.Done():
					return nil
				case raw = <-k.Answers():
					continue
				case <-time.After(time.Second):
				}
			}
			said = now
			tell(now)
		}
		select {
		case <-ctx.Done():
			return nil
		case raw = <-k.Answers():
		}
	}
}
