// SPDX-License-Identifier: AGPL-3.0-only

//go:build !linux && !windows

package floating

import "context"

// Apply does nothing here.
func Apply(context.Context, int, Request) (Result, error) { return Result{}, ErrUnsupported }

// Drag does nothing here: the window has a title bar.
func Drag(context.Context, int) error { return ErrUnsupported }
