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

// Answered recebe a resposta de Ask.
func (w kwinWatch) Answered(raw string) *dbus.Error {
	select {
	case w.k.answers <- raw:
	default:
	}
	return nil
}

// Ask roda source no KWin uma vez, chama a função fn dele com os argumentos em JSON e devolve o que ela
// responder, também em JSON.
func (k *KWin) Ask(source, fn string, args ...any) (string, error) {
	list := make([]string, len(args))
	for i, a := range args {
		b, err := json.Marshal(a)
		if err != nil {
			return "", err
		}
		list[i] = string(b)
	}
	f, err := os.CreateTemp("", "ghostseat-kwin-*.js")
	if err != nil {
		return "", err
	}
	defer func() { _ = os.Remove(f.Name()) }()
	_, err = fmt.Fprintf(f, "%s\ncallDBus(%q, %q, %q, \"Answered\", JSON.stringify(%s(%s)));\n", source, k.conn.Names()[0], string(watchPath), watchIface, fn, strings.Join(list, ", "))
	if err := errors.Join(err, f.Close()); err != nil {
		return "", err
	}
	name := k.plugin + "-pergunta"
	scripting := k.conn.Object(kwinDest, "/Scripting")
	_ = scripting.Call(kwinScripting+".unloadScript", 0, name).Err
	var id int32
	if err := scripting.Call(kwinScripting+".loadScript", 0, f.Name(), name).Store(&id); err != nil || id < 0 {
		return "", fmt.Errorf("kwin: carregar o script (%d): %w", id, err)
	}
	defer func() { _ = scripting.Call(kwinScripting+".unloadScript", 0, name).Err }()
	if err := k.runScript(id); err != nil {
		return "", err
	}
	select {
	case raw := <-k.answers:
		return raw, nil
	case <-time.After(answerTimeout):
		return "", errors.New("kwin: o script não respondeu")
	}
}
