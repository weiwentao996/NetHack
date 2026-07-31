package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	ptylib "github.com/aymanbagabas/go-pty"
	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	gameOutputEvent = "game:output"
	gameStatusEvent = "game:status"
	gameNativeEvent = "game:native-event"
)

type GameConfig struct {
	Executable       string `json:"executable"`
	Arguments        string `json:"arguments"`
	WorkingDirectory string `json:"workingDirectory"`
	PlayerName       string `json:"playerName"`
	Role             string `json:"role"`
	Race             string `json:"race"`
	Gender           string `json:"gender"`
	Alignment        string `json:"alignment"`
}

type GameStatus struct {
	Running    bool      `json:"running"`
	PID        int       `json:"pid"`
	Executable string    `json:"executable"`
	StartedAt  time.Time `json:"startedAt"`
	ExitCode   int       `json:"exitCode"`
	Message    string    `json:"message"`
}

type GameCandidate struct {
	Path             string `json:"path"`
	WorkingDirectory string `json:"workingDirectory"`
	Source           string `json:"source"`
}

type GameDiscovery struct {
	Candidates       []GameCandidate `json:"candidates"`
	SourceRoot       string          `json:"sourceRoot"`
	ManagedDirectory string          `json:"managedDirectory"`
	BuildRequired    bool            `json:"buildRequired"`
	Message          string          `json:"message"`
}

type GameService struct {
	mu            sync.RWMutex
	nativeInputMu sync.Mutex
	config        GameConfig
	configPath    string
	terminal      ptylib.Pty
	command       *ptylib.Cmd
	nativeCmd     *exec.Cmd
	nativeIn      io.WriteCloser
	nativeMode    bool
	cancel        context.CancelFunc
	exitDone      chan struct{}
	status        GameStatus
	generation    uint64
	emitFn        func(string, any)
}

func init() {
	application.RegisterEvent[string](gameOutputEvent)
	application.RegisterEvent[string](gameNativeEvent)
	application.RegisterEvent[GameStatus](gameStatusEvent)
}

func NewGameService() (*GameService, error) {
	configDir, err := os.UserConfigDir()
	if err != nil {
		return nil, fmt.Errorf("locate user config directory: %w", err)
	}
	service := &GameService{
		configPath: filepath.Join(configDir, "nethack-companion", "game-config.json"),
		status: GameStatus{
			ExitCode: -1,
			Message:  "尚未启动游戏",
		},
	}
	if err := service.loadConfig(); err != nil {
		return nil, err
	}
	// Packaged apps carry a read-only pristine runtime. On first launch copy it
	// to the per-user managed directory so save files remain writable.
	_ = ensureBundledGameInstalled()
	discovery := discoverGameExecutables(service.config.Executable)
	if len(discovery.Candidates) > 0 {
		_, configuredErr := resolveExecutable(service.config.Executable)
		preferred := discovery.Candidates[0]
		if service.config.Executable == "" || configuredErr != nil || preferred.Source == "客户端内置游戏" {
			service.config.Executable = preferred.Path
			service.config.WorkingDirectory = preferred.WorkingDirectory
		}
	}
	return service, nil
}

func (s *GameService) GetGameConfig() GameConfig {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.config
}

func (s *GameService) SaveGameConfig(input GameConfig) (GameConfig, error) {
	input = normaliseGameConfig(input)
	if input.Executable != "" {
		resolved, err := resolveExecutable(input.Executable)
		if err != nil {
			return GameConfig{}, err
		}
		input.Executable = resolved
	}
	if input.WorkingDirectory != "" {
		info, err := os.Stat(input.WorkingDirectory)
		if err != nil || !info.IsDir() {
			return GameConfig{}, errors.New("游戏工作目录不存在")
		}
	}
	if err := writeJSONFile(s.configPath, input); err != nil {
		return GameConfig{}, err
	}
	s.mu.Lock()
	s.config = input
	s.mu.Unlock()
	return input, nil
}

