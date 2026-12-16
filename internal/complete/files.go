package complete

import (
	"cmp"
	"context"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
)

const (
	// maxFiles is how many files one question gets back: more than anyone reads before typing another letter.
	maxFiles = 50
	// maxWalk bounds the look through a folder that is no git repository, such as a workspace of many.
	maxWalk = 20000
)

// walkSkip are folders of generated or fetched files. Git's own ignore rules cover them in a repository.
var walkSkip = map[string]bool{"node_modules": true, "vendor": true, "target": true, "dist": true, "build": true}

// Match returns the files, and the folders holding them (with a slash at the end), that query finds, best first: a
// name or path that starts with it, then a name, then a path that has it, then its letters in order. Without a query
// it is what is nearest the top. files are slash-separated paths.
func Match(files []string, query string) []string {
	type hit struct {
		path        string
		rank, depth int
	}
	q := strings.ToLower(query)
	var hits []hit
	add := func(p string) {
		if rank, ok := rankOf(strings.ToLower(p), q); ok {
			hits = append(hits, hit{path: p, rank: rank, depth: strings.Count(strings.TrimSuffix(p, "/"), "/")})
		}
	}
	folders := map[string]bool{}
	for _, f := range files {
		add(f)
		for dir := path.Dir(f); dir != "." && dir != "/" && !folders[dir]; dir = path.Dir(dir) {
			folders[dir] = true
			add(dir + "/")
		}
	}
	slices.SortFunc(hits, func(a, b hit) int {
		return cmp.Or(cmp.Compare(a.rank, b.rank), cmp.Compare(a.depth, b.depth), cmp.Compare(a.path, b.path))
	})
	found := make([]string, 0, min(len(hits), maxFiles))
	for _, h := range hits[:min(len(hits), maxFiles)] {
		found = append(found, h.path)
	}
	return found
}

func rankOf(p, q string) (int, bool) {
	name := path.Base(p)
	switch {
	case strings.HasPrefix(name, q), strings.HasPrefix(p, q):
		// The folder named in full is open already; what it holds is what is asked for.
		return 0, p != q || !strings.HasSuffix(p, "/")
	case strings.Contains(name, q):
		return 1, true
	case strings.Contains(p, q):
		return 2, true
	}
	rest := p
	for _, r := range q {
		i := strings.IndexRune(rest, r)
		if i < 0 {
			return 0, false
		}
		rest = rest[i+len(string(r)):]
	}
	return 3, true
}

// Walk lists the files under dir, the nearest folders first, for a folder git cannot list. It leaves out hidden
// folders and stops after maxWalk entries or when ctx ends.
func Walk(ctx context.Context, dir string) []string {
	var files []string
	seen := 0
	for queue := []string{""}; len(queue) > 0; queue = queue[1:] {
		entries, err := os.ReadDir(filepath.Join(dir, filepath.FromSlash(queue[0])))
		if err != nil {
			continue
		}
		for _, e := range entries {
			seen++
			if seen > maxWalk || ctx.Err() != nil {
				return files
			}
			name := e.Name()
			switch {
			case e.IsDir() && (strings.HasPrefix(name, ".") || walkSkip[name]):
			case e.IsDir():
				queue = append(queue, path.Join(queue[0], name))
			default:
				files = append(files, path.Join(queue[0], name))
			}
		}
	}
	return files
}
