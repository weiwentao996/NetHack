package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	defaultBaseURL = "https://api.deepseek.com"
	defaultModel   = "deepseek-chat"
)

type AIConfig struct {
	Provider       string `json:"provider"`
	BaseURL        string `json:"baseURL"`
	Model          string `json:"model"`
	APIKey         string `json:"apiKey,omitempty"`
	TargetLanguage string `json:"targetLanguage"`
}

type PublicAIConfig struct {
	Provider       string `json:"provider"`
	BaseURL        string `json:"baseURL"`
	Model          string `json:"model"`
	TargetLanguage string `json:"targetLanguage"`
	HasAPIKey      bool   `json:"hasAPIKey"`
}

type ChatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type ChatRequest struct {
	Question    string        `json:"question"`
	GameContext string        `json:"gameContext"`
	History     []ChatMessage `json:"history"`
}

type TranslateRequest struct {
	Content        string `json:"content"`
	TargetLanguage string `json:"targetLanguage"`
}

type AIResponse struct {
	Content string `json:"content"`
	Model   string `json:"model"`
	Usage   Usage  `json:"usage"`
	Cached  bool   `json:"cached"`
}

type Usage struct {
	PromptTokens     int `json:"promptTokens"`
	CompletionTokens int `json:"completionTokens"`
	TotalTokens      int `json:"totalTokens"`
}

type AIService struct {
	mu               sync.RWMutex
	cacheMu          sync.RWMutex
	config           AIConfig
	translationCache map[string]TranslationCacheEntry
	configPath       string
	cachePath        string
	client           *http.Client
}

type TranslationCacheEntry struct {
	Content   string    `json:"content"`
	Model     string    `json:"model"`
	CreatedAt time.Time `json:"createdAt"`
}

type CacheStats struct {
	Entries int `json:"entries"`
}

type translationUnit struct {
	Key   string
	Row   int
	Block int
	Text  string
}

var translationBlockSeparator = regexp.MustCompile(` {2,}`)

var (
	errReasoningBudgetExhausted = errors.New("模型的推理内容耗尽了输出额度，尚未生成正文")
	errReasoningOnly            = errors.New("模型只返回了推理内容，没有生成最终正文")
)

func NewAIService() (*AIService, error) {
	configDir, err := os.UserConfigDir()
	if err != nil {
		return nil, fmt.Errorf("locate user config directory: %w", err)
	}

	dataDir := filepath.Join(configDir, "nethack-companion")
	service := &AIService{
		configPath:       filepath.Join(dataDir, "config.json"),
		cachePath:        filepath.Join(dataDir, "translation-cache.json"),
		translationCache: make(map[string]TranslationCacheEntry),
		client: &http.Client{
			Timeout: 180 * time.Second,
		},
		config: defaultConfig(),
	}

	if err := service.loadConfig(); err != nil {
		return nil, err
	}
	if err := service.loadTranslationCache(); err != nil {
		return nil, err
	}
	return service, nil
}

func defaultConfig() AIConfig {
	return AIConfig{
		Provider:       "deepseek",
		BaseURL:        defaultBaseURL,
		Model:          defaultModel,
		APIKey:         strings.TrimSpace(os.Getenv("DEEPSEEK_API_KEY")),
		TargetLanguage: "简体中文",
	}
}

func (s *AIService) GetConfig() PublicAIConfig {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return publicConfig(s.config)
}

func (s *AIService) SaveConfig(input AIConfig) (PublicAIConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	input = normaliseConfig(input)
	if input.APIKey == "" {
		input.APIKey = s.config.APIKey
	}
	if err := validateConfig(input, false); err != nil {
		return PublicAIConfig{}, err
	}
	if err := writeJSONFile(s.configPath, input); err != nil {
		return PublicAIConfig{}, err
	}
	s.config = input
	return publicConfig(input), nil
}

