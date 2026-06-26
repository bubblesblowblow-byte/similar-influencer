---
name: instagram-metrics-tikhub
description: Fetch and report Instagram influencer metrics with TikHub. Use when the user asks to collect Instagram profile/reel data, follower counts in K units, average Reel plays/views, average views, creator shortlists, or campaign outreach sheets from Instagram URLs or usernames, especially when TikHub should be used and the output should be CSV/XLSX. Also use for Chinese outreach requests asking for "junbo", follower K, or latest 10 items excluding pinned posts.
---

# Instagram Metrics TikHub

## Overview

Use this skill to turn Instagram URLs or usernames into a metrics table for influencer outreach. The standard output includes follower count in K, average plays for the latest non-pinned Reels in 10k units, status notes, and raw Reel rows for audit.

## Safety

- Read TikHub credentials only from an environment variable, normally `TIKHUB_TOKEN`.
- Never write API tokens into scripts, workbooks, CSVs, logs, Git commits, or final answers.
- Treat TikHub results as current API data and note errors or partial rows instead of inventing values.

## Standard Workflow

1. Put Instagram URLs or usernames into a text file, one per line. Markdown links are acceptable.
2. If XLSX output is needed, call `load_workspace_dependencies` and pass the returned Node.js packages path as `--node-modules`.
3. Run `scripts/fetch_instagram_metrics.mjs` with `TIKHUB_TOKEN` set for the process.
4. Verify the generated files exist and inspect the Summary sheet or CSV before answering.
5. Report the output file link and the calculation method briefly.

## Command

Windows PowerShell:

```powershell
$env:TIKHUB_TOKEN = "<token>"
node "$env:USERPROFILE\.codex\skills\instagram-metrics-tikhub\scripts\fetch_instagram_metrics.mjs" `
  --input "accounts.txt" `
  --out-dir "outputs\ig_metrics" `
  --node-modules "<path returned by load_workspace_dependencies>"
Remove-Item Env:TIKHUB_TOKEN -ErrorAction SilentlyContinue
```

macOS/Linux:

```bash
TIKHUB_TOKEN="<token>" node ~/.codex/skills/instagram-metrics-tikhub/scripts/fetch_instagram_metrics.mjs \
  --input accounts.txt \
  --out-dir outputs/ig_metrics \
  --node-modules "<path returned by load_workspace_dependencies>"
```

Useful options:

- `--accounts "user1,user2"`: provide usernames directly instead of an input file.
- `--target-count 10`: number of non-pinned Reels used in the average.
- `--max-pages 4`: how many Reel pages to scan when skipping pinned posts.
- `--sleep-ms 500`: delay between accounts.
- `--no-xlsx`: export JSON and CSV only.

## Output Files

The script writes:

- `instagram_metrics_followers_avgplays.xlsx` when `@oai/artifact-tool` is available.
- `instagram_metrics_summary.csv`.
- `instagram_metrics_raw_data.csv`.
- `instagram_metrics.json`.

Summary columns include:

- `Instagram`
- `Username`
- `Full Name`
- `Followers (K)`
- `Followers Raw`
- `Avg Plays - Last 10 Non-Pinned Reels (10k)`
- `Avg Plays Raw`
- `Reels Used`
- `Pinned Excluded`
- `Verified`
- `Private`
- `Category`
- `Status`
- `Notes`

Raw data includes each fetched Reel URL, pinned flag, selected-for-average flag, play count, like count, comment count, share count, and caption excerpt.

## Calculation Rules

Use the standard TikHub field mapping in `references/tikhub-instagram-fields.md` when questions arise about endpoints or fields.

Default calculation:

- Fetch profile from TikHub Instagram v3 `get_user_profile`.
- Fetch Reels from TikHub Instagram v2 `fetch_user_reels`.
- Treat `is_pinned`, non-empty `timeline_pinned_user_ids`, or non-empty `clips_tab_pinned_user_ids` as pinned.
- Exclude pinned Reels.
- Use the first 10 non-pinned Reels with `play_count` or `ig_play_count`.
- Use `view_count` only as fallback.
- `Followers (K) = follower_count / 1000`.
- `Avg Plays (10k) = average(play_count) / 10000`.

If an account fails or returns fewer than the target number of usable Reels, keep the row, set `Status`/`Notes`, and continue the batch.
