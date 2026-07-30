package main

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// ImportGame asks for a complete NetHack runtime directory and stores a
// platform-specific copy under client/nethack-companion/game when running from
// the source tree. Packaged clients use their user configuration directory,
// which remains writable after installation.
func (s *GameService) ImportGame() (GameConfig, error) {
	s.mu.RLock()
	running := s.status.Running
	current := s.config
	s.mu.RUnlock()
	if running {
		return GameConfig{}, errors.New("请先退出 NetHack，再更新客户端内置游戏")
	}

	app := application.Get()
	if app == nil {
		return GameConfig{}, errors.New("目录选择器仅在桌面客户端中可用")
	}
	dialog := app.Dialog.OpenFileWithOptions(&application.OpenFileDialogOptions{
		Title:                "选择 NetHack 运行目录",
		Message:              "请选择同时包含 nethack（Windows 为 NetHack.exe）和 nhdat 数据文件的完整运行目录。",
		ButtonText:           "导入到客户端",
		CanChooseFiles:       false,
		CanChooseDirectories: true,
		AllowsOtherFileTypes: true,
	})
	selected, err := dialog.PromptForSingleSelection()
	if err != nil {
		return GameConfig{}, err
	}
	if selected == "" {
		return GameConfig{}, nil
	}

	config, err := importGameDirectory(selected, current)
	if err != nil {
		return GameConfig{}, err
	}
	return s.SaveGameConfig(config)
}

func (s *GameService) GetManagedGameDirectory() string {
	return managedGameDirectory()
}

func importGameDirectory(selected string, current GameConfig) (GameConfig, error) {
	return importGameDirectoryTo(selected, current, managedGameDirectory())
}

func importGameDirectoryTo(selected string, current GameConfig, target string) (GameConfig, error) {
	source, executable, err := locateImportDirectory(selected)
	if err != nil {
		return GameConfig{}, err
	}
	if target == "" {
		return GameConfig{}, errors.New("无法确定客户端内置游戏目录")
	}

	source, err = filepath.Abs(source)
	if err != nil {
		return GameConfig{}, fmt.Errorf("解析导入目录失败：%w", err)
	}
	target, err = filepath.Abs(target)
	if err != nil {
		return GameConfig{}, fmt.Errorf("解析客户端目录失败：%w", err)
	}
	if samePath(source, target) {
		current.Executable = executable
		current.WorkingDirectory = source
		return current, nil
	}
	if pathWithin(target, source) {
		return GameConfig{}, errors.New("不能从包含客户端托管目录的上级目录导入，请直接选择 NetHack 的 nethackdir")
	}

	parent := filepath.Dir(target)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return GameConfig{}, fmt.Errorf("创建客户端游戏目录失败：%w", err)
	}
	staging, err := os.MkdirTemp(parent, ".nethackdir-import-")
	if err != nil {
		return GameConfig{}, fmt.Errorf("创建导入暂存目录失败：%w", err)
	}
	defer os.RemoveAll(staging)

	if err := copyDirectory(source, staging); err != nil {
		return GameConfig{}, fmt.Errorf("复制 NetHack 运行目录失败：%w", err)
	}
	if directoryExists(target) {
		if err := preserveRuntimeData(target, staging); err != nil {
			return GameConfig{}, fmt.Errorf("保留现有存档失败：%w", err)
		}
	}

	relativeExecutable, err := filepath.Rel(source, executable)
	if err != nil {
		return GameConfig{}, fmt.Errorf("解析 NetHack 文件位置失败：%w", err)
	}
	importedExecutable := filepath.Join(target, relativeExecutable)
	backup := fmt.Sprintf("%s.backup-%d", target, time.Now().UnixNano())
	hadExisting := directoryExists(target)
	if hadExisting {
		if err := os.Rename(target, backup); err != nil {
			return GameConfig{}, fmt.Errorf("准备更新客户端内置游戏失败：%w", err)
		}
	}
	if err := os.Rename(staging, target); err != nil {
		if hadExisting {
			_ = os.Rename(backup, target)
		}
		return GameConfig{}, fmt.Errorf("保存到客户端失败：%w", err)
	}
	if hadExisting {
		_ = os.RemoveAll(backup)
	}

	current.Executable = importedExecutable
	current.WorkingDirectory = target
	return current, nil
}

