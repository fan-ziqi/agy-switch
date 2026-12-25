# Antigravity账号管理工具

Manage the Antigravity (agy) accounts on this machine from Paseo: see each account's Gemini and Claude/GPT quotas, switch the signed-in account, and move sessions that stopped on a quota error to the new account.

## What it does

The screen is split into two equal-width columns: accounts on the left and a single-column session list on the right. Each account card shows the Gemini 5-hour and weekly windows plus the Claude/GPT 5-hour and weekly windows as one compact row of mini progress bars (four columns when Claude usage is shown, two when hidden; the row never wraps on narrow screens), with remaining percentage, reset time, and a countdown. Account cards have a drag handle for manual ordering, persisted across restarts. Refresh and switch controls sit at the top-right of each card. The signed-in account is marked, and every account can be refreshed individually. A compact quick-settings bar selects one of three mutually exclusive modes (manual, auto-switch, or load balancing), toggles the manual-mode account lock, and controls whether Claude/GPT usage is shown. The session column shows total/running/idle/pinned/error counts, a per-account distribution, and each session's workspace, last activity, and binding state.

Switching writes the selected credential to the GNOME keyring entry that agy uses, then verifies it. Sessions keep the account they started with, so the plugin can reload the ones that stopped because of a quota error and send "continue" to them.

In auto-switch mode, the plugin checks the signed-in account every minute. When the 5-hour window is at or below 1%, or the weekly window at or below 5%, it probes eligible accounts, switches to the best one, reloads only sessions that stopped on a quota error, and resumes them. Each account can be excluded from automatic selection. The keyring lock guard is implicitly active in this mode.

Individual sessions can also be pinned to a fixed account. Pinned sessions launch through agy's SSH token-file mode using that account's credential, so they stay isolated from GNOME keyring switches, auto-switch, and drift cleanup, and their token refreshes never overwrite the global keyring login.

Load-balancing mode spreads newly created Antigravity agents (including Paseo subagents created through the built-in tools, SDK, or CLI) across the accounts enabled by the shared per-account "participating" toggle (auto-switch and load balancing share this single account selection). Each assignment scores the relevant model quota headroom against the account's current session load, binds the session to the chosen account, and launches it through the isolated token-file path. Antigravity-native subagents run inside the parent process and inherit the parent's account. In manual mode you switch the global account yourself and can optionally lock it against external rewrites.

Each account has a Gemini weekly reserve line (default 0) and a priority (default 1; higher wins). The plan multiplier is detected automatically from `plan_tier` in agy's status-line payload and is read-only; clicking a single-account or refresh-all button forces re-detection. Load balancing scores accounts by `min(5h, weekly) × multiplier × priority × expiry urgency / (1 + load)`: expiry urgency comes from the reset time of the binding quota window and rises as reset approaches (up to +50%). Minimum quota thresholds scale with the multiplier, and accounts stop receiving new agents once the Gemini weekly remaining quota reaches the reserve line.

Each Antigravity session shows a pill above its composer with the account it uses and the remaining 5-hour and weekly quota. Clicking opens a detail popover with progress bars for all four quota windows, reset countdowns, and the last refresh time; the button in its top-right corner refreshes that account.

The bottom reload bar appears only after selecting sessions. The follow-up message sent after a reload is editable and persisted (default "继续").

Each session shows its model. Session status pills, model pills, bound/pending/stale badges, account distribution chips, and the summary tiles are clickable filters. Click again or use "Clear filter" to return to the full list.

The quota refresh interval and refresh-all button live in the top quick-settings control bar. The interval defaults to 60 minutes.

## How quota checks work

agy reads its sign-in from the OS keyring normally. When SSH environment variables are present it reads a token file instead, so the plugin queries a non-current account by writing that account's token to `~/.gemini/antigravity-cli/antigravity-oauth-token`, running `agy --print "/usage"`, then restoring the file. The real login is not changed. The signed-in account is always queried through the keyring.

Quota data is cached locally and refreshed for every account at the configured interval (60 minutes by default).

## Setup

- Linux desktop session with GNOME keyring; agy stores its credential under `service=gemini, username=antigravity`.
- Paseo 0.14.0 or newer.
- `python3` with `secretstorage` (Ubuntu: `python3-secretstorage`).
- Antigravity CLI (`agy`) and the Paseo CLI installed.
- At least one account already signed in through CC Switch, so `~/.cc-switch/agy_accounts.json` exists.

If `python3`, `agy`, or `paseo` are not in their usual locations, set `AGY_SWITCH_PYTHON`, `AGY_BIN`, or `PASEO_BIN` in the daemon environment.

## Data and limits

The plugin reads the CC Switch account file and the agy keyring entry. It writes the keyring entry when switching, keeps quota and automatic-mode state under `~/.local/state/agy-switch/`, and temporarily writes the agy token file while probing other accounts. It does not send data to any third-party service; quota requests are made by the local agy CLI.

The plugin is a trusted, unsandboxed Paseo extension. Its server code can access files, processes, and credentials on the daemon host, so install it only from a source you trust.

Sessions that already finished normally, and sessions still running, are not reloaded or resumed. Only sessions still bound to the previous account that stopped on a quota error are moved.