func (s *GameService) ChooseExecutable() (string, error) {
	app := application.Get()
	if app == nil {
		return "", errors.New("文件选择器仅在桌面客户端中可用")
	}
	dialog := app.Dialog.OpenFileWithOptions(&application.OpenFileDialogOptions{
		Title:                "选择 NetHack 可执行程序",
		Message:              "客户端将通过独立终端进程运行它，不会修改游戏文件。",
		ButtonText:           "选择",
		CanChooseFiles:       true,
		CanChooseDirectories: false,
		AllowsOtherFileTypes: true,
	})
	selected, err := dialog.PromptForSingleSelection()
	if err != nil {
		return "", err
	}
	if selected == "" {
		return "", nil
	}
	return resolveExecutable(selected)
}

func (s *GameService) DetectExecutable() (string, error) {
	discovery := s.DiscoverExecutables()
	if len(discovery.Candidates) == 0 {
		return "", errors.New(discovery.Message)
	}
	return discovery.Candidates[0].Path, nil
}

func (s *GameService) DiscoverExecutables() GameDiscovery {
	s.mu.RLock()
	stored := s.config.Executable
	s.mu.RUnlock()
	return discoverGameExecutables(stored)
}

func (s *GameService) GetGameStatus() GameStatus {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.status
}

func (s *GameService) StartGame(input GameConfig, columns, rows int) (GameStatus, error) {
	s.mu.RLock()
	currentConfig := s.config
	alreadyRunning := s.status.Running
	s.mu.RUnlock()
	if alreadyRunning {
		return GameStatus{}, errors.New("NetHack 已在运行")
	}

	input = mergeGameConfig(input, currentConfig)
	resolved, err := resolveExecutable(input.Executable)
	if err != nil {
		return GameStatus{}, err
	}
	input.Executable = resolved
	if input.WorkingDirectory == "" {
		input.WorkingDirectory = filepath.Dir(resolved)
	}
	if info, err := os.Stat(input.WorkingDirectory); err != nil || !info.IsDir() {
		return GameStatus{}, errors.New("游戏工作目录不存在")
	}
	if engine := nativeEngineExecutable(); engine != "" && nativeRuntimeReady(input.WorkingDirectory) {
		return s.startNativeGame(input, engine)
	}
	if columns < 80 {
		columns = 80
	}
	if rows < 24 {
		rows = 24
	}

	terminal, err := ptylib.New()
	if err != nil {
		return GameStatus{}, fmt.Errorf("创建跨平台终端失败：%w", err)
	}
	if err := terminal.Resize(columns, rows); err != nil {
		_ = terminal.Close()
		return GameStatus{}, fmt.Errorf("设置终端尺寸失败：%w", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	command := terminal.CommandContext(ctx, resolved, gameArguments(input)...)
	command.Dir = input.WorkingDirectory
	command.Env = terminalEnvironment(input.WorkingDirectory)
	// Note: no CREATE_NO_WINDOW here. The ConPTY used by go-pty needs the
	// child to own a console; a windowless process loses the pseudo-console
	// data stream entirely. ConPTY itself never shows a window.
	if err := command.Start(); err != nil {
		cancel()
		_ = terminal.Close()
		return GameStatus{}, fmt.Errorf("启动 NetHack 失败：%w", err)
	}
	// On Unix the parent must close its copy of the slave descriptor so the
	// reader receives EOF after the child exits. The child retains its own copy.
	if unixTerminal, ok := terminal.(ptylib.UnixPty); ok {
		_ = unixTerminal.Slave().Close()
	}

	status := GameStatus{
		Running:    true,
		PID:        command.Process.Pid,
		Executable: resolved,
		StartedAt:  time.Now(),
		ExitCode:   -1,
		Message:    "NetHack 正在运行",
	}
	s.mu.Lock()
	if s.status.Running {
		s.mu.Unlock()
		cancel()
		_ = command.Process.Kill()
		_ = terminal.Close()
		return GameStatus{}, errors.New("NetHack 已在运行")
	}
	s.generation++
	generation := s.generation
	exitDone := make(chan struct{})
	s.terminal = terminal
	s.command = command
	s.cancel = cancel
	s.exitDone = exitDone
	s.status = status
	s.config = input
	s.mu.Unlock()

	if err := writeJSONFile(s.configPath, input); err != nil {
		// Running the game is more important than failing to persist a convenience setting.
		s.emit(gameOutputEvent, "\r\n[客户端] 无法保存游戏配置："+err.Error()+"\r\n")
	}
	s.emit(gameStatusEvent, status)
	outputDone := make(chan struct{})
	go s.readOutput(generation, terminal, outputDone)
	go s.waitForExit(generation, terminal, command, outputDone, exitDone)
	return status, nil
}

func (s *GameService) startNativeGame(input GameConfig, engine string) (GameStatus, error) {
	ctx, cancel := context.WithCancel(context.Background())
	var engineArguments []string
	if hasNativePlayerSelection(input) {
		engineArguments = append(engineArguments, nativePlayerName(input))
	}
	command := exec.CommandContext(ctx, engine, engineArguments...)
	command.Dir = input.WorkingDirectory
	command.Env = terminalEnvironment(input.WorkingDirectory)
	command.SysProcAttr = hideConsoleWindow(command.SysProcAttr)
	stdout, err := command.StdoutPipe()
	if err != nil {
		cancel()
		return GameStatus{}, fmt.Errorf("连接原生游戏输出失败：%w", err)
	}
	stderr, err := command.StderrPipe()
	if err != nil {
		cancel()
		return GameStatus{}, fmt.Errorf("连接原生游戏错误输出失败：%w", err)
	}
	stdin, err := command.StdinPipe()
	if err != nil {
		cancel()
		return GameStatus{}, fmt.Errorf("连接原生游戏输入失败：%w", err)
	}
	if err := command.Start(); err != nil {
		cancel()
		_ = stdin.Close()
		return GameStatus{}, fmt.Errorf("启动内置原生引擎失败：%w", err)
	}

	status := GameStatus{
		Running:    true,
		PID:        command.Process.Pid,
		Executable: engine,
		StartedAt:  time.Now(),
		ExitCode:   -1,
		Message:    "NetHack 原生引擎正在运行",
	}
	s.mu.Lock()
	if s.status.Running {
		s.mu.Unlock()
		cancel()
		_ = command.Process.Kill()
		_ = stdin.Close()
		return GameStatus{}, errors.New("NetHack 已在运行")
	}
	s.generation++
	generation := s.generation
	exitDone := make(chan struct{})
	s.nativeCmd = command
	s.nativeIn = stdin
	s.nativeMode = true
	s.cancel = cancel
	s.exitDone = exitDone
	s.status = status
	s.config = input
	s.mu.Unlock()

	if err := writeJSONFile(s.configPath, input); err != nil {
		s.emit(gameOutputEvent, "[客户端] 无法保存游戏配置："+err.Error())
	}
	s.emit(gameStatusEvent, status)
	stdoutDone := make(chan struct{})
	stderrDone := make(chan struct{})
	go s.readNativeEvents(generation, stdout, stdoutDone)
	go s.readNativeErrors(generation, stderr, stderrDone)
	go s.waitForNativeExit(generation, command, stdoutDone, stderrDone, exitDone)
	return status, nil
}

func (s *GameService) readNativeEvents(generation uint64, output io.Reader, done chan<- struct{}) {
	defer close(done)
	scanner := bufio.NewScanner(output)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for scanner.Scan() {
		if !s.isCurrentGeneration(generation) {
			return
		}
		s.emit(gameNativeEvent, scanner.Text())
	}
	if err := scanner.Err(); err != nil && s.isCurrentGeneration(generation) {
		s.emit(gameOutputEvent, "[客户端] 读取原生游戏事件失败："+err.Error())
	}
}

func (s *GameService) readNativeErrors(generation uint64, output io.Reader, done chan<- struct{}) {
	defer close(done)
	scanner := bufio.NewScanner(output)
	for scanner.Scan() {
		if !s.isCurrentGeneration(generation) {
			return
		}
		line := strings.TrimSpace(scanner.Text())
		if line != "" {
			s.emit(gameOutputEvent, "[原生引擎] "+line)
		}
	}
}

func (s *GameService) waitForNativeExit(generation uint64, command *exec.Cmd, stdoutDone, stderrDone <-chan struct{}, exitDone chan<- struct{}) {
	defer close(exitDone)
	err := command.Wait()
	select {
	case <-stdoutDone:
	case <-time.After(500 * time.Millisecond):
	}
	select {
	case <-stderrDone:
	case <-time.After(100 * time.Millisecond):
	}
	exitCode := -1
	if command.ProcessState != nil {
		exitCode = command.ProcessState.ExitCode()
	}
	message := "NetHack 已退出"
	if err != nil && exitCode != -1 {
		message = fmt.Sprintf("NetHack 已退出，状态码 %d", exitCode)
	}

	s.mu.Lock()
	if generation != s.generation {
		s.mu.Unlock()
		return
	}
	if s.nativeIn != nil {
		_ = s.nativeIn.Close()
	}
	s.nativeCmd = nil
	s.nativeIn = nil
	s.nativeMode = false
	s.cancel = nil
	s.exitDone = nil
	s.status = GameStatus{
		Running:    false,
		Executable: s.config.Executable,
		StartedAt:  s.status.StartedAt,
		ExitCode:   exitCode,
		Message:    message,
	}
	status := s.status
	s.mu.Unlock()
	s.emit(gameStatusEvent, status)
}

func (s *GameService) SendInput(input string) error {
	if input == "" {
		return nil
	}
	s.mu.RLock()
	terminal := s.terminal
	nativeIn := s.nativeIn
	nativeMode := s.nativeMode
	running := s.status.Running
	s.mu.RUnlock()
	if !running {
		return errors.New("NetHack 尚未运行")
	}
	if nativeMode {
		if nativeIn == nil {
			return errors.New("原生游戏输入尚未就绪")
		}
		frame := []byte(fmt.Sprintf("%d:", len(input)))
		frame = append(frame, input...)
		frame = append(frame, '\n')
		s.nativeInputMu.Lock()
		defer s.nativeInputMu.Unlock()
		for len(frame) > 0 {
			written, err := nativeIn.Write(frame)
			if err != nil {
				return fmt.Errorf("发送原生游戏输入失败：%w", err)
			}
			if written == 0 {
				return fmt.Errorf("发送原生游戏输入失败：%w", io.ErrShortWrite)
			}
			frame = frame[written:]
		}
		return nil
	}
	if terminal == nil {
		return errors.New("NetHack 终端尚未就绪")
	}
	if _, err := terminal.Write([]byte(input)); err != nil {
		return fmt.Errorf("发送游戏输入失败：%w", err)
	}
	return nil
}

func (s *GameService) ResizeGame(columns, rows int) error {
	s.mu.RLock()
	nativeMode := s.nativeMode
	s.mu.RUnlock()
	// The structured engine always owns a fixed NetHack map. Resizing the
	// desktop window only changes CSS cell size and must never reach the core.
	if nativeMode {
		return nil
	}
	if columns < 80 {
		columns = 80
	}
	if rows < 24 {
		rows = 24
	}
	if columns > 500 {
		columns = 500
	}
	if rows > 300 {
		rows = 300
	}
	s.mu.RLock()
	terminal := s.terminal
	running := s.status.Running
	s.mu.RUnlock()
	if !running || terminal == nil {
		return nil
	}
	if err := terminal.Resize(columns, rows); err != nil {
		return fmt.Errorf("调整游戏终端尺寸失败：%w", err)
	}
	return nil
}

func (s *GameService) StopGame() error {
	s.mu.RLock()
	command := s.command
	nativeCommand := s.nativeCmd
	nativeIn := s.nativeIn
	nativeMode := s.nativeMode
	terminal := s.terminal
	cancel := s.cancel
	exitDone := s.exitDone
	running := s.status.Running
	s.mu.RUnlock()
	if !running {
		return nil
	}
	if cancel != nil {
		cancel()
	}
	var result error
	if nativeMode {
		if nativeIn != nil {
			if err := nativeIn.Close(); !errors.Is(err, os.ErrClosed) {
				result = errors.Join(result, err)
			}
		}
		if nativeCommand != nil && nativeCommand.Process != nil {
			if err := nativeCommand.Process.Kill(); !errors.Is(err, os.ErrProcessDone) {
				result = errors.Join(result, err)
			}
		}
	} else {
		if command != nil && command.Process != nil {
			if err := command.Process.Kill(); !errors.Is(err, os.ErrProcessDone) {
				result = errors.Join(result, err)
			}
		}
		if terminal != nil {
			result = errors.Join(result, closeTerminal(terminal))
		}
	}
	if exitDone != nil {
		select {
		case <-exitDone:
		case <-time.After(3 * time.Second):
			return errors.Join(result, errors.New("等待 NetHack 退出超时"))
		}
	}
	return result
}

func (s *GameService) ServiceShutdown() error {
	return s.StopGame()
}

func (s *GameService) readOutput(generation uint64, terminal ptylib.Pty, done chan<- struct{}) {
	defer close(done)
	buffer := make([]byte, 32*1024)
	for {
		count, err := terminal.Read(buffer)
		if count > 0 {
			s.emit(gameOutputEvent, string(buffer[:count]))
		}
		if err != nil {
			if !errors.Is(err, io.EOF) && s.isCurrentGeneration(generation) {
				s.emit(gameOutputEvent, "\r\n[客户端] 终端读取结束："+err.Error()+"\r\n")
			}
			return
		}
	}
}

func (s *GameService) waitForExit(generation uint64, terminal ptylib.Pty, command *ptylib.Cmd, outputDone <-chan struct{}, exitDone chan<- struct{}) {
	defer close(exitDone)
	err := command.Wait()
	if _, ok := terminal.(ptylib.UnixPty); ok {
		select {
		case <-outputDone:
		case <-time.After(250 * time.Millisecond):
		}
	}
	_ = closeTerminal(terminal)

	exitCode := -1
	if command.ProcessState != nil {
		exitCode = command.ProcessState.ExitCode()
	}
	message := "NetHack 已退出"
	if err != nil && exitCode != -1 {
		message = fmt.Sprintf("NetHack 已退出，状态码 %d", exitCode)
	}

	s.mu.Lock()
	if generation != s.generation {
		s.mu.Unlock()
		return
	}
	s.terminal = nil
	s.command = nil
	s.cancel = nil
	s.exitDone = nil
	s.status = GameStatus{
		Running:    false,
		Executable: s.config.Executable,
		StartedAt:  s.status.StartedAt,
		ExitCode:   exitCode,
		Message:    message,
	}
	status := s.status
	s.mu.Unlock()
	s.emit(gameStatusEvent, status)
}

func (s *GameService) isCurrentGeneration(generation uint64) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return generation == s.generation
}

func (s *GameService) emit(name string, data any) {
	if s.emitFn != nil {
		s.emitFn(name, data)
		return
	}
	if app := application.Get(); app != nil {
		app.Event.Emit(name, data)
	}
}

func (s *GameService) loadConfig() error {
	body, err := os.ReadFile(s.configPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read game config: %w", err)
	}
	if err := json.Unmarshal(body, &s.config); err != nil {
		return fmt.Errorf("parse game config: %w", err)
	}
	s.config = normaliseGameConfig(s.config)
	return nil
}

func resolveExecutable(value string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", errors.New("请选择 NetHack 可执行程序")
	}
	if !strings.ContainsAny(value, `/\\`) {
		if resolved, err := exec.LookPath(value); err == nil {
			value = resolved
		}
	}
	absolute, err := filepath.Abs(value)
	if err != nil {
		return "", fmt.Errorf("解析游戏路径失败：%w", err)
	}
	info, err := os.Stat(absolute)
	if err != nil {
		return "", errors.New("NetHack 可执行程序不存在")
	}
	if info.IsDir() {
		return "", errors.New("选择的路径是目录，不是可执行程序")
	}
	if runtime.GOOS != "windows" && info.Mode().Perm()&0o111 == 0 {
		return "", errors.New("选择的 NetHack 文件没有执行权限")
	}
	return absolute, nil
}

