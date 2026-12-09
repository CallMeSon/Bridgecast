# Issue tracker: GitHub

Issues and PRs for this repo live in GitHub Issues of `CallMeSon/Bridgecast`. Use the `gh` CLI.

- Create: `gh issue create --title "..." --body "..."` (use the templates in `.github/ISSUE_TEMPLATE/`).
- Read: `gh issue view <n> --comments`.
- List: `gh issue list --state open --json number,title,body,labels,comments`.
- Comment: `gh issue comment <n> --body "..."`.
- Label: `gh issue edit <n> --add-label "..."` / `--remove-label "..."`.
- Close: `gh issue close <n> --comment "..."`.

Infer the repo from `git remote -v`; `gh` does it inside a clone.

PRs are not a request surface: do not triage or label them as work requests. A PR's first line
links its issue (`Fixes #n`, `Part of #n` or `Related to #n`).
