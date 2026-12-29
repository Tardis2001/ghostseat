// SPDX-License-Identifier: AGPL-3.0-only

//go:build !linux && !windows

package covered

import "context"

func watch(context.Context, int, func(bool)) error { return ErrUnsupported }
