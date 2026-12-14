package gitdiff

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

// pullsLimit: a ticket's own pull requests, and the ones that mention it, fit in this many.
const pullsLimit = 20

// Pull is a pull request that names a ticket, as an input to pick: Ref is owner/repo#number.
type Pull struct {
	Ref       string `json:"ref"`
	Title     string `json:"title"`
	State     string `json:"state"`
	UpdatedAt string `json:"updatedAt"`
}

// TicketPulls finds the pull requests whose text names ticket, most recently updated first. The search stays
// with the owner of dir's GitHub repository when it has one, so the ticket id does not match strangers' text.
func TicketPulls(ctx context.Context, dir, ticket string) ([]Pull, error) {
	args := []string{"search", "prs", ticket, "--sort", "updated", "--limit", strconv.Itoa(pullsLimit),
		"--json", "repository,number,title,state,updatedAt"}
	if owner, err := output(ctx, dir, "gh", "repo", "view", "--json", "owner", "--jq", ".owner.login"); err == nil {
		args = append(args, "--owner", strings.TrimSpace(owner))
	}
	out, err := output(ctx, dir, "gh", args...)
	if err != nil {
		return nil, err
	}
	return parsePulls([]byte(out))
}

func parsePulls(data []byte) ([]Pull, error) {
	var found []struct {
		Repository struct {
			NameWithOwner string `json:"nameWithOwner"`
		} `json:"repository"`
		Number    int    `json:"number"`
		Title     string `json:"title"`
		State     string `json:"state"`
		UpdatedAt string `json:"updatedAt"`
	}
	if err := json.Unmarshal(data, &found); err != nil {
		return nil, fmt.Errorf("read gh search: %w", err)
	}
	pulls := make([]Pull, 0, len(found))
	for _, p := range found {
		pulls = append(pulls, Pull{
			Ref:       fmt.Sprintf("%s#%d", p.Repository.NameWithOwner, p.Number),
			Title:     p.Title,
			State:     p.State,
			UpdatedAt: strings.Replace(strings.TrimSuffix(p.UpdatedAt, "Z"), "T", " ", 1),
		})
	}
	return pulls, nil
}
