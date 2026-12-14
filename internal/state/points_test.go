package state

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestPoints(t *testing.T) {
	cases := []struct {
		name string
		msg  string
		want []Point
	}{
		{
			name: "numbered questions",
			msg:  "Two decisions:\n\n1. Keep the migration separate?\n2. Same sub-task for both?\n\nNext: you answer.",
			want: []Point{{N: 1, Text: "Keep the migration separate?"}, {N: 2, Text: "Same sub-task for both?"}},
		},
		{
			name: "statements are left out, numbers kept",
			msg:  "1. The tests pass.\n2. Push now?\n3. **Merge** after the review?",
			want: []Point{{N: 2, Text: "Push now?"}, {N: 3, Text: "Merge after the review?"}},
		},
		{
			name: "indented lines belong to the item",
			msg:  "1. Rename the flag\n   to keep the old name?\n2) Drop the column?",
			want: []Point{{N: 1, Text: "Rename the flag to keep the old name?"}, {N: 2, Text: "Drop the column?"}},
		},
		{
			name: "the last list wins",
			msg:  "Done:\n1. Built?\n2. Tested?\n\nNow:\n1. Deploy today?\n2. Tell the team?",
			want: []Point{{N: 1, Text: "Deploy today?"}, {N: 2, Text: "Tell the team?"}},
		},
		{
			name: "an earlier list when the last has no questions",
			msg:  "1. Deploy today?\n2. Tell the team?\n\nSteps:\n1. Build.\n2. Ship.",
			want: []Point{{N: 1, Text: "Deploy today?"}, {N: 2, Text: "Tell the team?"}},
		},
		{name: "one question is not enough", msg: "1. Deploy today?\n2. Then I ship."},
		{name: "no list", msg: "Should I deploy? Or wait?"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			assert.Equal(t, c.want, Points(c.msg))
		})
	}
}

func TestViewHasPointsOnlyWhenDone(t *testing.T) {
	msg := "1. Deploy today?\n2. Tell the team?"
	done := Session{Kind: KindDone, LastMessage: msg}
	working := Session{Kind: KindWorking, LastMessage: msg}

	assert.Len(t, done.View().Points, 2)
	assert.Empty(t, working.View().Points)
}
