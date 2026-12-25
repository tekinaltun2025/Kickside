<p align="center">
  <img src="ikon/sidekick-app-512.png" width="96" alt="Sidekick AI icon">
</p>

<h1 align="center">Sidekick AI</h1>

<p align="center">
  A small helper that lives next to the clock on Ubuntu.<br>
  Tasks, notes, mail, calendar and a Claude-powered assistant in one compact panel.
</p>

<p align="center"><b>English</b> | <a href="README.tr.md">Türkçe</a></p>

![Sidekick AI: tasks, assistant and chat tabs](docs/screenshots/overview.png)

Sidekick AI is a GNOME Shell extension. It adds one icon to the top bar, right after the clock. Click it and a compact panel drops down. Click anywhere else, or press Esc, and it is gone.

> **Version 2.0.2.** Built and tested on Ubuntu 26.04 with GNOME Shell 50 (Wayland). See [Status and roadmap](#status-and-roadmap).

## What's new in 2.0.2

- **Long notes scroll.** When a note is longer than the panel, a scroll bar appears on the right, in both view and edit mode. While you type, the view follows the cursor.
- Typing in the middle of a note no longer jumps the cursor to the end.

## What's new in 2.0.1

- **Edit tasks.** Change a task's name and tag, or a subtask's name, after you have added it.
- A time typed without pressing Enter is no longer lost.

## What's new in 2.0

- **Assistant that chats with Claude.** It talks to the Claude Code CLI installed on your computer and uses your own Claude sign-in. One session per chat, replies stream in as they are written, and a **Stop** button cancels a reply.
- **Chat tabs and saved chats.** Keep several conversations side by side; they are saved and come back after a restart.
- **Google Drive backup** through `rclone`. Upload only: Sidekick AI never reads or deletes anything on your Drive.
- **Subtasks** under a task.
- **Bigger window.** A larger default size, and you can resize it by dragging the bottom corners.
- **Close button** in the panel and a launcher in the Applications menu.
- **Updates without logging out.** `kur.sh` installs each build in its own folder and the running extension switches to it by itself.
- **Design polish:** calmer row actions, aligned columns, a thin scrollbar.

## What it does

**Tasks**
- One box to add things. Type `Report 16:00 #work tomorrow` and press Enter: the time, the tag and the day are picked out of the text.
- Tasks are grouped as Overdue, Today, Tomorrow and later days. A yellow line marks the current time in today's list.
- Click a row to change its name, tag, time or day, turn the reminder on or off, or delete it. Deleting offers Undo. Click a subtask's name to edit it.
- A task with a time gets a reminder 10 minutes before it is due, with **Done** and **Snooze 10 min** buttons.
- The number next to the icon is how many tasks are due today or overdue.

**Notes**
- Plain Markdown notes: headings, bold, italic, inline code, lists and check boxes.
- Check boxes in a note can be ticked without opening the editor.

**Mail**
- Your Gmail inbox, read-only: sender, subject and time, with **All / Read / Unread** filters.
- Clicking a mail opens the conversation in your browser.

**Calendar**
- Events from your selected Google calendars, from today to seven days ahead.

**Assistant**
- Chat with Claude by typing. It sees your open tasks and the next seven days of your calendar, so it can answer about them or add tasks. It does not see your mail or notes.
- Chat tabs: **+** starts a new chat, **x** closes one. Chats are saved in `chats.json`.
- Streaming replies with a **Stop** button.
- For personal, local use: the assistant runs through your own Claude sign-in. If you plan to distribute it to other people, check Anthropic's usage terms first.

**Settings**
- Theme: System, Light or Dark.
- Google account status, and switches to hide the Mail and Calendar tabs.
- Google Drive backup: on/off switch, last backup time and a **Back up now** button.

## Screenshots

| Tasks | A task opened | A note |
|---|---|---|
| <img src="docs/screenshots/tasks.png" width="260" alt="Task list"> | <img src="docs/screenshots/task-expanded.png" width="260" alt="Task row with time, day and reminder controls"> | <img src="docs/screenshots/note.png" width="260" alt="A note with check boxes"> |

| Mail | Calendar | Settings |
|---|---|---|
| <img src="docs/screenshots/mail.png" width="260" alt="Mail tab with All, Read and Unread filters"> | <img src="docs/screenshots/calendar.png" width="260" alt="Calendar tab"> | <img src="docs/screenshots/settings.png" width="260" alt="Settings view"> |

| Assistant | Chat tabs | Drive backup |
|---|---|---|
| <img src="docs/screenshots/assistant.png" width="260" alt="Assistant tab"> | <img src="docs/screenshots/chat-tabs.png" width="260" alt="Several chats as tabs"> | <img src="docs/screenshots/backup.png" width="260" alt="Settings with Google Drive backup"> |

| Dark theme | Dark theme, mail |
|---|---|
| <img src="docs/screenshots/tasks-dark.png" width="260" alt="Task list in the dark theme"> | <img src="docs/screenshots/mail-dark.png" width="260" alt="Mail tab in the dark theme"> |

The screenshots come from the automated interface test, which runs the real extension in an isolated GNOME Shell with sample data. No real mail or calendar content is shown.

## Requirements

- GNOME Shell 50 (developed on Ubuntu 26.04, Wayland session).
- For the assistant: the Claude Code CLI (`claude`, expected at `/usr/bin/claude`) installed and signed in. If it is missing or signed out, the assistant tells you.
- For Google Drive backup: `rclone` (expected at `/snap/bin/rclone`) with a Google Drive remote named `gdrive`. If either is missing, Settings says so.
- For Mail and Calendar: a Google account added in **Settings → Online Accounts**, with Mail and Calendar switched on. Everything else works without an account.

## Install

```bash
git clone https://github.com/tekinaltun2025/Kickside.git
cd Kickside/ubuntu-eklenti
./kur.sh
```

The extension's id is `sidekick-ai@tekinaltun`. `kur.sh` installs each build under `~/.local/share/gnome-shell/extensions/sidekick-ai@tekinaltun/versions/<id>/`. It does not enable the extension. (The script prints its messages in Turkish.)

First install, once:

1. Log out and log back in. On Wayland, GNOME Shell only finds new extensions when it starts.
2. Enable the extension:

   ```bash
   gnome-extensions enable sidekick-ai@tekinaltun
   ```

3. The icon appears next to the clock.

Updates: pull the repository and run `./kur.sh` again. The running extension switches to the new build by itself, with no logout. If the new build fails to load, it falls back to the previous one.

To turn it off again:

```bash
gnome-extensions disable sidekick-ai@tekinaltun
```

## Connecting Google

Sidekick AI does not have its own sign-in. It uses the Google account you add in Ubuntu's **Settings → Online Accounts**. In Sidekick AI, open **Settings** (the cog) and press **Connect Google account** to jump there.

## Privacy

- Your data lives in `~/.local/share/sidekick-ai/`: `data.json` (tasks and notes), `chats.json` (assistant chats) and `backups/` (local safety copies).
- **Google Drive backup** is on by default and can be switched off in Settings. When it is on, copies of `data.json` and `chats.json` are uploaded to a folder named "Sidekick AI Backup" in your own Google Drive through `rclone`. Upload only; nothing on Drive is read or deleted.
- **The assistant** sends your chat messages, plus your open tasks and the next seven days of calendar events as context, to Claude through the Claude Code CLI. Mail and notes are not sent.
- Sidekick AI never sees your Google password. GNOME Online Accounts holds the sign-in; Sidekick AI asks it for a short-lived access token for each refresh and keeps that token in memory only. Tokens are never written to disk.
- Mail is read with read-only IMAP commands. Nothing is marked as read, moved or deleted.
- Mail and calendar contents are not saved and not written to logs.
- Mail and calendar refresh when you open the panel (if the data is older than two minutes) or press the refresh button. There is no background polling.

## Quick-add syntax

| You type | You get |
|---|---|
| `Buy milk` | A task for today |
| `Report 16:00` | Today at 16:00, reminder on |
| `Report 16.00 #work` | Same, tagged `work` |
| `Call the bank tomorrow` | A task for tomorrow (`yarın` works too) |

## Development

Everything lives in `ubuntu-eklenti/`.

```bash
cd ubuntu-eklenti
./tests/unit/run.sh                 # pure logic, plain gjs
./tests/integration/run.sh          # IMAP, calendar, Claude and Drive clients against local fakes
./tests/smoke/run.sh /tmp/sk-out    # drives the real UI in an isolated headless GNOME Shell
```

- The integration and smoke tests use fake `claude` and `rclone` programs from `tests/fake/`, so they never touch your real Claude or Drive.
- The smoke test runs two shell sessions (the second checks that chats and backup state survive a restart). Each starts its own headless shell with a temporary home directory and its own D-Bus session. It does not touch your desktop session. It writes screenshots and `results.json` to the folder you pass.
- `tests/real/` (`check.sh`, `assistant-check.sh`) uses your **real** Google account and your **real** Claude sign-in (the assistant check sends a real message and counts as usage). `check.sh` prints counts only, never content.
- `stylesheet.css` is generated. Edit `tools/stylesheet.tpl.css`, then run `python3 tools/gen-css.py`.

### Project layout

| Path | What it holds |
|---|---|
| `ubuntu-eklenti/sidekick-ai@tekinaltun/` | The extension: `extension.js` (loader), `lib/` (logic without shell imports), `ui/` (panel and views), `icons/` |
| `ubuntu-eklenti/tests/` | Unit, integration, smoke and real-account checks; `fake/` holds the fake `claude` and `rclone` |
| `ubuntu-eklenti/kur.sh` | Install script (versioned install) |
| `mockup/` | The clickable HTML design mockup and its screenshots |
| `ikon/` | Icon source and exported versions |
| `docs/screenshots/` | Screenshots used in this README |

Some folder and file names are Turkish: `ubuntu-eklenti` (Ubuntu extension), `ikon` (icon), `kur.sh` (install), `gorev-not` (task-note, the project's earlier working name).

## Status and roadmap

Working today:
- Tasks, subtasks, notes, reminders, search, themes.
- Gmail (read-only) and Google Calendar through GNOME Online Accounts.
- Assistant chat with Claude, chat tabs and saved chats.
- Google Drive backup (upload only).

Not done yet:
- **Computer control for the assistant** (through Cua Driver) is planned.
- **Voice backend.** The microphone and spoken-reply buttons are interface only.
- **Restore from Drive.** Backups can be made, but there is no restore button; copy the files back by hand.
- **Other platforms.** Windows, macOS and Android versions are planned. Their interface will be written separately; the data format is meant to stay the same.

Known limitations:
- rclone's shared Google client id is due to be shut down in 2026. You may need to create your own client id for your `gdrive` remote.
- The mail tab shows the newest 25 messages and the newest 20 unread ones.
- The link that opens a mail in the browser has not been checked on a real desktop yet.
- So far the extension has mostly been exercised by its automated tests in an isolated shell. Day-to-day use on a real desktop is just starting, so expect rough edges.

## License

No license has been chosen yet.
