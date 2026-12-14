package server

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/bogdanlinitskiy/claude-inbox/internal/state"
)

// imageExts are the files the screenshot button attaches; anything else in the folder is ignored.
var imageExts = map[string]bool{".png": true, ".jpg": true, ".jpeg": true, ".webp": true}

const noScreenshot = "No screenshot found."

// screenshotInfo is the newest screenshot: the page shows it by name and sends its path to the session.
type screenshotInfo struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	TakenAt string `json:"takenAt"`
}

func (s *Server) latestScreenshot(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Screenshots == "" {
		writeError(w, http.StatusNotFound, codeNotFound, "No screenshots folder is set.")
		return
	}
	entries, err := os.ReadDir(s.cfg.Screenshots)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		s.serverError(w, r, err)
		return
	}
	var newest os.FileInfo
	for _, e := range entries {
		if !e.Type().IsRegular() || !imageExts[strings.ToLower(filepath.Ext(e.Name()))] {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		if newest == nil || info.ModTime().After(newest.ModTime()) {
			newest = info
		}
	}
	if newest == nil {
		writeError(w, http.StatusNotFound, codeNotFound, noScreenshot)
		return
	}
	writeJSON(w, http.StatusOK, screenshotInfo{
		Name:    newest.Name(),
		Path:    filepath.Join(s.cfg.Screenshots, newest.Name()),
		TakenAt: state.FormatTime(newest.ModTime().UTC().Truncate(time.Second)),
	})
}

// screenshot serves one image of the folder, for the thumbnail. Only a plain image name is served, so the path
// cannot leave the folder.
func (s *Server) screenshot(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if s.cfg.Screenshots == "" || name != filepath.Base(name) || strings.HasPrefix(name, ".") || !imageExts[strings.ToLower(filepath.Ext(name))] {
		writeError(w, http.StatusNotFound, codeNotFound, noScreenshot)
		return
	}
	path := filepath.Join(s.cfg.Screenshots, name)
	if info, err := os.Lstat(path); err != nil || !info.Mode().IsRegular() {
		writeError(w, http.StatusNotFound, codeNotFound, noScreenshot)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	http.ServeFile(w, r, path)
}