func (s *AIService) TestConnection(input AIConfig) (string, error) {
	config := s.mergeConfig(input)
	if err := validateConfig(config, true); err != nil {
		return "", err
	}

	response, err := s.complete(context.Background(), config, []ChatMessage{
		{Role: "system", Content: "Reply with exactly: OK"},
		{Role: "user", Content: "Connection test"},
	}, 8, false, false)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("连接成功 · %s", response.Model), nil
}

func (s *AIService) Chat(request ChatRequest) (AIResponse, error) {
	question := strings.TrimSpace(request.Question)
	if question == "" {
		return AIResponse{}, errors.New("请输入问题")
	}

	config := s.currentConfig()
	if err := validateConfig(config, true); err != nil {
		return AIResponse{}, err
	}

	messages := []ChatMessage{{
		Role: "system",
		Content: "你是 NetHack 攻略助手。回答要准确、简洁并优先给出当前局面的可执行建议。" +
			"明确区分确定信息与推测；如果行动有致命风险，要先警告。" +
			"游戏画面可能包含 ASCII 地图、状态栏和英文消息，请结合它们回答。",
	}}
	for _, message := range request.History {
		if (message.Role == "user" || message.Role == "assistant") && strings.TrimSpace(message.Content) != "" {
			messages = append(messages, ChatMessage{Role: message.Role, Content: strings.TrimSpace(message.Content)})
		}
	}

	contextText := strings.TrimSpace(request.GameContext)
	if contextText != "" {
		question = "当前游戏画面：\n```text\n" + truncate(contextText, 12000) + "\n```\n\n玩家问题：" + question
	}
	messages = append(messages, ChatMessage{Role: "user", Content: question})

	// Reasoning models count hidden reasoning_content against max_tokens. Give
	// the first attempt enough room to reason, then automatically retry with
	// thinking disabled if it still consumes the entire output budget before
	// producing a user-visible answer.
	response, err := s.complete(context.Background(), config, messages, 32768, false, false)
	if errors.Is(err, errReasoningBudgetExhausted) || errors.Is(err, errReasoningOnly) {
		fallbackMessages := append([]ChatMessage(nil), messages...)
		fallbackMessages[0].Content += "请跳过内部推理过程，直接给出简洁、完整的最终建议。"
		return s.complete(context.Background(), config, fallbackMessages, 8192, true, false)
	}
	return response, err
}

func (s *AIService) Translate(request TranslateRequest) (AIResponse, error) {
	content := strings.TrimSpace(request.Content)
	if content == "" {
		return AIResponse{}, errors.New("当前没有可翻译的游戏内容")
	}

	config := s.currentConfig()
	target := strings.TrimSpace(request.TargetLanguage)
	if target == "" {
		target = config.TargetLanguage
	}
	cacheKey := translationCacheKey(config, target, content)
	if cached, ok := s.cachedTranslation(cacheKey); ok {
		return AIResponse{Content: cached.Content, Model: cached.Model, Cached: true}, nil
	}
	if err := validateConfig(config, true); err != nil {
		return AIResponse{}, err
	}

	lines, units := extractTranslationUnits(content)
	if len(units) == 0 {
		return AIResponse{Content: content, Model: config.Model}, nil
	}
	unitPayload := make(map[string]string, len(units))
	for _, unit := range units {
		unitPayload[unit.Key] = unit.Text
	}
	encodedUnits, err := json.Marshal(unitPayload)
	if err != nil {
		return AIResponse{}, fmt.Errorf("整理待翻译文本失败：%w", err)
	}

	messages := []ChatMessage{
		{
			Role: "system",
			Content: "你是 NetHack 游戏界面翻译器。输入是一个 JSON 对象，把每个 value 翻译为" + target + "。" +
				"输出必须是 JSON 对象并包含完全相同的全部 key，不得遗漏、增加或改变 key。" +
				"只翻译自然语言；按键、数值、角色名、NetHack 名称、专有名词缩写和符号保持原样。不得输出解释或 Markdown。",
		},
		{Role: "user", Content: string(encodedUnits)},
	}
	// Translation is a deterministic formatting task. Disabling model thinking
	// makes it substantially faster and prevents reasoning tokens from consuming
	// the entire output budget before any translated content is produced.
	var response AIResponse
	for attempt := 0; attempt < 2; attempt++ {
		response, err = s.complete(context.Background(), config, messages, 2000, true, true)
		if err != nil {
			return AIResponse{}, err
		}
		formatted, formatErr := rebuildTranslatedScreen(lines, units, response.Content)
		if formatErr == nil {
			response.Content = formatted
			break
		}
		if attempt == 1 {
			return AIResponse{}, formatErr
		}
	}
	if err := s.storeTranslation(cacheKey, TranslationCacheEntry{
		Content:   response.Content,
		Model:     response.Model,
		CreatedAt: time.Now(),
	}); err != nil {
		return AIResponse{}, err
	}
	return response, nil
}

