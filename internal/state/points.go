package state

import (
	"regexp"
	"strconv"
	"strings"
)

// Point is one numbered question of Claude's last reply, which the page offers to answer one by one.
type Point struct {
	N    int    `json:"n"`
	Text string `json:"text"`
}

// minPoints: a single question is answered in the reply box as fast as in a form.
const minPoints = 2

// pointLine is a numbered list item: "1. text", "2) text", "**3.** text", at most three spaces in.
var pointLine = regexp.MustCompile(`^ {0,3}(?:\*\*)?(\d{1,2})[.)](?:\*\*)?\s+(.+)$`)

// Points finds the numbered questions of the last numbered list in msg: the list a reply ends its turn with is
// the one it waits on. An item is a question when it has a "?"; its indented lines below belong to it. A list
// ends where the numbering starts again from a lower number.
func Points(msg string) []Point {
	var lists [][]Point
	var cur *Point
	for _, line := range strings.Split(msg, "\n") {
		if m := pointLine.FindStringSubmatch(line); m != nil {
			n, _ := strconv.Atoi(m[1])
			if len(lists) == 0 || n <= last(lists).N {
				lists = append(lists, nil)
			}
			lists[len(lists)-1] = append(lists[len(lists)-1], Point{N: n, Text: plain(m[2])})
			cur = &lists[len(lists)-1][len(lists[len(lists)-1])-1]
			continue
		}
		switch {
		case cur != nil && strings.TrimSpace(line) != "" && strings.HasPrefix(line, " "):
			cur.Text += " " + plain(line)
		case strings.TrimSpace(line) != "":
			cur = nil
		}
	}
	for i := len(lists) - 1; i >= 0; i-- {
		var questions []Point
		for _, p := range lists[i] {
			if strings.Contains(p.Text, "?") {
				questions = append(questions, p)
			}
		}
		if len(questions) >= minPoints {
			return questions
		}
	}
	return nil
}

func last(lists [][]Point) Point {
	l := lists[len(lists)-1]
	if len(l) == 0 {
		return Point{}
	}
	return l[len(l)-1]
}

// plain drops the bold markers, which the page would show as stars.
func plain(s string) string {
	return strings.TrimSpace(strings.ReplaceAll(s, "**", ""))
}