func normaliseGameConfig(config GameConfig) GameConfig {
	config.Executable = strings.TrimSpace(config.Executable)
	config.Arguments = strings.TrimSpace(config.Arguments)
	config.WorkingDirectory = strings.TrimSpace(config.WorkingDirectory)
	config.PlayerName = strings.TrimSpace(config.PlayerName)
	config.Role = strings.TrimSpace(config.Role)
	config.Race = strings.TrimSpace(config.Race)
	config.Gender = strings.TrimSpace(config.Gender)
	config.Alignment = strings.TrimSpace(config.Alignment)
	if config.WorkingDirectory != "" {
		if absolute, err := filepath.Abs(config.WorkingDirectory); err == nil {
			config.WorkingDirectory = absolute
		}
	}
	return config
}

func mergeGameConfig(input, fallback GameConfig) GameConfig {
	input = normaliseGameConfig(input)
	if input.Executable == "" {
		input.Executable = fallback.Executable
	}
	if input.Arguments == "" {
		input.Arguments = fallback.Arguments
	}
	if input.WorkingDirectory == "" {
		input.WorkingDirectory = fallback.WorkingDirectory
	}
	if input.PlayerName == "" {
		input.PlayerName = fallback.PlayerName
	}
	if input.Role == "" {
		input.Role = fallback.Role
	}
	if input.Race == "" {
		input.Race = fallback.Race
	}
	if input.Gender == "" {
		input.Gender = fallback.Gender
	}
	if input.Alignment == "" {
		input.Alignment = fallback.Alignment
	}
	return input
}

