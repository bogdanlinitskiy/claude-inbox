package session

import (
	"context"
	"errors"
	"path/filepath"

	"github.com/bogdanlinitskiy/claude-inbox/internal/complete"
	"github.com/bogdanlinitskiy/claude-inbox/internal/gitdiff"
	"github.com/bogdanlinitskiy/claude-inbox/internal/transcript"
)

// Place is where a message is being written: a session by its id, or the folder a new one would start in.
type Place struct {
	Session string
	Dir     string
}

// folderOf returns the folder of p, and the conversation a session holds there. A folder has to be one a session can
// start in, so the page reads no other.
func (m *Manager) folderOf(p Place) (dir, claudeSessionID string, err error) {
	if p.Session != "" {
		info, err := m.Get(p.Session)
		return info.Dir, info.ClaudeSessionID, err
	}
	repo, err := m.repoAt(p.Dir)
	return repo.Dir, "", err
}

// Commands lists the slash commands a message at p can start with.
func (m *Manager) Commands(p Place) ([]complete.Command, error) {
	dir, claudeSessionID, err := m.folderOf(p)
	if err != nil {
		return nil, err
	}
	if m.cfg.Transcripts == "" {
		return complete.Commands("", dir, nil), nil
	}
	var listed []complete.Listed
	if claudeSessionID != "" {
		skills, err := transcript.ReadSkills(m.cfg.Transcripts, claudeSessionID)
		if err != nil && !errors.Is(err, transcript.ErrNotFound) {
			return nil, err
		}
		for _, s := range skills {
			listed = append(listed, complete.Listed(s))
		}
	}
	return complete.Commands(filepath.Dir(m.cfg.Transcripts), dir, listed), nil
}

// Files lists the files a message at p can mention that query finds, best first.
func (m *Manager) Files(ctx context.Context, p Place, query string) ([]string, error) {
	dir, _, err := m.folderOf(p)
	if err != nil {
		return nil, err
	}
	if dir == "" {
		return []string{}, nil
	}
	files, err := gitdiff.Files(ctx, dir)
	if err != nil {
		// Not a repository, such as a workspace of many.
		files = complete.Walk(ctx, dir)
	}
	return complete.Match(files, query), nil
}
