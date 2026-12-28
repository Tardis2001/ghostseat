// SPDX-License-Identifier: AGPL-3.0-only

package compositor

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/godbus/dbus/v5"
)

// Answered receives the answer of Ask.
func (w kwinWatch) Answered(raw string) *dbus.Error {
	select {
	case w.k.answers <- raw:
	default:
	}
	return nil
}

// Ask runs source in KWin once, calls its function fn with the arguments in JSON and returns whatever it
// answers, also in JSON.
func (k *KWin) Ask(source, fn string, args ...any) (string, error) {
	raw, release, err := k.Hold(source, fn, args...)
	if err == nil {
		release()
	}
	return raw, err
}

// Hold is Ask with the script still running after the answer, for one that follows something. release ends it.
func (k *KWin) Hold(source, fn string, args ...any) (raw string, release func(), err error) {
	list := make([]string, len(args))
	for i, a := range args {
		b, err := json.Marshal(a)
		if err != nil {
			return "", nil, err
		}
		list[i] = string(b)
	}
	f, err := os.CreateTemp("", "ghostseat-kwin-*.js")
	if err != nil {
		return "", nil, err
	}
	defer func() { _ = os.Remove(f.Name()) }()
	_, err = fmt.Fprintf(f, "%s\ncallDBus(%q, %q, %q, \"Answered\", JSON.stringify(%s(%s)));\n", source, k.conn.Names()[0], string(watchPath), watchIface, fn, strings.Join(list, ", "))
	if err := errors.Join(err, f.Close()); err != nil {
		return "", nil, err
	}
	name := k.plugin + "-ask"
	scripting := k.conn.Object(kwinDest, "/Scripting")
	_ = scripting.Call(kwinScripting+".unloadScript", 0, name).Err
	var id int32
	if err := scripting.Call(kwinScripting+".loadScript", 0, f.Name(), name).Store(&id); err != nil || id < 0 {
		return "", nil, fmt.Errorf("kwin: load the script (%d): %w", id, err)
	}
	release = func() { _ = scripting.Call(kwinScripting+".unloadScript", 0, name).Err }
	if err := k.runScript(id); err != nil {
		release()
		return "", nil, err
	}
	select {
	case raw := <-k.answers:
		return raw, release, nil
	case <-time.After(answerTimeout):
		return "", nil, errors.New("kwin: the script did not answer")
	}
}
