package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestTranslationCacheKeyIncludesLanguageAndModel(t *testing.T) {
	base := defaultConfig()
	base.APIKey = "test-key"

	first := translationCacheKey(base, "简体中文", "You see a potion.")
	if first != translationCacheKey(base, " 简体中文 ", " You see a potion. ") {
		t.Fatal("cache key should ignore surrounding whitespace")
	}
	if first == translationCacheKey(base, "日本語", "You see a potion.") {
		t.Fatal("cache key must include target language")
	}

	otherModel := base
	otherModel.Model = "deepseek-reasoner"
	if first == translationCacheKey(otherModel, "简体中文", "You see a potion.") {
		t.Fatal("cache key must include model")
	}
}

func TestTranslateReturnsPersistentCacheWithoutAPIKey(t *testing.T) {
	tempDir := t.TempDir()
	service := &AIService{
		config:           defaultConfig(),
		translationCache: make(map[string]TranslationCacheEntry),
		cachePath:        filepath.Join(tempDir, "translation-cache.json"),
		client:           &http.Client{Timeout: time.Second},
	}
	service.config.APIKey = ""

	request := TranslateRequest{Content: "You see a potion.", TargetLanguage: "简体中文"}
	key := translationCacheKey(service.config, request.TargetLanguage, request.Content)
	entry := TranslationCacheEntry{Content: "你看到一瓶药水。", Model: defaultModel, CreatedAt: time.Now()}
	if err := service.storeTranslation(key, entry); err != nil {
		t.Fatalf("store translation: %v", err)
	}

	reloaded := &AIService{
		config:           service.config,
		translationCache: make(map[string]TranslationCacheEntry),
		cachePath:        service.cachePath,
		client:           service.client,
	}
	if err := reloaded.loadTranslationCache(); err != nil {
		t.Fatalf("load translation cache: %v", err)
	}

	response, err := reloaded.Translate(request)
	if err != nil {
		t.Fatalf("translate from cache: %v", err)
	}
	if !response.Cached {
		t.Fatal("expected cached response")
	}
	if response.Content != entry.Content {
		t.Fatalf("unexpected cached content: %q", response.Content)
	}
}

func TestClearTranslationCacheRemovesMemoryAndFile(t *testing.T) {
	tempDir := t.TempDir()
	service := &AIService{
		config:           defaultConfig(),
		translationCache: make(map[string]TranslationCacheEntry),
		cachePath:        filepath.Join(tempDir, "translation-cache.json"),
		client:           &http.Client{Timeout: time.Second},
	}
	if err := service.storeTranslation("test-key", TranslationCacheEntry{Content: "译文", Model: defaultModel, CreatedAt: time.Now()}); err != nil {
		t.Fatalf("store translation: %v", err)
	}
	if service.GetCacheStats().Entries != 1 {
		t.Fatal("expected one cached translation before clearing")
	}
	if err := service.ClearTranslationCache(); err != nil {
		t.Fatalf("clear translation cache: %v", err)
	}
	if service.GetCacheStats().Entries != 0 {
		t.Fatal("expected empty in-memory cache after clearing")
	}
	if _, err := os.Stat(service.cachePath); !os.IsNotExist(err) {
		t.Fatalf("expected cache file to be removed, got %v", err)
	}
}

func TestTranslateCallsAPIOnlyOnceForSameContent(t *testing.T) {
	var calls atomic.Int32
	var thinkingDisabled atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		calls.Add(1)
		var payload struct {
			Thinking struct {
				Type string `json:"type"`
			} `json:"thinking"`
		}
		if json.NewDecoder(request.Body).Decode(&payload) == nil && payload.Thinking.Type == "disabled" {
			thinkingDisabled.Store(true)
		}
		response.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprint(response, `{
			"model":"deepseek-chat",
			"choices":[{"message":{"role":"assistant","content":"{\"r000b00\":\"你看到一瓶药水。\"}"}}],
			"usage":{"prompt_tokens":12,"completion_tokens":8,"total_tokens":20}
		}`)
	}))
	defer server.Close()

	tempDir := t.TempDir()
	config := defaultConfig()
	config.BaseURL = server.URL
	config.APIKey = "test-key"
	service := &AIService{
		config:           config,
		translationCache: make(map[string]TranslationCacheEntry),
		cachePath:        filepath.Join(tempDir, "translation-cache.json"),
		client:           server.Client(),
	}
	request := TranslateRequest{Content: "You see a potion.", TargetLanguage: "简体中文"}

	first, err := service.Translate(request)
	if err != nil {
		t.Fatalf("first translation: %v", err)
	}
	second, err := service.Translate(request)
	if err != nil {
		t.Fatalf("cached translation: %v", err)
	}
	if first.Cached || !second.Cached {
		t.Fatalf("unexpected cache flags: first=%v second=%v", first.Cached, second.Cached)
	}
	if calls.Load() != 1 {
		t.Fatalf("expected one API call, got %d", calls.Load())
	}
	if !thinkingDisabled.Load() {
		t.Fatal("translation request should disable model thinking")
	}

	if _, err := service.Translate(TranslateRequest{Content: request.Content, TargetLanguage: "日本語"}); err != nil {
		t.Fatalf("translation in another language: %v", err)
	}
	if calls.Load() != 2 {
		t.Fatalf("new target language should make a new API call, got %d calls", calls.Load())
	}
}

