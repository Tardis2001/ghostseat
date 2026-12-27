// SPDX-License-Identifier: AGPL-3.0-only

//go:build !linux && !windows

package floating

import "context"

// Apply não faz nada aqui.
func Apply(context.Context, int, Request) (Result, error) { return Result{}, ErrUnsupported }
