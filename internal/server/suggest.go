package server

import (
	"context"
	"net/http"
	"time"

	"github.com/bogdanlinitskiy/claude-inbox/internal/session"
)

// filesTimeout: the list is for someone typing, so a slow folder answers with what was found so far.
const filesTimeout = 3 * time.Second

// placeOf reads where the message is written: ?session=<id>, or ?dir=<folder> for a session not started yet.
func placeOf(r *http.Request) session.Place {
	q := r.URL.Query()
	return session.Place{Session: q.Get("session"), Dir: q.Get("dir")}
}

func (s *Server) commands(w http.ResponseWriter, r *http.Request) {
	list, err := s.cfg.Sessions.Commands(placeOf(r))
	if err != nil {
		s.sessionError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) files(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), filesTimeout)
	defer cancel()
	list, err := s.cfg.Sessions.Files(ctx, placeOf(r), r.URL.Query().Get("q"))
	if err != nil {
		s.sessionError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}
