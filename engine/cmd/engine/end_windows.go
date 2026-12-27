// SPDX-License-Identifier: AGPL-3.0-only

package main

import "golang.org/x/sys/windows"

// end closes the engine at once. The ordinary exit first tells every loaded library, and a graphics driver or a
// GStreamer plugin that is still busy can hold it there forever, with the app already gone.
func end() {
	_ = windows.TerminateProcess(windows.CurrentProcess(), 0)
}
