// SPDX-License-Identifier: AGPL-3.0-only

package parent

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestInSandbox(t *testing.T) {
	dir := t.TempDir()
	add := func(pid, parent int, ns string) {
		d := filepath.Join(dir, fmt.Sprint(pid))
		if err := os.Mkdir(d, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(d, "status"), fmt.Appendf(nil, "Name:\tx\nPPid:\t%d\nNSpid:\t%s\n", parent, ns), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	add(100, 1, "100")
	add(200, 100, "200\t1")
	add(205, 200, "205\t4") // The app.
	add(300, 100, "300\t1")
	add(305, 300, "305\t4") // The same number in another sandbox.
	info := filepath.Join(dir, "info.json")
	if err := os.WriteFile(info, []byte(`{"child-pid": 200}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := inSandbox(dir, info, "4"); got != 205 {
		t.Errorf("got %d, want 205", got)
	}
	if got := inSandbox(dir, info, "9"); got != 0 {
		t.Errorf("unknown number: got %d", got)
	}
	if got := inSandbox(dir, filepath.Join(dir, "missing"), "4"); got != 0 {
		t.Errorf("no sandbox info: got %d", got)
	}
}
