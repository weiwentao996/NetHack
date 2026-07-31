//go:build windows

package main

import (
	"syscall"

	"golang.org/x/sys/windows"
)

// hideConsoleWindow prevents a console child process (the native engine or a
// PTY-launched NetHack) from flashing a black console window when it is
// started from the GUI client. Pipes and pseudo-consoles keep working.
func hideConsoleWindow(attr *syscall.SysProcAttr) *syscall.SysProcAttr {
	if attr == nil {
		attr = &syscall.SysProcAttr{}
	}
	attr.CreationFlags |= windows.CREATE_NO_WINDOW
	return attr
}
