package main

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

type testWriteCloser struct {
	bytes.Buffer
}

func (writer *testWriteCloser) Close() error { return nil }

func TestNativeInputUsesLineFrames(t *testing.T) {
	input := &testWriteCloser{}
	service := &GameService{
		nativeIn:   input,
		nativeMode: true,
		status:     GameStatus{Running: true},
	}
	if err := service.SendInput("y"); err != nil {
		t.Fatal(err)
	}
	if err := service.SendInput("猫"); err != nil {
		t.Fatal(err)
	}
	if got, want := input.String(), "1:y\n3:猫\n"; got != want {
		t.Fatalf("unexpected native input frames: got %q, want %q", got, want)
	}
}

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

func TestStopGameWaitsForExitCleanup(t *testing.T) {
	exitDone := make(chan struct{})
	service := &GameService{
		nativeMode: true,
		exitDone:   exitDone,
		status:     GameStatus{Running: true},
	}
	service.cancel = func() {
		go func() {
			time.Sleep(25 * time.Millisecond)
			service.mu.Lock()
			service.status.Running = false
			service.nativeMode = false
			service.exitDone = nil
			service.mu.Unlock()
			close(exitDone)
		}()
	}

	started := time.Now()
	if err := service.StopGame(); err != nil {
		t.Fatalf("stop game: %v", err)
	}
	if elapsed := time.Since(started); elapsed < 20*time.Millisecond {
		t.Fatalf("StopGame returned before exit cleanup: %v", elapsed)
	}
	if service.GetGameStatus().Running {
		t.Fatal("game still marked running after StopGame returned")
	}
}

func TestNativeGameCanRestartAfterStop(t *testing.T) {
	engine := nativeEngineExecutable()
	runtimeDirectory := managedGameDirectory()
	if engine == "" || !nativeRuntimeReady(runtimeDirectory) {
		t.Skip("structured engine build artifacts are not available")
	}
	executable := executableInDirectory(runtimeDirectory)
	if executable == "" {
		t.Skip("managed NetHack runtime is not available")
	}

	service := &GameService{
		configPath: filepath.Join(t.TempDir(), "game-config.json"),
		status:     defaultGameStatusForTest(),
		emitFn:     func(string, any) {},
	}
	config := GameConfig{
		Executable:       executable,
		WorkingDirectory: runtimeDirectory,
		PlayerName:       "RestartTest",
		Role:             "Wizard",
		Race:             "human",
		Gender:           "male",
		Alignment:        "neutral",
	}

	first, err := service.startNativeGame(config, engine)
	if err != nil {
		t.Fatalf("first start: %v", err)
	}
	if err := service.StopGame(); err != nil {
		t.Fatalf("first stop: %v", err)
	}
	second, err := service.startNativeGame(config, engine)
	if err != nil {
		t.Fatalf("restart: %v", err)
	}
	if first.PID == second.PID {
		t.Fatalf("restart reused process ID %d", first.PID)
	}
	if err := service.StopGame(); err != nil {
		t.Fatalf("second stop: %v", err)
	}
	if service.GetGameStatus().Running {
		t.Fatal("game still marked running after second stop")
	}
}

func TestNativePlayerNameUsesExplicitUser(t *testing.T) {
	if got := nativePlayerName(GameConfig{Arguments: "-X -uAda-Wizard-human-female-neutral"}); got != "Ada-Wizard-human-female-neutral" {
		t.Fatalf("unexpected native player name: %q", got)
	}
	if got := nativePlayerName(GameConfig{}); got != "Companion-Wizard-human-male-neutral" {
		t.Fatalf("unexpected default player name: %q", got)
	}
	profile := GameConfig{PlayerName: "Ada Lovelace", Role: "Archeologist", Race: "human", Gender: "female", Alignment: "lawful"}
	if got := nativePlayerName(profile); got != "Ada_Lovelace-Archeologist-human-female-lawful" {
		t.Fatalf("unexpected configured player name: %q", got)
	}
	if got := gameArguments(profile); len(got) != 1 || got[0] != "-uAda_Lovelace-Archeologist-human-female-lawful" {
		t.Fatalf("profile was not converted to a NetHack argument: %#v", got)
	}
	explicit := profile
	explicit.Arguments = "-X -uGrace-Rogue-human-female-chaotic"
	if got := gameArguments(explicit); len(got) != 2 || got[1] != "-uGrace-Rogue-human-female-chaotic" {
		t.Fatalf("explicit player argument was not preserved: %#v", got)
	}
	if hasNativePlayerSelection(GameConfig{}) {
		t.Fatal("empty native config should use NetHack's original player selection")
	}
	if !hasNativePlayerSelection(profile) {
		t.Fatal("configured native profile was not detected")
	}
	if !hasNativePlayerSelection(GameConfig{Arguments: "-X -uAda"}) {
		t.Fatal("explicit -u argument was not detected")
	}
}

func TestNativeRuntimeReady(t *testing.T) {
	directory := t.TempDir()
	dataFilename := "nhdat"
	if runtime.GOOS == "windows" {
		dataFilename = "nhdat500"
	}
	if err := os.WriteFile(filepath.Join(directory, dataFilename), []byte("data"), 0o644); err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS == "windows" {
		for _, name := range []string{"sysconf.template", "nethackrc.template", "symbols.template"} {
			if err := os.WriteFile(filepath.Join(directory, name), []byte("template"), 0o644); err != nil {
				t.Fatal(err)
			}
		}
	} else if err := os.WriteFile(filepath.Join(directory, "sysconf"), []byte("config"), 0o644); err != nil {
		t.Fatal(err)
	}
	if !nativeRuntimeReady(directory) {
		t.Fatal("complete native runtime was rejected")
	}
}

func TestNetHackDataFileExists(t *testing.T) {
	directory := t.TempDir()
	if err := os.WriteFile(filepath.Join(directory, "nhdat.backup"), []byte("invalid"), 0o644); err != nil {
		t.Fatal(err)
	}
	if nethackDataFileExists(directory) {
		t.Fatal("backup file was accepted as NetHack data")
	}
	if err := os.WriteFile(filepath.Join(directory, "NHDAT500"), []byte("data"), 0o644); err != nil {
		t.Fatal(err)
	}
	if !nethackDataFileExists(directory) {
		t.Fatal("versioned Windows data file was rejected")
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

func TestLocateImportDirectoryAcceptsVersionedDataFile(t *testing.T) {
	directory := t.TempDir()
	if err := os.WriteFile(filepath.Join(directory, executableFilename()), []byte("game"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, "nhdat500"), []byte("data"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, _, err := locateImportDirectory(directory); err != nil {
		t.Fatalf("versioned runtime was rejected: %v", err)
	}
}

func defaultGameStatusForTest() GameStatus {
	return GameStatus{ExitCode: -1, Message: "尚未启动游戏"}
}