func locateImportDirectory(selected string) (string, string, error) {
	selected = strings.TrimSpace(selected)
	absolute, err := filepath.Abs(selected)
	if err != nil {
		return "", "", fmt.Errorf("解析选择的目录失败：%w", err)
	}
	info, err := os.Stat(absolute)
	if err != nil || !info.IsDir() {
		return "", "", errors.New("选择的 NetHack 运行目录不存在")
	}

	directories := []string{absolute, filepath.Join(absolute, "nethackdir"), filepath.Join(absolute, "NetHack")}
	for _, directory := range directories {
		executable := executableInDirectory(directory)
		if executable == "" {
			continue
		}
		if !nethackDataFileExists(directory) {
			return "", "", fmt.Errorf("%s 中找到了游戏程序，但缺少 nhdat 数据文件；请选择完整的 NetHack 运行目录", directory)
		}
		return directory, executable, nil
	}
	return "", "", errors.New("所选目录中没有找到 nethack/NetHack.exe；请选择完整的 NetHack 运行目录")
}

func executableInDirectory(directory string) string {
	entries, err := os.ReadDir(directory)
	if err != nil {
		return ""
	}
	for _, entry := range entries {
		if entry.IsDir() || !isExecutableName(entry.Name()) {
			continue
		}
		path := filepath.Join(directory, entry.Name())
		if resolved, resolveErr := resolveExecutable(path); resolveErr == nil {
			return resolved
		}
	}
	return ""
}

func managedGameDirectory() string {
	platform := runtime.GOOS + "-" + runtime.GOARCH
	if root := findClientProjectRoot(); root != "" {
		return filepath.Join(root, "game", platform, "nethackdir")
	}
	if configDir, err := os.UserConfigDir(); err == nil {
		return filepath.Join(configDir, "nethack-companion", "game", platform, "nethackdir")
	}
	if executable, err := os.Executable(); err == nil {
		return filepath.Join(filepath.Dir(executable), "game", platform, "nethackdir")
	}
	return ""
}

func managedGameDirectories() []string {
	platform := runtime.GOOS + "-" + runtime.GOARCH
	directories := []string{managedGameDirectory()}
	if root := findClientProjectRoot(); root != "" {
		directories = append(directories,
			filepath.Join(root, "game", "nethackdir"),
		)
	}
	if executable, err := os.Executable(); err == nil {
		base := filepath.Dir(executable)
		directories = append(directories,
			filepath.Join(base, "game", platform, "nethackdir"),
			filepath.Join(base, "game", "nethackdir"),
			filepath.Join(base, "..", "Resources", "game", platform, "nethackdir"),
		)
	}
	return uniquePaths(directories)
}

func ensureBundledGameInstalled() error {
	if findClientProjectRoot() != "" {
		return nil
	}
	target := managedGameDirectory()
	if target == "" || directoryExists(target) {
		return nil
	}
	platform := runtime.GOOS + "-" + runtime.GOARCH
	executable, err := os.Executable()
	if err != nil {
		return nil
	}
	source := filepath.Clean(filepath.Join(filepath.Dir(executable), "..", "Resources", "game", platform, "nethackdir"))
	if executableInDirectory(source) == "" || !nethackDataFileExists(source) {
		return nil
	}
	parent := filepath.Dir(target)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return fmt.Errorf("创建用户游戏目录失败：%w", err)
	}
	staging, err := os.MkdirTemp(parent, ".bundled-game-")
	if err != nil {
		return fmt.Errorf("创建游戏复制暂存目录失败：%w", err)
	}
	defer os.RemoveAll(staging)
	if err := copyDirectory(source, staging); err != nil {
		return fmt.Errorf("复制客户端内置游戏失败：%w", err)
	}
	if err := os.Rename(staging, target); err != nil {
		return fmt.Errorf("安装客户端内置游戏失败：%w", err)
	}
	return nil
}

