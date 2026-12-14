#!/bin/sh
# Checks that no commit in <base>..<head> is a merge commit. GitHub cannot
# rebase-merge a branch that contains one. Update a branch with
# `git rebase origin/main`, never `git merge`.
set -eu

base=${1:?usage: check-no-merges.sh <base> <head>}
head=${2:?usage: check-no-merges.sh <base> <head>}

merges=$(git log --merges --format='%h %s' "$base..$head")
if [ -n "$merges" ]; then
  echo "Merge commits cannot be rebase-merged. Rebase the branch onto main instead:" >&2
  echo "$merges" >&2
  exit 1
fi