func terminalEnvironment(workingDirectory string) []string {
	environment := make([]string, 0, len(os.Environ())+2)
	for _, entry := range os.Environ() {
		key := entry
		if index := strings.IndexByte(entry, '='); index >= 0 {
			key = entry[:index]
		}
		if key == "TERM" || key == "COLORTERM" {
			continue
		}
		environment = append(environment, entry)
	}
	environment = append(environment, "TERM=xterm-256color", "COLORTERM=truecolor")
	if nethackDataFileExists(workingDirectory) {
		environment = append(environment, "NETHACKDIR="+workingDirectory)
	}
	return environment
}

func nativeRuntimeReady(directory string) bool {
	if !nethackDataFileExists(directory) {
		return false
	}
	if runtime.GOOS == "windows" {
		hasTemplates := regularFileExists(filepath.Join(directory, "sysconf.template")) &&
			regularFileExists(filepath.Join(directory, "nethackrc.template"))
		return regularFileExists(filepath.Join(directory, "sysconf")) || hasTemplates
	}
	return regularFileExists(filepath.Join(directory, "sysconf"))
}

func nativePlayerName(config GameConfig) string {
	for _, argument := range strings.Fields(config.Arguments) {
		if strings.HasPrefix(argument, "-u") && len(argument) > 2 {
			return strings.TrimSpace(argument[2:])
		}
	}
	name := firstNonEmpty(config.PlayerName, "Companion")
	role := firstNonEmpty(config.Role, "Wizard")
	race := firstNonEmpty(config.Race, "human")
	gender := firstNonEmpty(config.Gender, "male")
	alignment := firstNonEmpty(config.Alignment, "neutral")
	name = strings.NewReplacer(" ", "_", "-", "_").Replace(name)
	return strings.Join([]string{name, role, race, gender, alignment}, "-")
}

