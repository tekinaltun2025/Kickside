<p align="center">
  <img src="ikon/sidekick-app-512.png" width="96" alt="Sidekick icon">
</p>

<h1 align="center">Sidekick</h1>

<p align="center">
  A small helper that lives next to the clock on Ubuntu.<br>
  Tasks, notes, mail, calendar and an assistant in one compact panel.
</p>

<p align="center"><b>English</b> | <a href="README.tr.md">Türkçe</a></p>

![Sidekick: tasks, mail, calendar and assistant tabs](docs/screenshots/overview.png)

Sidekick is a GNOME Shell extension. It adds one icon to the top bar, right after the clock. Click it and a compact panel drops down. Click anywhere else, or press Esc, and it is gone.

> **Status: early version.** Built and tested on Ubuntu 26.04 with GNOME Shell 50 (Wayland). The assistant tab is interface only for now. See [Status and roadmap](#status-and-roadmap).

## What it does

**Tasks**
- One box to add things. Type `Report 16:00 #work tomorrow` and press Enter: the time, the tag and the day are picked out of the text.
- Tasks are grouped as Overdue, Today, Tomorrow and later days. A yellow line marks the current time in today's list.
- Click a row to change its time or day, turn the reminder on or off, or delete it. Deleting offers Undo.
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
- A chat screen with typed and spoken input. The interface is complete, but no backend is connected yet, so it answers that it is not connected.

**Settings**
- Theme: System, Light or Dark.
- Google account status, and switches to hide the Mail and Calendar tabs.

## Screenshots

| Tasks | A task opened | A note |
|---|---|---|
| <img src="docs/screenshots/tasks.png" width="260" alt="Task list"> | <img src="docs/screenshots/task-expanded.png" width="260" alt="Task row with time, day and reminder controls"> | <img src="docs/screenshots/note.png" width="260" alt="A note with check boxes"> |

| Mail | Calendar | Settings |
|---|---|---|
| <img src="docs/screenshots/mail.png" width="260" alt="Mail tab with All, Read and Unread filters"> | <img src="docs/screenshots/calendar.png" width="260" alt="Calendar tab"> | <img src="docs/screenshots/settings.png" width="260" alt="Settings view"> |

| Assistant | Dark theme | Dark theme, mail |
|---|---|---|
| <img src="docs/screenshots/assistant.png" width="260" alt="Assistant tab"> | <img src="docs/screenshots/tasks-dark.png" width="260" alt="Task list in the dark theme"> | <img src="docs/screenshots/mail-dark.png" width="260" alt="Mail tab in the dark theme"> |

The screenshots come from the automated interface test, which runs the real extension in an isolated GNOME Shell with sample data. No real mail or calendar content is shown.

## Requirements

- GNOME Shell 50 (developed on Ubuntu 26.04, Wayland session).
- For Mail and Calendar: a Google account added in **Settings → Online Accounts**, with Mail and Calendar switched on. Everything else works without an account.

## Install

```bash
git clone https://github.com/tekinaltun2025/Kickside.git
cd Kickside/ubuntu-eklenti
./kur.sh
```

`kur.sh` copies the extension to `~/.local/share/gnome-shell/extensions/gorev-not@tekinaltun`. It does not enable it. (The script prints its messages in Turkish.)

Then:

1. Log out and log back in. On Wayland, GNOME Shell only finds new extensions when it starts.
2. Enable the extension:

   ```bash
   gnome-extensions enable gorev-not@tekinaltun
   ```

3. The compass icon appears next to the clock.

To turn it off again:

```bash
gnome-extensions disable gorev-not@tekinaltun
```

## Connecting Google

Sidekick does not have its own sign-in. It uses the Google account you add in Ubuntu's **Settings → Online Accounts**. In Sidekick, open **Settings** (the cog) and press **Connect Google account** to jump there.

## Privacy

- Tasks and notes are stored in one file on your computer: `~/.local/share/gorev-not/data.json`. Nothing else is written to disk.
- Sidekick never sees your Google password. GNOME Online Accounts holds the sign-in; Sidekick asks it for a short-lived access token for each refresh and keeps that token in memory only.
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
./tests/integration/run.sh          # IMAP and calendar clients against local fake servers
./tests/smoke/run.sh /tmp/sk-out    # drives the real UI in an isolated headless GNOME Shell
```

- The smoke test starts its own headless shell with a temporary home directory and its own D-Bus session. It does not touch your desktop session. It writes screenshots and `results.json` to the folder you pass.
- `tests/real/check.sh` runs the mail and calendar clients against your real Google account. It prints counts only, never content.
- `stylesheet.css` is generated. Edit `tools/stylesheet.tpl.css`, then run `python3 tools/gen-css.py`.

### Project layout

| Path | What it holds |
|---|---|
| `ubuntu-eklenti/gorev-not@tekinaltun/` | The extension: `lib/` (logic without shell imports), `ui/` (panel and views), `icons/` |
| `ubuntu-eklenti/tests/` | Unit, integration, smoke and real-account checks |
| `ubuntu-eklenti/kur.sh` | Install script |
| `mockup/` | The clickable HTML design mockup and its screenshots |
| `ikon/` | Icon source and exported versions |
| `docs/screenshots/` | Screenshots used in this README |

Some folder and file names are Turkish: `ubuntu-eklenti` (Ubuntu extension), `ikon` (icon), `kur.sh` (install), `gorev-not` (task-note, the project's working name before it became Sidekick).

## Status and roadmap

Working today:
- Tasks, notes, reminders, search, themes.
- Gmail (read-only) and Google Calendar through GNOME Online Accounts.

Not done yet:
- **Assistant backend.** The chat and voice interface exists, but nothing answers yet.
- **Other platforms.** Windows, macOS and Android versions are planned. Their interface will be written separately; the data format is meant to stay the same.

Known limitations:
- A task's title cannot be edited after it is created.
- The mail tab shows the newest 25 messages and the newest 20 unread ones.
- The link that opens a mail in the browser has not been checked on a real desktop yet.
- So far the extension has mostly been exercised by its automated tests in an isolated shell. Day-to-day use on a real desktop is just starting, so expect rough edges.

## License

No license has been chosen yet.
