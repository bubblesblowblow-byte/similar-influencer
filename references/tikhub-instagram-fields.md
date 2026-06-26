# TikHub Instagram Field Notes

Use these endpoints for the standard influencer metrics workflow:

- Profile: `GET https://api.tikhub.io/api/v1/instagram/v3/get_user_profile?username=<username>`
- Reels: `GET https://api.tikhub.io/api/v1/instagram/v2/fetch_user_reels?username=<username>`

Authenticate with `Authorization: Bearer <token>`. Read the token from an environment variable such as `TIKHUB_TOKEN`; never write the token into scripts, skill files, CSVs, or workbooks.

## Profile Fields

- `data.follower_count`: follower count.
- `data.full_name`: creator display name.
- `data.is_verified`: verification status.
- `data.is_private`: private account status.
- `data.category`: visible Instagram category when returned.

## Reel Fields

Use the v2 reels endpoint for play counts because it returns complete values:

- `play_count` or `ig_play_count`: preferred Reel play count.
- `view_count`: fallback only when play fields are missing.
- `is_pinned`: direct pinned indicator.
- `timeline_pinned_user_ids` and `clips_tab_pinned_user_ids`: non-empty arrays also indicate pinned content.
- `caption.text`: caption body.
- `code` or `shortcode`: Instagram shortcode used to build `https://www.instagram.com/reel/<code>/`.

## Standard Calculation

For each account:

1. Fetch profile once for follower count.
2. Fetch reels pages from newest to older.
3. Skip reels marked as pinned.
4. Take the first 10 non-pinned reels with a play count.
5. Compute:
   - `Followers (K) = follower_count / 1000`
   - `Avg Plays (10k) = average(play_count) / 10000`

If fewer than 10 usable non-pinned reels are returned after the configured page limit, calculate the average from the available usable reels and note the count.
