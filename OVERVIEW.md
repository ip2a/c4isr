# C4ISR

C4ISR is an observability dashboard for Paseo. It collects the agents and subagents of a host into one screen that leads with results: what finished, what needs you, and what is still running. It adds usage and token statistics, schedule run history, a rendered terminal, and optional AI helpers. English and Simplified Chinese are built in, and users can add their own languages.

## How it works

Sessions split into four workflow lanes: Running, Needs me, Holding box, and Archive. The Needs me lane collects sessions that require the user: blocking questions, plans awaiting approval, permission requests, failures or quota stops, and new replies that have not been seen yet. A finished turn reports a result as a new reply (unseen) or replied (seen); opening a card is only a read signal and does not change the workflow state.

A daemon subprocess observes agents through the Paseo SDK and serves the screens to the app. Local state lives in the Paseo home directory: a SQLite lock database for deferred sends and JSON settings under plugin-settings/c4isr/. The plugin contacts no external service. All data stays on the daemon machine unless an AI feature is enabled.

Optional AI features are off on a new install: turn summaries with a suggested next reply, AI generated session titles, and insight analysis for statistics. When enabled they run on Paseo's configured providers through a temporary helper agent. The conversation text of the affected session is sent to that model's provider; the helper follows the session's provider and model, or a profile the user selects. The plugin stores no API keys of its own.

## Setup

Requires Paseo 0.17.3 or later on the daemon and in the app. No accounts, tokens, or external tools. The daemon side runs on macOS, Linux, and Windows; the screens also run on iOS and Android. Settings live in the plugin's settings screen and cover language, alerts, turn summaries, title generation, and task board habits.

## Capabilities and settings

- Observatory screen with the four lanes, an unseen queue, archives, a todo board, and schedule run history.
- Workspace observatory panel and a per agent inspector panel beside agents and terminals.
- Usage and token statistics by project, provider, and model, with cost accounting.
- A terminal tab with full PTY byte stream rendering, including colors and Chinese input.
- Quick conversation to create an agent from a short prompt, and scheduled or deferred sends.
- Alerts with sound and unread badges, with per lane and per reason filters.
- Interface language: English, Simplified Chinese, and user supplied languages loaded at runtime.

## Data access and limits

The plugin reads agent metadata, timelines, usage reports, schedules, and terminal output through the daemon's own API. It can rename agent titles (when title generation is on), append its own timeline rows, create agents for summaries, scheduled sends, and quick conversations, and read and write files under the Paseo home directory. Plugin appended timeline rows are kept in daemon memory and do not survive a daemon restart. The terminal's PTY column count is fixed when the terminal is created, because the facade exposes no resize.