func hasNativePlayerSelection(config GameConfig) bool {
	for _, argument := range strings.Fields(config.Arguments) {
		if strings.HasPrefix(argument, "-u") && len(argument) > 2 {
			return true
		}
	}
	return config.PlayerName != "" || config.Role != "" || config.Race != "" ||
		config.Gender != "" || config.Alignment != ""
}

func gameArguments(config GameConfig) []string {
	arguments := strings.Fields(config.Arguments)
	for _, argument := range arguments {
		if strings.HasPrefix(argument, "-u") {
			return arguments
		}
	}
	if config.PlayerName != "" || config.Role != "" || config.Race != "" ||
		config.Gender != "" || config.Alignment != "" {
		arguments = append(arguments, "-u"+nativePlayerName(config))
	}
	return arguments
}

func nativeEngineExecutable() string {
	name := "nhengine"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	platform := runtime.GOOS + "-" + runtime.GOARCH
	var candidates []string
	if root := findClientProjectRoot(); root != "" {
		candidates = append(candidates, filepath.Join(root, "engine", "bin", platform, name))
	}
	if executable, err := os.Executable(); err == nil {
		base := filepath.Dir(executable)
		candidates = append(candidates,
			filepath.Join(base, "engine", "bin", platform, name),
			filepath.Join(base, "..", "Resources", "engine", "bin", platform, name),
			filepath.Join(base, name),
		)
	}
	if cwd, err := os.Getwd(); err == nil {
		candidates = append(candidates, filepath.Join(cwd, "engine", "bin", platform, name))
	}
	for _, candidate := range uniquePaths(candidates) {
		resolved, err := resolveExecutable(candidate)
		if err == nil {
			return resolved
		}
	}
	return ""
}

