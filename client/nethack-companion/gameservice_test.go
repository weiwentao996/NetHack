package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestGameServiceHelperProcess(t *testing.T) {
	if os.Getenv("NETHACK_GAME_SERVICE_HELPER") != "1" {
		return
	}
	fmt.Print("\x1b[32mbridge-ready\x1b[0m\r\n")
	os.Exit(0)
}

func TestGameServiceRunsProcessThroughPTY(t *testing.T) {
	t.Setenv("NETHACK_GAME_SERVICE_HELPER", "1")
	executable, err := os.Executable()
	if err != nil {
		t.Fatalf("locate test executable: %v", err)
	}

	type emittedEvent struct {
		name string
		data any
	}
	events := make(chan emittedEvent, 16)
	service := &GameService{
		configPath: filepath.Join(t.TempDir(), "game-config.json"),
		status:     defaultGameStatusForTest(),
		emitFn: func(name string, data any) {
			events <- emittedEvent{name: name, data: data}
		},
	}
	config := GameConfig{
		Executable:       executable,
		Arguments:        "-test.run=TestGameServiceHelperProcess",
		WorkingDirectory: filepath.Dir(executable),
	}

	started, err := service.StartGame(config, 80, 25)
	if err != nil {
		t.Fatalf("start helper process: %v", err)
	}
	if !started.Running || started.PID <= 0 {
		t.Fatalf("unexpected start status: %#v", started)
	}

	deadline := time.After(5 * time.Second)
	var output strings.Builder
	exited := false
	for !exited || !strings.Contains(output.String(), "bridge-ready") {
		select {
		case event := <-events:
			switch event.name {
			case gameOutputEvent:
				if chunk, ok := event.data.(string); ok {
					output.WriteString(chunk)
				}
			case gameStatusEvent:
				if status, ok := event.data.(GameStatus); ok && !status.Running && status.StartedAt.After(time.Time{}) {
					exited = true
				}
			}
		case <-deadline:
			t.Fatalf("timed out waiting for PTY process; output=%q status=%#v", output.String(), service.GetGameStatus())
		}
	}

	if status := service.GetGameStatus(); status.Running {
		t.Fatalf("process should have exited: %#v", status)
	}
	if _, err := os.Stat(service.configPath); err != nil {
		t.Fatalf("game config was not persisted: %v", err)
	}
}

func TestResolveExecutableRejectsDirectory(t *testing.T) {
	if _, err := resolveExecutable(t.TempDir()); err == nil {
		t.Fatal("expected a directory to be rejected as an executable")
	}
}

func TestNativeResizeNeverTouchesGameCore(t *testing.T) {
	service := &GameService{nativeMode: true, status: GameStatus{Running: true}}
	if err := service.ResizeGame(1, 1); err != nil {
		t.Fatalf("native resize should be a no-op: %v", err)
	}
}

func TestNativePlayerNameUsesExplicitUser(t *testing.T) {
	if got := nativePlayerName("-X -uAda-Wizard-human-female-neutral"); got != "Ada-Wizard-human-female-neutral" {
		t.Fatalf("unexpected native player name: %q", got)
	}
	if got := nativePlayerName(""); got != "Companion-Wizard-human-male-neutral" {
		t.Fatalf("unexpected default player name: %q", got)
	}
}

func TestImportGameDirectoryCopiesRuntimeAndPreservesSaves(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "installed", "nethackdir")
	target := filepath.Join(root, "client", "game", "test-platform", "nethackdir")
	if err := os.MkdirAll(filepath.Join(source, "save"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, executableFilename()), []byte("game"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "nhdat"), []byte("data"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "sysconf"), []byte("new config"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "save", "player.sav"), []byte("source save"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(target, "save"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(target, "save", "player.sav"), []byte("existing save"), 0o600); err != nil {
		t.Fatal(err)
	}

	config, err := importGameDirectoryTo(source, GameConfig{Arguments: "-u player"}, target)
	if err != nil {
		t.Fatalf("import runtime: %v", err)
	}
	if config.Executable != filepath.Join(target, executableFilename()) {
		t.Fatalf("unexpected executable: %q", config.Executable)
	}
	if config.WorkingDirectory != target || config.Arguments != "-u player" {
		t.Fatalf("unexpected config: %#v", config)
	}
	if body, err := os.ReadFile(filepath.Join(target, "nhdat")); err != nil || string(body) != "data" {
		t.Fatalf("runtime data was not copied: body=%q err=%v", body, err)
	}
	if body, err := os.ReadFile(filepath.Join(target, "save", "player.sav")); err != nil || string(body) != "existing save" {
		t.Fatalf("existing save was not preserved: body=%q err=%v", body, err)
	}
}

func TestLocateImportDirectoryRequiresCompleteRuntime(t *testing.T) {
	directory := t.TempDir()
	if err := os.WriteFile(filepath.Join(directory, executableFilename()), []byte("game"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, _, err := locateImportDirectory(directory); err == nil || !strings.Contains(err.Error(), "nhdat") {
		t.Fatalf("expected missing nhdat error, got %v", err)
	}
}

func defaultGameStatusForTest() GameStatus {
	return GameStatus{ExitCode: -1, Message: "尚未启动游戏"}
}
