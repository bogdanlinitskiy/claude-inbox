package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func screenshotFolder(t *testing.T, files map[string]time.Time) string {
	t.Helper()
	dir := t.TempDir()
	for name, at := range files {
		path := filepath.Join(dir, name)
		require.NoError(t, os.WriteFile(path, []byte(name), 0o600))
		require.NoError(t, os.Chtimes(path, at, at))
	}
	return dir
}

func TestLatestScreenshot(t *testing.T) {
	now := time.Now()
	newest := "Screenshot 2.png"
	dir := screenshotFolder(t, map[string]time.Time{
		"Screenshot 1.png": now.Add(-time.Hour),
		newest:             now.Add(-time.Minute),
		"notes.txt":        now,
	})
	f := newFixture()
	f.srv.cfg.Screenshots = dir

	w := f.do(request(http.MethodGet, "/api/screenshots/latest", ""))

	require.Equal(t, http.StatusOK, w.Code)
	var got screenshotInfo
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	assert.Equal(t, newest, got.Name)
	assert.Equal(t, filepath.Join(dir, newest), got.Path)
}

func TestLatestScreenshotNone(t *testing.T) {
	for name, dir := range map[string]string{"no folder set": "", "empty folder": t.TempDir(), "missing folder": "/nonexistent"} {
		t.Run(name, func(t *testing.T) {
			f := newFixture()
			f.srv.cfg.Screenshots = dir

			w := f.do(request(http.MethodGet, "/api/screenshots/latest", ""))

			assert.Equal(t, http.StatusNotFound, w.Code)
		})
	}
}

func TestScreenshotServesOnlyImagesOfTheFolder(t *testing.T) {
	image := "Screenshot.png"
	dir := screenshotFolder(t, map[string]time.Time{image: time.Now(), "notes.txt": time.Now()})
	require.NoError(t, os.Symlink("/etc/hostname", filepath.Join(dir, "link.png")))
	f := newFixture()
	f.srv.cfg.Screenshots = dir

	ok := f.do(request(http.MethodGet, "/api/screenshots/"+image, ""))

	assert.Equal(t, http.StatusOK, ok.Code)
	assert.Equal(t, image, ok.Body.String())
	for _, name := range []string{"notes.txt", "link.png", "missing.png", "..%2Fsecret.png"} {
		w := f.do(request(http.MethodGet, "/api/screenshots/"+name, ""))
		assert.Equal(t, http.StatusNotFound, w.Code, name)
	}
}