func closeTerminal(terminal ptylib.Pty) error {
	if terminal == nil {
		return nil
	}
	err := terminal.Close()
	if errors.Is(err, os.ErrClosed) {
		return nil
	}
	return err
}

func discoverGameExecutables(storedPath string) GameDiscovery {
	repoRoots := findNetHackSourceRoots()
	sourceRoot := ""
	if len(repoRoots) > 0 {
		sourceRoot = repoRoots[0]
	}

	result := GameDiscovery{
		SourceRoot:       sourceRoot,
		ManagedDirectory: managedGameDirectory(),
	}
	seen := make(map[string]bool)
	add := func(path, source, root string) {
		resolved, err := resolveExecutable(path)
		if err != nil {
			return
		}
		key := resolved
		if runtime.GOOS == "windows" {
			key = strings.ToLower(key)
		}
		if seen[key] {
			return
		}
		seen[key] = true
		result.Candidates = append(result.Candidates, GameCandidate{
			Path:             resolved,
			WorkingDirectory: candidateWorkingDirectory(resolved, root),
			Source:           source,
		})
	}

	for _, directory := range managedGameDirectories() {
		add(filepath.Join(directory, executableFilename()), "客户端内置游戏", sourceRoot)
	}
	if storedPath != "" {
		add(storedPath, "已保存的路径", sourceRoot)
	}
	if value := strings.TrimSpace(os.Getenv("NETHACK_BINARY")); value != "" {
		add(value, "NETHACK_BINARY 环境变量", sourceRoot)
	}
	if directory := strings.TrimSpace(firstNonEmpty(os.Getenv("NETHACKDIR"), os.Getenv("HACKDIR"))); directory != "" {
		add(filepath.Join(directory, executableFilename()), "NetHack 数据目录环境变量", sourceRoot)
	}
	for _, name := range executableNames() {
		if path, err := exec.LookPath(name); err == nil {
			add(path, "系统 PATH", sourceRoot)
		}
	}

	home, _ := os.UserHomeDir()
	common := []struct {
		path   string
		source string
	}{
		{filepath.Join(home, "nethackdir", executableFilename()), "NetHack macOS/Xcode 默认安装目录"},
		{filepath.Join(home, "Games", "NetHack", executableFilename()), "用户游戏目录"},
		{filepath.Join(home, "Applications", "NetHack.app", "Contents", "MacOS", "NetHack"), "用户 Applications"},
		{"/Applications/NetHack.app/Contents/MacOS/NetHack", "系统 Applications"},
		{"/opt/homebrew/bin/nethack", "Homebrew Apple Silicon"},
		{"/usr/local/bin/nethack", "本地安装目录"},
		{"/usr/local/games/nethack", "本地游戏目录"},
		{"/usr/bin/nethack", "系统安装目录"},
		{"/usr/games/nethack", "系统游戏目录"},
		{"/snap/bin/nethack", "Snap"},
	}
	if runtime.GOOS == "windows" {
		common = append(common,
			struct {
				path   string
				source string
			}{filepath.Join(os.Getenv("ProgramFiles"), "NetHack", "NetHack.exe"), "Program Files"},
			struct {
				path   string
				source string
			}{filepath.Join(os.Getenv("ProgramFiles(x86)"), "NetHack", "NetHack.exe"), "Program Files (x86)"},
			struct {
				path   string
				source string
			}{filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "NetHack", "NetHack.exe"), "用户程序目录"},
		)
	}
	for _, candidate := range common {
		add(candidate.path, candidate.source, sourceRoot)
	}
	for _, pattern := range []string{
		"/opt/homebrew/Cellar/nethack/*/bin/nethack",
		"/usr/local/Cellar/nethack/*/bin/nethack",
	} {
		matches, _ := filepath.Glob(pattern)
		for _, match := range matches {
			add(match, "Homebrew Cellar", sourceRoot)
		}
	}

	for _, root := range repoRoots {
		for _, candidate := range knownRepoExecutablePaths(root) {
			add(candidate, "当前源码仓库构建产物", root)
		}
		for _, candidate := range walkRepoExecutables(root) {
			add(candidate, "当前源码仓库扫描结果", root)
		}
	}

	if len(result.Candidates) > 0 {
		result.Message = fmt.Sprintf("找到 %d 个可用的 NetHack 程序", len(result.Candidates))
		return result
	}
	if sourceRoot != "" {
		result.BuildRequired = true
		if runtime.GOOS == "darwin" {
			result.Message = fmt.Sprintf("已找到 NetHack 源码，但尚未构建。可用 Xcode 打开 %s；默认产物位于 ~/nethackdir/nethack。", filepath.Join(sourceRoot, "sys", "unix", "NetHack.xcodeproj"))
		} else if runtime.GOOS == "windows" {
			result.Message = fmt.Sprintf("已找到 NetHack 源码，但尚未构建。请按照 %s 完成 Windows 构建。", filepath.Join(sourceRoot, "sys", "windows", "Install.nt"))
		} else {
			result.Message = fmt.Sprintf("已找到 NetHack 源码，但尚未构建。请按照 %s 配置并执行 make all。", filepath.Join(sourceRoot, "sys", "unix", "NewInstall.unx"))
		}
		return result
	}
	result.Message = "没有找到 NetHack 可执行程序。请先安装/构建 NetHack，或使用“浏览”手动选择。"
	return result
}

