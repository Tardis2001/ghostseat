// SPDX-License-Identifier: AGPL-3.0-only

package audio

// Proc é o que interessa de um processo para saber de que programa é um som.
type Proc struct {
	PID, Parent int
	// Comm é o nome curto que o sistema guarda; Exe, o nome do arquivo executado.
	Comm, Exe string
	Args      []string
	// Unit é o nome que o sistema deu ao programa ao abrir ("app-discord-123.scope"). Traz o nome
	// do Flatpak quando há um.
	// No Windows é o caminho do executável: pega um Discord com o arquivo renomeado.
	Unit string
	// Started é quando o processo começou, na contagem do sistema. Zero: não se sabe.
	Started int64
}

// Procs consulta os processos do sistema. Os testes usam uma lista falsa.
type Procs interface {
	Get(pid int) (Proc, bool)
	All() []Proc
}

// lineage é o processo seguido dos pais dele, até o começo.
func lineage(ps Procs, pid int) []Proc {
	var out []Proc
	for range 64 {
		if pid <= 1 {
			break
		}
		p, ok := ps.Get(pid)
		if !ok {
			break
		}
		// O número de um pai que já fechou pode ter ido para outro programa, mais novo que o filho.
		if n := len(out); n > 0 && p.Started > 0 && out[n-1].Started > 0 && p.Started > out[n-1].Started {
			break
		}
		out = append(out, p)
		pid = p.Parent
	}
	return out
}

func descends(ps Procs, pid, ancestor int) bool {
	if ancestor <= 1 {
		return false
	}
	for _, p := range lineage(ps, pid) {
		if p.PID == ancestor {
			return true
		}
	}
	return false
}
