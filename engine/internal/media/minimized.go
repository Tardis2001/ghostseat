// SPDX-License-Identifier: AGPL-3.0-only

package media

// Minimized is a window that is minimised. The list of the app leaves these out, and an old game in full screen minimises
// itself as soon as the person goes to the app to pick it.
type Minimized struct {
	Window uint64 `json:"window"`
	Title  string `json:"title"`
}
