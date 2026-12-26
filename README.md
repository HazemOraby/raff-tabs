![Raff](docs/banner.png)

# Raff رَفّ

A tab manager for Brave. Save tabs in coloured groups, close the browser without worry, and choose which account each tab opens with.

**[Download](https://github.com/HazemOraby/raff-tabs/archive/refs/heads/main.zip)** · [Install](#install) · [Set up accounts](#set-up-an-account) · [اقرأه بالعربي](README.ar.md)

![Demo: saving open tabs as a group, giving a tab its own account, dragging a tab to another group, tying a site to an account, and switching to Arabic](docs/demo.gif)

| Groups | Accounts | Dark |
| --- | --- | --- |
| ![Saved groups](docs/groups-en.png) | ![Accounts](docs/accounts-en.png) | ![Dark theme](docs/groups-dark.png) |

## What it does

- **Groups:** save open tabs under a name and colour, and open them all with one click. Drag to reorder groups or move tabs between them, and pin the ones you use daily.
- **Groups save themselves:** tabs you add to or close in an open group are saved. **Previous tabs** puts back what was there when you opened it.
- **Nothing gets lost:** the last 20 closed windows are kept, even after a crash.
- **An account per tab:** stay signed in to several accounts on the same site, side by side in one window.
- **Site rules:** make a site such as `github.com` always open with your work account.
- **Light on memory:** opening a group loads the first tab. The rest sleep until you click them.
- **Automatic backup:** ten days of backups, kept in your bookmarks so they survive removing the extension.
- **Arabic and English**, light and dark.

## Install

1. [Download the ZIP](https://github.com/HazemOraby/raff-tabs/archive/refs/heads/main.zip) and unzip it somewhere permanent. Brave loads Raff from that folder, so don't move or delete it.
2. Open `brave://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.

Accounts need Brave 1.92 or newer. Everything else should also work in other Chromium browsers, though Raff is only tested in Brave.

**To update,** replace the files in the same folder and click ↻ on Raff's card. Don't remove the extension: that deletes your saved groups.

## Set up an account

You do this once per account.

1. In **Accounts**, type a name and click **Add**. A link page opens.
2. First time only: turn on **Enable Containers** in Brave's settings. The page has a button for it.
3. Right-click the coloured button, choose **Open link in container**, and pick a container you haven't used for another account.

## Shortcuts

| Keys | Action |
| --- | --- |
| `Alt+Q` | Open Raff |
| `Alt+Shift+S` | Save the whole window |
| `r`, space, then a name (address bar) | Open a saved group or tab |

## Privacy

Raff makes no network requests and has no server or analytics. Your groups stay in the browser. It cannot read the content of pages.

Automatic backups are bookmarks. If you use Brave Sync for bookmarks, they sync too. You can turn backups off in settings.

| Permission | Why |
| --- | --- |
| `tabs`, `tabGroups` | List, open and group your tabs |
| `sessions` | Bring back an account's hidden tab after it is closed |
| `storage`, `unlimitedStorage` | Keep your groups |
| `bookmarks` | Automatic backups |
| `favicon` | Show site icons |

## How accounts work

Brave doesn't let extensions choose a container, but a duplicated tab stays in the container of the original. Raff keeps one sleeping tab per account in a collapsed **Accounts** group and copies it whenever a tab needs that account. Each copy checks that it is in the right container before it opens the page. If it isn't, Raff asks you to link the account again.

## Known limits

- Tabs you put in a container yourself show as **Default**, because Brave doesn't tell extensions about them.
- With a site rule, the page can appear for a moment in the default account before it moves.
- Sign-in pages are never moved by site rules, so logins don't break.
- Private windows are not saved.

## Code

Plain JavaScript with no build step.

| File | Role |
| --- | --- |
| `bg.js` | Autosave, accounts, site rules, backups, address bar |
| `popup.js`, `popup.css` | The interface |
| `account.js` | The account linking page |
| `lib.js` | Storage and shared helpers |
| `i18n.js` | Arabic and English |

## Problems and ideas

[Open an issue](https://github.com/HazemOraby/raff-tabs/issues) and include your Brave version, which you can find at `brave://version`.

## License

[MIT](LICENSE). The Alexandria font is under the [SIL Open Font License](extension/fonts/OFL.txt).
