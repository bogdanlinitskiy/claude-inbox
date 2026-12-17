package server

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestSuggestions(t *testing.T) {
	f := newFixture()

	w := f.do(request(http.MethodGet, "/api/commands?session="+sessionID, ""))
	assert.Equal(t, http.StatusOK, w.Code)
	assert.JSONEq(t, `[{"name":"compact","source":"Built-in"}]`, w.Body.String())

	w = f.do(request(http.MethodGet, "/api/files?q=guide&session="+sessionID, ""))
	assert.Equal(t, http.StatusOK, w.Code)
	assert.JSONEq(t, `["docs/guide.md"]`, w.Body.String())

	for _, path := range []string{"/api/commands", "/api/files"} {
		assert.Equal(t, http.StatusNotFound, f.do(request(http.MethodGet, path+"?session=unknown1", "")).Code, path)
		assert.Equal(t, http.StatusBadRequest, f.do(request(http.MethodGet, path+"?dir=/etc", "")).Code, path)
	}
}