func findNetHackSourceRoots() []string {
	var seeds []string
	if cwd, err := os.Getwd(); err == nil {
		seeds = append(seeds, cwd)
	}
	if executable, err := os.Executable(); err == nil {
		seeds = append(seeds, filepath.Dir(executable))
	}
	if _, file, _, ok := runtime.Caller(0); ok {
		seeds = append(seeds, filepath.Dir(file))
	}

	seen := make(map[string]bool)
	var roots []string
	for _, seed := range seeds {
		directory, err := filepath.Abs(seed)
		if err != nil {
			continue
		}
		for depth := 0; depth < 10; depth++ {
			if isNetHackSourceRoot(directory) && !seen[directory] {
				seen[directory] = true
				roots = append(roots, directory)
			}
			parent := filepath.Dir(directory)
			if parent == directory {
				break
			}
			directory = parent
		}
	}
	return roots
}

func isNetHackSourceRoot(directory string) bool {
	return directoryExists(filepath.Join(directory, "src")) &&
		directoryExists(filepath.Join(directory, "dat")) &&
		directoryExists(filepath.Join(directory, "include")) &&
		regularFileExists(filepath.Join(directory, "Porting"))
}

func knownRepoExecutablePaths(root string) []string {
	name := executableFilename()
	return []string{
		filepath.Join(root, "src", name),
		filepath.Join(root, name),
		filepath.Join(root, "bin", name),
		filepath.Join(root, "out", name),
		filepath.Join(root, "build", name),
		filepath.Join(root, "targets", name),
	}
}