func (s *AIService) GetCacheStats() CacheStats {
	s.cacheMu.RLock()
	defer s.cacheMu.RUnlock()
	return CacheStats{Entries: len(s.translationCache)}
}

func (s *AIService) ClearTranslationCache() error {
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	s.translationCache = make(map[string]TranslationCacheEntry)
	if err := os.Remove(s.cachePath); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("clear translation cache: %w", err)
	}
	return nil
}

func (s *AIService) complete(ctx context.Context, config AIConfig, messages []ChatMessage, maxTokens int, disableThinking, jsonOutput bool) (AIResponse, error) {
	payload := map[string]any{
		"model":       config.Model,
		"messages":    messages,
		"temperature": 0.2,
		"max_tokens":  maxTokens,
		"stream":      false,
	}
	if disableThinking {
		payload["thinking"] = map[string]string{"type": "disabled"}
	}
	if jsonOutput {
		payload["response_format"] = map[string]string{"type": "json_object"}
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return AIResponse{}, fmt.Errorf("encode request: %w", err)
	}

	endpoint := strings.TrimRight(config.BaseURL, "/") + "/chat/completions"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return AIResponse{}, fmt.Errorf("create request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+config.APIKey)
	req.Header.Set("Content-Type", "application/json")

	resp, err := s.client.Do(req)
	if err != nil {
		return AIResponse{}, fmt.Errorf("无法连接 AI 服务：%w", err)
	}
	defer resp.Body.Close()

	responseBody, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return AIResponse{}, fmt.Errorf("read response: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return AIResponse{}, formatAPIError(resp.StatusCode, responseBody)
	}

	var decoded struct {
		Model   string `json:"model"`
		Choices []struct {
			Message struct {
				Role             string `json:"role"`
				Content          string `json:"content"`
				ReasoningContent string `json:"reasoning_content"`
			} `json:"message"`
			FinishReason string `json:"finish_reason"`
		} `json:"choices"`
		Usage struct {
			PromptTokens     int `json:"prompt_tokens"`
			CompletionTokens int `json:"completion_tokens"`
			TotalTokens      int `json:"total_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(responseBody, &decoded); err != nil {
		return AIResponse{}, fmt.Errorf("解析 AI 返回内容失败：%w", err)
	}
	if len(decoded.Choices) == 0 {
		return AIResponse{}, errors.New("AI 没有返回有效内容")
	}
	choice := decoded.Choices[0]
	if strings.TrimSpace(choice.Message.Content) == "" {
		if strings.TrimSpace(choice.Message.ReasoningContent) != "" {
			if choice.FinishReason == "length" {
				return AIResponse{}, errReasoningBudgetExhausted
			}
			return AIResponse{}, errReasoningOnly
		}
		return AIResponse{}, errors.New("AI 没有返回有效内容")
	}

	return AIResponse{
		Content: strings.Trim(choice.Message.Content, "\r\n"),
		Model:   decoded.Model,
		Usage: Usage{
			PromptTokens:     decoded.Usage.PromptTokens,
			CompletionTokens: decoded.Usage.CompletionTokens,
			TotalTokens:      decoded.Usage.TotalTokens,
		},
	}, nil
}

func (s *AIService) currentConfig() AIConfig {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.config
}

func (s *AIService) mergeConfig(input AIConfig) AIConfig {
	current := s.currentConfig()
	input = normaliseConfig(input)
	if input.APIKey == "" {
		input.APIKey = current.APIKey
	}
	return input
}

func (s *AIService) loadConfig() error {
	body, err := os.ReadFile(s.configPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read AI config: %w", err)
	}
	var config AIConfig
	if err := json.Unmarshal(body, &config); err != nil {
		return fmt.Errorf("parse AI config: %w", err)
	}
	config = normaliseConfig(config)
	if envKey := strings.TrimSpace(os.Getenv("DEEPSEEK_API_KEY")); envKey != "" {
		config.APIKey = envKey
	}
	s.config = config
	return nil
}

func (s *AIService) loadTranslationCache() error {
	body, err := os.ReadFile(s.cachePath)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read translation cache: %w", err)
	}
	var entries map[string]TranslationCacheEntry
	if err := json.Unmarshal(body, &entries); err != nil {
		return fmt.Errorf("parse translation cache: %w", err)
	}
	if entries != nil {
		s.translationCache = entries
	}
	return nil
}

func (s *AIService) cachedTranslation(key string) (TranslationCacheEntry, bool) {
	s.cacheMu.RLock()
	defer s.cacheMu.RUnlock()
	entry, ok := s.translationCache[key]
	return entry, ok
}

func (s *AIService) storeTranslation(key string, entry TranslationCacheEntry) error {
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	// Keep the cache bounded. Removing the oldest entry is inexpensive at this scale.
	if len(s.translationCache) >= 500 {
		oldestKey := ""
		var oldestTime time.Time
		for candidateKey, candidate := range s.translationCache {
			if oldestKey == "" || candidate.CreatedAt.Before(oldestTime) {
				oldestKey = candidateKey
				oldestTime = candidate.CreatedAt
			}
		}
		delete(s.translationCache, oldestKey)
	}
	s.translationCache[key] = entry
	if err := writeJSONFile(s.cachePath, s.translationCache); err != nil {
		delete(s.translationCache, key)
		return fmt.Errorf("save translation cache: %w", err)
	}
	return nil
}

func translationCacheKey(config AIConfig, target, content string) string {
	value := strings.Join([]string{
		"terminal-grid-v4-json-blocks",
		config.Provider,
		config.BaseURL,
		config.Model,
		strings.TrimSpace(target),
		strings.TrimSpace(content),
	}, "\x00")
	return fmt.Sprintf("%x", sha256.Sum256([]byte(value)))
}

func extractTranslationUnits(content string) ([]string, []translationUnit) {
	lines := strings.Split(strings.ReplaceAll(content, "\r\n", "\n"), "\n")
	units := make([]translationUnit, 0, len(lines))
	for row, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || isTerminalMapLine(trimmed) {
			continue
		}
		blocks := translationBlockSeparator.Split(trimmed, -1)
		for block, text := range blocks {
			text = strings.TrimSpace(text)
			if text == "" {
				continue
			}
			units = append(units, translationUnit{
				Key:   fmt.Sprintf("r%03db%02d", row, block),
				Row:   row,
				Block: block,
				Text:  text,
			})
		}
	}
	return lines, units
}

func rebuildTranslatedScreen(lines []string, units []translationUnit, raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if strings.HasPrefix(raw, "```") {
		raw = strings.TrimPrefix(raw, "```json")
		raw = strings.TrimPrefix(raw, "```")
		raw = strings.TrimSuffix(raw, "```")
		raw = strings.TrimSpace(raw)
	}
	var translated map[string]string
	if err := json.Unmarshal([]byte(raw), &translated); err != nil {
		return "", fmt.Errorf("AI 返回的翻译格式无效：%w", err)
	}

	rowBlocks := make(map[int][]string)
	var missing []string
	for _, unit := range units {
		value := strings.TrimSpace(strings.NewReplacer("\r", " ", "\n", " ").Replace(translated[unit.Key]))
		if value == "" {
			missing = append(missing, unit.Key)
			continue
		}
		blocks := rowBlocks[unit.Row]
		for len(blocks) <= unit.Block {
			blocks = append(blocks, "")
		}
		blocks[unit.Block] = value
		rowBlocks[unit.Row] = blocks
	}
	if len(missing) > 0 {
		return "", fmt.Errorf("AI 漏掉了 %d 个文本块，请自动重试", len(missing))
	}

	output := make([]string, len(lines))
	for row, source := range lines {
		if blocks, ok := rowBlocks[row]; ok {
			output[row] = strings.Join(blocks, "  ")
		} else {
			output[row] = source
		}
	}
	return strings.Join(output, "\n"), nil
}

func isTerminalMapLine(line string) bool {
	letters, symbols := 0, 0
	for _, character := range line {
		switch {
		case (character >= 'A' && character <= 'Z') || (character >= 'a' && character <= 'z'):
			letters++
		case strings.ContainsRune("|+-#.@<>_^{}[]`", character):
			symbols++
		}
	}
	return ((strings.HasPrefix(line, "|") || strings.HasSuffix(line, "|")) && symbols >= 2) || (symbols >= 3 && letters <= 4)
}

func normaliseConfig(config AIConfig) AIConfig {
	config.Provider = strings.ToLower(strings.TrimSpace(config.Provider))
	config.BaseURL = strings.TrimRight(strings.TrimSpace(config.BaseURL), "/")
	config.Model = strings.TrimSpace(config.Model)
	config.APIKey = strings.TrimSpace(config.APIKey)
	config.TargetLanguage = strings.TrimSpace(config.TargetLanguage)
	if config.Provider == "" {
		config.Provider = "deepseek"
	}
	if config.BaseURL == "" {
		config.BaseURL = defaultBaseURL
	}
	if config.Model == "" {
		config.Model = defaultModel
	}
	if config.TargetLanguage == "" {
		config.TargetLanguage = "简体中文"
	}
	return config
}

func validateConfig(config AIConfig, requireKey bool) error {
	if config.Provider != "deepseek" {
		return fmt.Errorf("暂不支持 AI 平台 %q", config.Provider)
	}
	parsed, err := url.Parse(config.BaseURL)
	if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") || parsed.Host == "" {
		return errors.New("API 地址无效")
	}
	if config.Model == "" {
		return errors.New("模型不能为空")
	}
	if requireKey && config.APIKey == "" {
		return errors.New("请先在设置中填写 DeepSeek API Key")
	}
	return nil
}

func publicConfig(config AIConfig) PublicAIConfig {
	return PublicAIConfig{
		Provider:       config.Provider,
		BaseURL:        config.BaseURL,
		Model:          config.Model,
		TargetLanguage: config.TargetLanguage,
		HasAPIKey:      config.APIKey != "",
	}
}

func writeJSONFile(path string, value any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fmt.Errorf("create config directory: %w", err)
	}
	body, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return fmt.Errorf("encode config: %w", err)
	}
	if err := os.WriteFile(path, body, 0o600); err != nil {
		return fmt.Errorf("save config: %w", err)
	}
	return nil
}

func formatAPIError(status int, body []byte) error {
	var decoded struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	message := ""
	if json.Unmarshal(body, &decoded) == nil {
		message = strings.TrimSpace(decoded.Error.Message)
	}
	if message == "" {
		message = strings.TrimSpace(string(body))
	}
	message = truncate(message, 500)
	if status == http.StatusUnauthorized {
		return errors.New("DeepSeek API Key 无效或已过期")
	}
	if status == http.StatusTooManyRequests {
		return errors.New("DeepSeek 请求过于频繁或账户余额不足")
	}
	return fmt.Errorf("AI 服务返回 %d：%s", status, message)
}

func truncate(value string, limit int) string {
	runes := []rune(value)
	if len(runes) <= limit {
		return value
	}
	return string(runes[:limit]) + "\n……（内容已截断）"
}
