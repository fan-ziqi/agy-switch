# Antigravity账号管理工具

Manage local Antigravity (agy) account quotas, sign-in switching, and session routing from Paseo. The UI is available in English and Simplified Chinese.

## Features

- View Gemini / Claude(GPT) 5-hour and weekly quotas, reset times, and countdowns per account. Progress bars follow Paseo's quota forecast colors (green safe, amber ≤10% projected left, red early runout/reached). Click an account to expand its 14-day remaining-quota curve for 5-hour and weekly windows.
- Import the currently signed-in `agy` account or delete an account from the plugin (removes only the plugin account store, quota cache, history, and bindings; leaves agy sign-in and CC Switch untouched).
- Three mutually exclusive modes:
  - **Manual**: switch the global account yourself, optionally locking it.
  - **Auto-switch**: switch the global account when quota is low or an error appears.
  - **Load balancing**: distribute new Antigravity agents and Paseo subagents across enabled accounts with fixed per-session bindings.
- Account cards support weekly reserve, priority, drag ordering, and click-to-filter sessions. Plan multiplier is detected automatically from agy's status-line `plan_tier` (read-only).
- Load balancing scores quota headroom, multiplier, priority, expiry urgency, and current load. Quota-errored sessions fail over automatically.
- Session list filters by status, model, account, and binding type; supports batch reload with a configurable follow-up message.
- Supports per-session account pinning and composer quota pills.

## Requirements

- Linux desktop session with GNOME keyring (`service=gemini, username=antigravity`).
- Paseo daemon/app `>= 0.21.0`.
- `python3` with `secretstorage`, plus `agy` and `paseo` CLIs.
- At least one account signed in with `agy login` (CC Switch `~/.cc-switch/agy_accounts.json` is optionally imported once on first run).

## Data and permissions

Reads the plugin account store `~/.local/state/agy-switch/accounts.json`, the agy keyring entry, state in the same directory, and Paseo 0.23+ session metadata from `~/.paseo/paseo.db` (with fallback to legacy `~/.paseo/agents`); CC Switch is optionally imported once and is not required. Temporarily writes the agy token file while probing and restores it afterward; switching rewrites the keyring entry. All data stays local and quota checks are initiated by the local `agy` CLI.

## Limits

- Running sessions keep their startup account until reloaded.
- Unloaded or recycled sessions may show an unknown account.
- Refreshing all accounts runs `agy` sequentially and may take tens of seconds.
