package complete

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func write(t *testing.T, path, content string) {
	t.Helper()
	require.NoError(t, os.MkdirAll(filepath.Dir(path), 0o755))
	require.NoError(t, os.WriteFile(path, []byte(content), 0o600))
}

func byName(list []Command) map[string]Command {
	m := map[string]Command{}
	for _, c := range list {
		m[c.Name] = c
	}
	return m
}

func TestCommandsFromEverySource(t *testing.T) {
	root := t.TempDir()
	claude, repo := filepath.Join(root, "claude"), filepath.Join(root, "repo")
	dir := filepath.Join(repo, "api")
	require.NoError(t, os.MkdirAll(filepath.Join(repo, ".git"), 0o755))
	require.NoError(t, os.MkdirAll(dir, 0o755))
	write(t, filepath.Join(repo, ".claude", "commands", "deploy.md"), "Deploy to $ARGUMENTS\n\nThen check it.")
	write(t, filepath.Join(repo, ".claude", "commands", "db", "seed.md"), "---\ndescription: Fill the database\nargument-hint: \"[rows]\"\n---\n")
	write(t, filepath.Join(claude, "commands", "deploy.md"), "---\ndescription: Not this one\n---\n")
	write(t, filepath.Join(claude, "skills", "polish", "SKILL.md"), "---\nname: polish\ndescription: Use it: before shipping\n---\n")
	write(t, filepath.Join(claude, "skills", "background", "SKILL.md"), "---\ndescription: Claude only\nuser-invocable: false\n---\n")
	for _, name := range []string{"lint", "off", "elsewhere"} {
		write(t, filepath.Join(root, name, "skills", "run", "SKILL.md"), "---\ndescription: >-\n  Runs\n  "+name+"\n---\n")
	}
	write(t, filepath.Join(claude, "settings.json"), `{"enabledPlugins":{"lint@shop":true,"off@shop":true,"elsewhere@shop":true}}`)
	write(t, filepath.Join(repo, ".claude", "settings.json"), `{"enabledPlugins":{"off@shop":false}}`)
	write(t, filepath.Join(claude, "plugins", "installed_plugins.json"), `{"version":2,"plugins":{
		"lint@shop":[{"scope":"user","installPath":`+quoted(filepath.Join(root, "lint"))+`}],
		"off@shop":[{"scope":"user","installPath":`+quoted(filepath.Join(root, "off"))+`}],
		"elsewhere@shop":[{"scope":"project","projectPath":`+quoted(filepath.Join(root, "other"))+`,"installPath":`+quoted(filepath.Join(root, "elsewhere"))+`}]}}`)

	got := byName(Commands(claude, dir, []Listed{
		{Name: "polish", Description: "listed"}, {Name: "background", Description: "listed"},
		{Name: "loop", Description: "Run on an interval"}, {Name: "docs:write", Description: "Write docs"},
	}))

	assert.Equal(t, Command{Name: "deploy", Description: "Deploy to $ARGUMENTS", Source: SourceProject}, got["deploy"])
	assert.Equal(t, Command{Name: "db:seed", Description: "Fill the database", Hint: "[rows]", Source: SourceProject}, got["db:seed"])
	assert.Equal(t, Command{Name: "polish", Description: "Use it: before shipping", Source: SourceUser}, got["polish"])
	assert.Equal(t, Command{Name: "lint:run", Description: "Runs lint", Source: "lint"}, got["lint:run"])
	assert.Equal(t, Command{Name: "loop", Description: "Run on an interval", Source: SourceBuiltIn}, got["loop"])
	assert.Equal(t, Command{Name: "docs:write", Description: "Write docs", Source: "docs"}, got["docs:write"])
	assert.True(t, got["model"].Screen)
	for _, name := range []string{"background", "off:run", "elsewhere:run"} {
		assert.NotContains(t, got, name)
	}
}

func quoted(path string) string { return `"` + filepath.ToSlash(path) + `"` }

func TestCommandsWithoutAnyFolder(t *testing.T) {
	assert.Equal(t, builtIn, Commands("", "", nil))
}

func TestMatchRanksNamesFirst(t *testing.T) {
	files := []string{"README.md", "docs/guide.md", "internal/server/git.go", "internal/server/server.go", "web/js/quick.js"}

	assert.Equal(t, []string{"internal/server/", "internal/server/server.go", "internal/server/git.go"}, Match(files, "server"))
	assert.Equal(t, []string{"docs/guide.md"}, Match(files, "docs/"), "an open folder lists what it holds")
	assert.Equal(t, []string{"docs/guide.md"}, Match(files, "GUIDE"))
	assert.Equal(t, []string{"web/js/quick.js"}, Match(files, "wjq"))
	assert.Equal(t, []string{"README.md", "docs/", "internal/", "web/"}, Match(files, "")[:4])
	assert.Empty(t, Match(files, "nothing"))
	assert.NotNil(t, Match(nil, ""), "the page gets a list, not null")
}

func TestWalkSkipsHiddenAndGenerated(t *testing.T) {
	dir := t.TempDir()
	for _, f := range []string{"a/b/deep.txt", "top.txt", ".git/config", "a/node_modules/x.js"} {
		write(t, filepath.Join(dir, filepath.FromSlash(f)), "")
	}

	assert.Equal(t, []string{"top.txt", "a/b/deep.txt"}, Walk(context.Background(), dir))
}
