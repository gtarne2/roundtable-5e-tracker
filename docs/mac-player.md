# Roundtable: 5e Tracker for Mac

This app lets a DM host the table from a Mac, and lets a player open their character sheet
and join a party. Macs and Windows PCs can share one room.

## What you need

- A Mac with macOS 11 (Big Sur) or later. Apple silicon and Intel both work.
- Google Chrome, or a browser built on the same engine: Opera, Edge, Brave, Vivaldi or Arc. The app
  opens in your Mac's default browser when it is one of these, and in Chrome otherwise. Chrome is the
  one we test with. Safari and Firefox are untested. Stay with one browser, because your HP and other
  changes are saved in it.
- Everyone on the same Wi-Fi network (or see [Tailscale](https://tailscale.com/download) below).
- **Players only:** your character file. D&D Beyond, Foundry VTT, Fight Club 5e and Fantasy Grounds
  characters need one exported file; see [Characters from other apps](../README.md#characters-from-other-apps).
- For an Aurora character, the save (`.dnd5e`) and the Aurora content folder it was built with.
  Aurora itself only runs on Windows, so copy these from a PC that has Aurora:
  the save is usually in `Documents\5e Character Builder`, and the content is the
  `custom` folder next to it. Copy the whole folder.

## Install and first launch

1. Unzip `Roundtable 5e Tracker.app` and drag it to your Applications folder.
2. Double-click it. The app is not signed by Apple, so macOS says it "cannot be opened" or that
   Apple "cannot check it for malicious software". Click **Done** or **OK** (not Move to Trash).
3. Allow it once:
   - **macOS 15 (Sequoia) and later:** open **System Settings → Privacy & Security**, scroll down
     to the message about Roundtable 5e Tracker, and click **Open Anyway**. Then open the app
     again and click **Open Anyway** once more.
   - **macOS 14 (Sonoma) and earlier:** Control-click (or right-click) the app, choose **Open**,
     then click **Open** in the dialog.

   Alternatively, in Terminal: `xattr -dr com.apple.quarantine "/Applications/Roundtable 5e Tracker.app"`

macOS remembers this, so later launches open normally. A new version of the app needs the same
step once.

## Trying it out

Open the app and choose **Try a practice fight**. A party and monsters are ready, and the line at the
top of the page says what to do each turn. It uses none of your own files, and a game you are already
hosting keeps running.

## Hosting as the DM

1. Open the app and choose **Start session as DM**. You don't need a character file. Your last room
   comes back with its players, enemies and prepared fights. If the Mac is on more than one network,
   it may ask which one your players use: **Wi-Fi** at one table, or **Tailscale** when people play
   from different homes.
2. The DM dashboard opens in the browser. The first time, your players choose
   **Join a party** on Windows, or **Open my character → Join a party** on a Mac, and pick your game
   from the list. Click **Let in** at the top of the dashboard if their sheet shows the same
   number. If your game isn't on their list, send them the code from **Copy invite**. After that they only choose **Rejoin last party**.
3. Playing on an Owlbear map? Click **Open map** at the top of the dashboard.
4. If macOS asks whether Roundtable may accept incoming connections, click **Allow**. It only asks
   when the Mac's firewall is on.

The room keeps running in the background, and the Mac won't fall asleep by itself while it does.
Closing the lid still puts it to sleep and disconnects the players.

- **Preparing for next time?** Choose **Plan fights** to set up maps and enemies without a room.
- **Closed the dashboard by accident?** Open the app, choose **Start session as DM**, then **Open the dashboard**.
- **Finished?** Do the same and choose **Stop hosting**. The room also stops by itself once
  everyone has left and the dashboard has been closed for half an hour.
- **Next session:** choose **Resume last room** to get the same players and fights back. If the
  app says the Mac's address changed, send a fresh invitation.

**Listen to the table** (dashboard **Settings → This screen**) hears the damage as people say it. The
first time, it downloads about 600 MB. Allow the microphone when the browser asks. If macOS then says
the browser has no access, turn it on in **System Settings → Privacy & Security → Microphone**. In
Safari the microphone gets a small window of its own: leave it open while you play.

**Record the session** (also under **This screen**) saves the whole evening as one MP3 in your
**Music** folder, under **Roundtable recordings**. Keep the lid open: a sleeping Mac records nothing.

5etools monsters are imported from the dashboard's **Monster library**, and stay there. Owlbear
Rodeo pairs with the code on the dashboard, the same as on Windows. Use Chrome for Owlbear.

## Joining a party

1. Open the app and choose **Open my character**, then pick your character file. For an Aurora save,
   also choose **Choose folder…** for your content folder (you can add more than one, in Aurora's
   load order). The app remembers these next time.
   No file? Choose **Type it in** and fill in the page that opens in your browser. The character is
   saved in `Roundtable Characters` in your home folder.
2. Choose **Join a party**, check your display name, and pick your DM's game. The DM lets you in.
   If the game isn't on the list, choose **Type or paste an invitation…** and enter the code from
   the DM's **Copy invite**.
   If macOS asks to let Roundtable find devices on your local network, click **Allow**, then
   **Look again**.
   Playing from a different home or network? Install [Tailscale](https://tailscale.com/download)
   and join the DM's tailnet first, then type or paste the DM's invitation. The list only shows games on your own network.
3. Your sheet opens in the browser and connects to the DM. The app has no window of its own:
   it keeps running in the background while the sheet is open, and quits by itself about five
   minutes after you close the sheet.

To play a fight in a scene such as Skywell, choose it under **Combat scene** in the sheet's
settings, then **Open scene**. Scenes need a party.

Next session, open the app and choose **Rejoin last party** to return to the same room without
a new invitation. **Play solo** opens the sheet without a party.

To pick up changes to your character, copy the new file over the old one, then use
**⚙ → Session → Refresh character** on the sheet. A character you typed in has **⚙ → Session → Edit
character** instead.

## If something goes wrong

- **"Could not connect" / stays on Reconnecting:** check you are on the same Wi-Fi as the DM, and
  that the DM's firewall allows Roundtable (on a Mac: **System Settings → Network → Firewall →
  Options**; on Windows: the Roundtable party helper). On your own Mac, check **System Settings →
  Privacy & Security → Local Network**. If you are not on the DM's network, everyone (DM included) needs to be signed in to the
  DM's [Tailscale](https://tailscale.com/download) network, and the DM must host on the Tailscale
  adapter. See the multiplayer section of the main [README](../README.md).
- **"That isn't the whole invitation":** ask the DM to press **Copy invite** again and paste all of it.
- **"Your DM has a different version of the app":** both apps must come from the same build.
- Errors also go to `~/Library/Application Support/Aurora Combat Tracker/player-service.log`,
  or `dm-service.log` when hosting.
- Your party bindings, previews and settings live in
  `~/Library/Application Support/Aurora Combat Tracker` (the folder keeps the app's old name).
  Unlike Windows, macOS has no DPAPI here, so the party binding file is protected by file permissions (only your user can read it).
