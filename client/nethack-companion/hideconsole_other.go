//go:build !windows

package main

import "syscall"

// hideConsoleWindow is a no-op on Unix: GUI launchers never attach a console
// to children, and the PTY already owns the terminal.
func hideConsoleWindow(attr *syscall.SysProcAttr) *syscall.SysProcAttr {
	return attr
}
