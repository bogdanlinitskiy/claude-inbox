// Package complete lists what a message to Claude Code can name: its slash commands and the files of its folder
// (docs/architecture.md, "Suggestions").
package complete

import (
	"cmp"
	"encoding/json"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// Where a command comes from; a plugin's commands carry the plugin's name instead.
const (
	SourceProject = "This project"
	SourceUser    = "Yours"
	SourceBuiltIn = "Built-in"
)

const (
	skillFile  = "SKILL.md"
	commandExt = ".md"
	// maxFrontmatter bounds how much of a command's file is read: its head names and describes it.
	maxFrontmatter = 16 << 10
)

// Command is one slash command, without the slash. Hint is what it takes after its name. Screen: sent on
// its own, it opens a screen or prints something that shows in the terminal alone.
type Command struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Hint        string `json:"hint,omitempty"`
	Source      string `json:"source"`
	Screen      bool   `json:"screen,omitempty"`
}

// Listed is a skill Claude Code told Claude about in a conversation.
type Listed struct {
	Name        string
	Description string
}

// Commands returns the slash commands a session in dir offers: the project's, the user's, the installed plugins',
// those Claude Code listed in the conversation, and the built-in ones. claudeDir is ~/.claude; either folder may be
// empty. What cannot be read is left out, since the rest of the list still helps.
func Commands(claudeDir, dir string, listed []Listed) []Command {
	b := builder{seen: map[string]bool{}}
	for _, folder := range projectFolders(dir) {
		b.addFolder(filepath.Join(folder, ".claude"), SourceProject, "")
	}
	if claudeDir != "" {
		b.addFolder(claudeDir, SourceUser, "")
		for _, p := range plugins(claudeDir, dir) {
			b.addFolder(p.path, p.name, p.name+":")
		}
	}
	for _, l := range listed {
		source := SourceBuiltIn
		if plugin, _, ok := strings.Cut(l.Name, ":"); ok {
			source = plugin
		}
		b.add(Command{Name: l.Name, Description: l.Description, Source: source})
	}
	for _, c := range builtIn {
		b.add(c)
	}
	return b.list
}

type builder struct {
	list []Command
	// seen holds hidden commands too: the first source of a name decides, as in Claude Code.
	seen map[string]bool
}

func (b *builder) add(c Command) {
	if c.Name == "" || b.seen[c.Name] {
		return
	}
	b.seen[c.Name] = true
	b.list = append(b.list, c)
}

// addFolder adds skills/<name>/SKILL.md and commands/**/<name>.md under root, by name.
func (b *builder) addFolder(root, source, prefix string) {
	files := map[string]string{}
	commands := filepath.Join(root, "commands")
	_ = filepath.WalkDir(commands, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || filepath.Ext(path) != commandExt {
			return nil //nolint:nilerr // an unreadable folder only leaves its commands out
		}
		rel, err := filepath.Rel(commands, strings.TrimSuffix(path, commandExt))
		if err == nil {
			files[strings.ReplaceAll(filepath.ToSlash(rel), "/", ":")] = path
		}
		return nil
	})
	// A skill wins over a command of the same name.
	skills, _ := filepath.Glob(filepath.Join(root, "skills", "*", skillFile))
	for _, path := range skills {
		files[filepath.Base(filepath.Dir(path))] = path
	}
	for _, name := range slices.Sorted(maps.Keys(files)) {
		meta, ok := readMeta(files[name])
		if !ok {
			continue
		}
		if meta["user-invocable"] == "false" {
			b.seen[prefix+name] = true
			continue
		}
		b.add(Command{Name: prefix + name, Description: meta["description"], Hint: meta["argument-hint"], Source: source})
	}
}

// projectFolders are dir and the folders above it up to its repository's root, nearest first: Claude Code reads the
// .claude of each. Outside a repository it is dir alone.
func projectFolders(dir string) []string {
	if dir == "" {
		return nil
	}
	var folders []string
	for at := filepath.Clean(dir); ; at = filepath.Dir(at) {
		folders = append(folders, at)
		if _, err := os.Stat(filepath.Join(at, ".git")); err == nil {
			return folders
		}
		if at == filepath.Dir(at) {
			return folders[:1]
		}
	}
}

type plugin struct {
	name string
	path string
}

// plugins are the installed plugins that are on for a session in dir, by name.
func plugins(claudeDir, dir string) []plugin {
	var installed struct {
		Plugins map[string][]struct {
			ProjectPath string `json:"projectPath"`
			InstallPath string `json:"installPath"`
		} `json:"plugins"`
	}
	if !readJSON(filepath.Join(claudeDir, "plugins", "installed_plugins.json"), &installed) {
		return nil
	}
	settings := []string{filepath.Join(claudeDir, "settings.json")}
	for _, folder := range slices.Backward(projectFolders(dir)) {
		settings = append(settings, filepath.Join(folder, ".claude", "settings.json"), filepath.Join(folder, ".claude", "settings.local.json"))
	}
	enabled := map[string]bool{}
	for _, path := range settings {
		var s struct {
			EnabledPlugins map[string]any `json:"enabledPlugins"`
		}
		if !readJSON(path, &s) {
			continue
		}
		for id, on := range s.EnabledPlugins {
			enabled[id] = on != false
		}
	}
	var list []plugin
	for id, installs := range installed.Plugins {
		if !enabled[id] {
			continue
		}
		for _, in := range installs {
			if in.InstallPath == "" || (in.ProjectPath != "" && !within(dir, in.ProjectPath)) {
				continue
			}
			name, _, _ := strings.Cut(id, "@")
			list = append(list, plugin{name: name, path: in.InstallPath})
			break
		}
	}
	slices.SortFunc(list, func(a, b plugin) int { return cmp.Compare(a.name, b.name) })
	return list
}

func within(dir, root string) bool {
	rel, err := filepath.Rel(root, dir)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func readJSON(path string, v any) bool {
	buf, err := os.ReadFile(path)
	return err == nil && json.Unmarshal(buf, v) == nil
}
