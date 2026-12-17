package transcript

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"
)

const typeSkillListing = "skill_listing"

// Skill is one skill Claude Code told Claude about.
type Skill struct {
	Name        string
	Description string
}

// ReadSkills returns the skills listed to Claude in the conversation with the given id, in order. Claude Code writes
// the list with the first message and later adds to it, so the whole file is read, but only those lines are decoded.
func ReadSkills(root, id string) ([]Skill, error) {
	path, err := pathOf(root, id)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("open transcript: %w", err)
	}
	defer func() { _ = f.Close() }()
	var list []Skill
	r := bufio.NewReaderSize(f, scanChunk)
	for {
		raw, err := r.ReadBytes('\n')
		if bytes.Contains(raw, []byte(typeSkillListing)) {
			list = addSkills(list, raw)
		}
		if errors.Is(err, io.EOF) {
			return list, nil
		}
		if err != nil {
			return nil, fmt.Errorf("read transcript: %w", err)
		}
	}
}

// addSkills adds the skills of one listing to list; an initial listing starts it over.
func addSkills(list []Skill, raw []byte) []Skill {
	var l struct {
		Type       string `json:"type"`
		Attachment struct {
			Type      string   `json:"type"`
			Content   string   `json:"content"`
			Names     []string `json:"names"`
			IsInitial bool     `json:"isInitial"`
		} `json:"attachment"`
	}
	if json.Unmarshal(raw, &l) != nil || l.Type != typeAttachment || l.Attachment.Type != typeSkillListing {
		return list
	}
	if l.Attachment.IsInitial {
		list = nil
	}
	for line := range strings.Lines(l.Attachment.Content) {
		item, ok := strings.CutPrefix(strings.TrimSpace(line), "- ")
		if !ok {
			continue
		}
		// "name: description", where a plugin's skill has a colon of its own in the name: "plugin:skill: …".
		name, description, _ := strings.Cut(item, ": ")
		// The name a skill gives itself follows the one it is called by, in brackets, where they differ.
		name, _, _ = strings.Cut(name, " (")
		// A description can have a list of its own.
		if len(l.Attachment.Names) > 0 && !slices.Contains(l.Attachment.Names, name) {
			continue
		}
		if i := slices.IndexFunc(list, func(s Skill) bool { return s.Name == name }); i >= 0 {
			list[i].Description = description
			continue
		}
		list = append(list, Skill{Name: name, Description: description})
	}
	return list
}