func findClientProjectRoot() string {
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
	for _, seed := range seeds {
		directory, err := filepath.Abs(seed)
		if err != nil {
			continue
		}
		for depth := 0; depth < 10; depth++ {
			if regularFileExists(filepath.Join(directory, "go.mod")) && directoryExists(filepath.Join(directory, "frontend")) && regularFileExists(filepath.Join(directory, "gameservice.go")) {
				return directory
			}
			parent := filepath.Dir(directory)
			if parent == directory {
				break
			}
			directory = parent
		}
	}
	return ""
}

func copyDirectory(source, destination string) error {
	return filepath.WalkDir(source, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		relative, err := filepath.Rel(source, path)
		if err != nil {
			return err
		}
		if relative == "." {
			return nil
		}
		target := filepath.Join(destination, relative)
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if entry.Type()&os.ModeSymlink != 0 {
			link, err := os.Readlink(path)
			if err != nil {
				return err
			}
			return os.Symlink(link, target)
		}
		if entry.IsDir() {
			return os.MkdirAll(target, info.Mode().Perm())
		}
		if !info.Mode().IsRegular() {
			return nil
		}
		return copyFile(path, target, info.Mode().Perm())
	})
}

func copyFile(source, destination string, mode fs.FileMode) error {
	input, err := os.Open(source)
	if err != nil {
		return err
	}
	defer input.Close()
	if err := os.MkdirAll(filepath.Dir(destination), 0o755); err != nil {
		return err
	}
	output, err := os.OpenFile(destination, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, mode)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(output, input)
	closeErr := output.Close()
	return errors.Join(copyErr, closeErr)
}

func preserveRuntimeData(existing, staging string) error {
	for _, name := range []string{"save", "bones", "perm", "record", "logfile", "xlogfile", "livelog"} {
		source := filepath.Join(existing, name)
		info, err := os.Lstat(source)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		destination := filepath.Join(staging, name)
		if info.IsDir() {
			if err := os.RemoveAll(destination); err != nil {
				return err
			}
			if err := os.MkdirAll(destination, info.Mode().Perm()); err != nil {
				return err
			}
			if err := copyDirectory(source, destination); err != nil {
				return err
			}
			continue
		}
		if info.Mode().IsRegular() {
			if err := copyFile(source, destination, info.Mode().Perm()); err != nil {
				return err
			}
		}
	}
	return nil
}

func nethackDataFileExists(directory string) bool {
	entries, err := os.ReadDir(directory)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := strings.ToLower(entry.Name())
		if name == "nhdat" {
			return true
		}
		if !strings.HasPrefix(name, "nhdat") || len(name) == len("nhdat") {
			continue
		}
		version := name[len("nhdat"):]
		valid := true
		for _, character := range version {
			if character < '0' || character > '9' {
				valid = false
				break
			}
		}
		if valid {
			return true
		}
	}
	return false
}

func samePath(left, right string) bool {
	if runtime.GOOS == "windows" {
		return strings.EqualFold(filepath.Clean(left), filepath.Clean(right))
	}
	return filepath.Clean(left) == filepath.Clean(right)
}

func pathWithin(path, parent string) bool {
	relative, err := filepath.Rel(parent, path)
	if err != nil || relative == "." {
		return false
	}
	return relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator))
}

func uniquePaths(paths []string) []string {
	seen := make(map[string]bool)
	result := make([]string, 0, len(paths))
	for _, path := range paths {
		if path == "" {
			continue
		}
		clean := filepath.Clean(path)
		key := clean
		if runtime.GOOS == "windows" {
			key = strings.ToLower(key)
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		result = append(result, clean)
	}
	return result
}