func walkRepoExecutables(root string) []string {
	var matches []string
	_ = filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		relative, relErr := filepath.Rel(root, path)
		if relErr != nil {
			return nil
		}
		depth := strings.Count(relative, string(filepath.Separator))
		if entry.IsDir() {
			if depth >= 5 || entry.Name() == ".git" || entry.Name() == "node_modules" || entry.Name() == "submodules" {
				return filepath.SkipDir
			}
			return nil
		}
		if !isExecutableName(entry.Name()) {
			return nil
		}
		if _, resolveErr := resolveExecutable(path); resolveErr == nil {
			matches = append(matches, path)
		}
		return nil
	})
	return matches
}

func candidateWorkingDirectory(executable, sourceRoot string) string {
	directory := filepath.Dir(executable)
	if nethackDataFileExists(directory) {
		return directory
	}
	if sourceRoot != "" && regularFileExists(filepath.Join(sourceRoot, "dat", "nhdat")) {
		return filepath.Join(sourceRoot, "dat")
	}
	return directory
}

func executableNames() []string {
	if runtime.GOOS == "windows" {
		return []string{"NetHack.exe", "nethack.exe", "nethack"}
	}
	return []string{"nethack", "NetHack"}
}

func executableFilename() string {
	if runtime.GOOS == "windows" {
		return "NetHack.exe"
	}
	return "nethack"
}

func isExecutableName(name string) bool {
	for _, expected := range executableNames() {
		if strings.EqualFold(name, expected) {
			return true
		}
	}
	return false
}

func directoryExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func regularFileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}