func TestCompleteExplainsReasoningOnlyResponse(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		response.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprint(response, `{
			"model":"deepseek-v4-flash",
			"choices":[{"finish_reason":"length","message":{"role":"assistant","content":"","reasoning_content":"still reasoning"}}],
			"usage":{"prompt_tokens":12,"completion_tokens":2000,"total_tokens":2012}
		}`)
	}))
	defer server.Close()

	config := defaultConfig()
	config.BaseURL = server.URL
	config.APIKey = "test-key"
	service := &AIService{client: server.Client()}
	_, err := service.complete(t.Context(), config, []ChatMessage{{Role: "user", Content: "translate"}}, 32, false, false)
	if err == nil || !strings.Contains(err.Error(), "推理内容耗尽") {
		t.Fatalf("expected reasoning budget error, got %v", err)
	}
}

func TestChatRetriesWithoutThinkingAfterReasoningConsumesBudget(t *testing.T) {
	var calls atomic.Int32
	var firstMaxTokens atomic.Int64
	var fallbackMaxTokens atomic.Int64
	var fallbackThinkingDisabled atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		var payload struct {
			MaxTokens int64 `json:"max_tokens"`
			Thinking  struct {
				Type string `json:"type"`
			} `json:"thinking"`
		}
		if err := json.NewDecoder(request.Body).Decode(&payload); err != nil {
			t.Errorf("decode payload: %v", err)
		}
		call := calls.Add(1)
		response.Header().Set("Content-Type", "application/json")
		if call == 1 {
			firstMaxTokens.Store(payload.MaxTokens)
			_, _ = fmt.Fprint(response, `{
				"model":"deepseek-v4-flash",
				"choices":[{"finish_reason":"length","message":{"role":"assistant","content":"","reasoning_content":"long reasoning"}}],
				"usage":{"prompt_tokens":20,"completion_tokens":8192,"total_tokens":8212}
			}`)
			return
		}
		fallbackMaxTokens.Store(payload.MaxTokens)
		fallbackThinkingDisabled.Store(payload.Thinking.Type == "disabled")
		_, _ = fmt.Fprint(response, `{
			"model":"deepseek-v4-flash",
			"choices":[{"finish_reason":"stop","message":{"role":"assistant","content":"先观察周围，再向安全方向移动。","reasoning_content":""}}],
			"usage":{"prompt_tokens":24,"completion_tokens":18,"total_tokens":42}
		}`)
	}))
	defer server.Close()

	config := defaultConfig()
	config.BaseURL = server.URL
	config.APIKey = "test-key"
	config.Model = "deepseek-v4-flash"
	service := &AIService{config: config, client: server.Client()}
	response, err := service.Chat(ChatRequest{Question: "下一步怎么走？", GameContext: "@ is in a room."})
	if err != nil {
		t.Fatalf("chat fallback failed: %v", err)
	}
	if response.Content != "先观察周围，再向安全方向移动。" {
		t.Fatalf("unexpected fallback response: %q", response.Content)
	}
	if calls.Load() != 2 {
		t.Fatalf("expected two calls, got %d", calls.Load())
	}
	if firstMaxTokens.Load() != 32768 {
		t.Fatalf("unexpected first max_tokens: %d", firstMaxTokens.Load())
	}
	if fallbackMaxTokens.Load() != 8192 || !fallbackThinkingDisabled.Load() {
		t.Fatalf("fallback did not disable thinking: max_tokens=%d disabled=%v", fallbackMaxTokens.Load(), fallbackThinkingDisabled.Load())
	}
}

func TestRebuildTranslatedScreenKeepsEveryRowAndBlock(t *testing.T) {
	source := "Shall I pick for you? [ynq]\n\nNetHack 5.0  Turn 12\n|..@f..|\nHP:10  Pw:4"
	lines, units := extractTranslationUnits(source)
	raw := `{"r000b00":"要我为你选择吗？[ynq]","r002b00":"NetHack 5.0","r002b01":"回合 12","r004b00":"生命:10","r004b01":"法力:4"}`
	translated, err := rebuildTranslatedScreen(lines, units, raw)
	if err != nil {
		t.Fatalf("rebuild translation: %v", err)
	}
	outputLines := strings.Split(translated, "\n")
	if len(outputLines) != len(lines) {
		t.Fatalf("line count changed: got %d want %d", len(outputLines), len(lines))
	}
	if !strings.Contains(outputLines[0], "要我为你选择吗") {
		t.Fatalf("first line was lost: %q", outputLines[0])
	}
	if outputLines[3] != "|..@f..|" {
		t.Fatalf("map line changed: %q", outputLines[3])
	}
	if outputLines[4] != "生命:10  法力:4" {
		t.Fatalf("blocks were not reconstructed: %q", outputLines[4])
	}
}

func TestRebuildTranslatedScreenRejectsMissingBlock(t *testing.T) {
	lines, units := extractTranslationUnits("First line\nSecond line")
	_, err := rebuildTranslatedScreen(lines, units, `{"r000b00":"第一行"}`)
	if err == nil || !strings.Contains(err.Error(), "漏掉") {
		t.Fatalf("expected missing block error, got %v", err)
	}
}

func TestNormaliseConfigProvidesDeepSeekDefaults(t *testing.T) {
	config := normaliseConfig(AIConfig{})
	if config.Provider != "deepseek" || config.BaseURL != defaultBaseURL || config.Model != defaultModel {
		t.Fatalf("unexpected defaults: %#v", config)
	}
	if config.TargetLanguage != "简体中文" {
		t.Fatalf("unexpected target language: %q", config.TargetLanguage)
	}
}
