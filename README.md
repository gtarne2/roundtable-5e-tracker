# Roundtable: 5e Tracker

A personal Windows companion app for fifth edition (5e) characters. It opens characters made in Aurora, D&D Beyond, Foundry VTT, Fight Club 5e and Fantasy Grounds. It brings attacks, spells, scrolls, and companion abilities together on a combat sheet and keeps encounter state between sessions. A DM can host a home Wi-Fi party with a dashboard, monster library and shared initiative, and link it to an Owlbear Rodeo map.

Current development happens on the `dev` branch. Start with the [handoff](docs/handoff.md) for what ships, what is open and what is planned.

- [User requirements](docs/requirements.md)
- [Architecture](docs/architecture.md)
- [Windows development and workflow](docs/development.md)
- [Multiplayer UI handoff](docs/multiplayer-ui.md)
- Latest Windows build of `dev`: [Roundtable-5e-Tracker-Windows.zip](https://github.com/gtarne2/roundtable-5e-tracker/releases/download/dev-build/Roundtable-5e-Tracker-Windows.zip) (rebuilt by GitHub Actions on every push to `dev`)
- [Owlbear Rodeo extension](owlbear/) · manifest `https://gtarne2.github.io/roundtable-5e-tracker/manifest.json`
- [Shared agent instructions](AGENTS.md) · [Current development handoff](docs/handoff.md)

## Open the tracker on Windows

Extract the Windows package and double-click **Roundtable 5e Tracker.exe**.
If you are running from source, first run `cargo build --release --bins`
and `.\launcher\build.cmd`, then open the launcher in `target\release`.

1. Click **Browse** and select your character file. See [Characters from other apps](#characters-from-other-apps) for how to get one. No file? Click **New character...** and [type it in](#characters-without-a-file).
2. For an Aurora save, click **Add folder** to scan a parent folder and all its subfolders for XML each time you open the sheet. You can also use **Add files** for individual XML files or open the sheet with the save alone. Files inside a folder load in path order. To give an override priority, add it separately and move it below the folder.
3. Click **Open Combat Sheet** to open it in your default browser.

To see how it plays first, click **Try a practice fight**. It opens the DM dashboard on a ready-made party and fight, with no files or other players needed. The Mac app has the same choice.

For multiplayer, use the buttons at the top of the launcher. The DM clicks **Start session**, which needs no character and brings back last week's room with its players, enemies and prepared fights. **Plan fights** is for the days before: set up maps, enemies and their starting spots, with no room open. The first time, each player clicks **Join a party**, picks their character and the DM's game from the list, and the DM clicks **Let in** on the dashboard once both screens show the same number. If the game isn't on the list, the DM clicks **Copy invite** and the player types or pastes that code instead. After that, players only click **Rejoin last party**, even if the DM's address changed. **New DM room...** starts over with new players, **DM network...** picks another network adapter, and **Host as a player** hosts with a character.

A player who prefers paper can join from a phone or tablet on the same Wi-Fi. The DM opens **Room → Phones and tablets**, turns it on, and the player scans the QR code. Their phone shows the turn order, keeps their HP and sends their damage to the DM. Adding the page to the phone's Home Screen gives it a Roundtable 5e icon.

The party room works on one local network. If players are in different homes or on different networks, use [Tailscale](https://tailscale.com/download) (free, works like Hamachi). The DM creates a tailnet, every player installs Tailscale and joins it, and everyone stays signed in during the session. When hosting, the DM clicks **DM network...** (or **New DM room...** the first time) and selects the **Tailscale** adapter (its address starts with `100.`) instead of Wi-Fi, then copies the invite as usual; the invitation carries the DM's Tailscale address, so players paste it the same way. If the room was first hosted on Wi-Fi, choose the Tailscale adapter when resuming and send a fresh invitation. The DM's Windows firewall still needs to allow the Roundtable party helper (`aurora-party.exe`). Do not forward ports on your router to expose the party room to the internet.

Use the same current package on every computer. For an **Incompatible party version** message, update the helpers, resume the host room, and copy a current invitation if a player needs to join. The updated package can resume saved memberships.

On the DM dashboard, open **Monster library** to search the bundled SRD packs offline. The library opens on **2014 (SRD 5.1)**. Choose **2024 (SRD 5.2.1)** from Pack to use the newer rules in the same encounter. Select a creature to preview its rules and add it to initiative. **Pack credits** shows the source and license. [2014 notices](content/monster-packs/SRD-5.1-NOTICES.txt) · [2024 notices](content/monster-packs/SRD-5.2.1-NOTICES.txt)

Players submit their turn order in **Combat → Initiative**. In **Party**, they choose **Party name only**, **Vitals** (the default), or **Character details** and can answer DM questions and accept or decline offers at any sharing level. The DM screen follows the fight: set-up shows Start encounter and the enemy tools, a fight shows Next Turn with anything waiting on the DM right under it, and after a fight a strip offers Clear the field and party rests (Settings can switch back to the classic screen). The DM can give a player Inspiration with **★ Inspire** on their card; the player's **Character** page tracks Inspiration, Exhaustion and Hit Dice (spent in the short rest dialog) and shows abilities with their saves first. The DM starts and advances the encounter, sends damage or healing to a player from the HP box on their card, can turn on **Quick hit** in Settings to send an enemy attack's printed average in one click, records strikes under **Monster actions**, and uses **Recorded actions** to ask about a strike or confirm final damage. **Manual** is the default. **Assist** offers optional rolls, comparisons and damage suggestions from available rules and defenses. Game time, rosters and encounter files are under **Files** in the dashboard header. **Save current roster** saves the DM's roster and position in the same room. **Export encounter** saves the order, enemies with their stat blocks and counters, round and turn pointer to a JSON file without player identities or recorded strikes. To continue in another room, end the current encounter, choose **Import encounter**, pair each exported player seat with a player who has joined (or leave it out), then **Start encounter**.

To bring in more monsters, choose **Import 5etools files** or **Import 5etools folder** in the Monster library and select bestiary JSON such as `data/bestiary/bestiary-mm.json`. Each file becomes a pack named after its book and edition. To load the same books every time, add the files or folders to **5etools bestiary JSON** on the launcher's first screen; a DM room loads them when it starts.

When the DM applies damage to an enemy, choose a damage type and the card applies the monster's immunities, resistances and vulnerabilities, with a **Magical or silvered** check for clauses that depend on it. **Add a timed condition** on an enemy counts down at the start or end of a chosen turn; players never see timers. A joined player casting a save spell can choose **Saving throws by the DM** to send the targets and damage to the DM's area queue, where **All failed** or **All saved** settles them in one click before **Apply**. Buff spells such as Bless, Longstrider, Shield of Faith and Warding Bond show a target list in the cast dialog and apply on each chosen player's sheet. Effects can also carry stat changes in **Stat changes**.

Damage and healing sent to a player appear on their encounter rail with what accepting would do (for example HP 27 → 15 and the concentration DC), and a sheet setting can accept them automatically with Undo.

Someone at the table who doesn't want to use the app can still play: **Add a player** on the DM dashboard puts them in the turn order and on the Owlbear map. Only a name is needed. Give them a max HP to track it for them, or leave it blank and they keep their own.

During a fight, the DM can ask players about a reaction from an enemy card (**Leaves reach**, **Casts a spell**, **Attacks**): each asked player answers **React** or **Pass** on their encounter rail. A player whose reaction is spent, or who has nothing that answers that kind of call, isn't prompted; their sheet passes and the dashboard says why. The dashboard rates the encounter's difficulty for the party level and size (2014 or 2024 rules), lists **Lasting spell areas** such as Spirit Guardians so their damage can be rolled and queued when an enemy enters or starts its turn inside, and shows a fight recap when the encounter ends, which players can add to their Journal. At 0 HP the HP card tracks death saves: type the d20 you rolled or click **Success** or **Failure** (or turn on ⚙ Settings → Roll death saves for me), and the DM sees them on your party card. **Party rest** on the DM dashboard asks every player to take a short or long rest on their own sheet. Summon spells from Tasha's, the 2024 Player's Handbook and Fizban's (such as Summon Beast) offer **Add it to Companions** in the cast dialog, with the creature's numbers at the chosen slot.

### Characters from other apps

| App | How to get the file |
| --- | --- |
| Aurora | Use the `.dnd5e` save itself. Add your Aurora content folder so the sheet has its rules text. |
| D&D Beyond | Open the character, click **Manage** near its name, then **Export to PDF**. Use the PDF as downloaded: printing it to a new PDF removes the boxes the tracker reads. |
| Foundry VTT | Right-click the character in the Actors tab and choose **Export Data** (`.json`). Players may need the GM to allow this or do it for them. |
| Fight Club 5e | Export the character from the app as `.xml` and move the file to your computer. The shortened copy for a Game Master (`… GM.xml`) does not hold enough. |
| Fantasy Grounds | Export the character from the character selection window (`.xml`). |

The official 2014 fillable character sheet PDF works too. The tracker reads only the file you pick. It does not sign in to these services or download anything from them, and D&D Beyond links do not work.

Numbers come from the file, or are worked out from it when the app does not store them. Look the sheet over once before you play. Rules text comes from the file as well, and from the free SRD when the file has none; a spell or feature from another book then shows only its name and numbers. Companions and pets are not in these files in a usable form, so add them under **Companions**.

After levelling up, export again, save it over the old file with the same name, and use **⚙ → Session → Refresh character**. A file with another name opens as a new character with its own HP and notes.

### Characters without a file

If you only have a paper sheet, click **New character...** in the launcher (**Type it in** on a Mac). A page opens in your browser. Type your name, class, level, Armor Class, Hit Points, ability scores, weapons and spells, then click **Save and open my sheet**. **Save and join a party** goes on to the invitation instead.

The free SRD rules of 2014 or 2024 fill in the rest: saving throws, spell slots, class and species features, weapon numbers, and rules texts. The numbers they work out are grey, and you can type over any of them. Names from other books work too, but only show what you type, so look their text up in your book.

The character is saved in `Documents\Roundtable Characters` (`Roundtable Characters` in your home folder on a Mac). To level up or fix something, use **⚙ → Session → Edit character** on the sheet or **Edit...** in the launcher. Your open sheet takes the change when you go back to it.

### Owlbear Rodeo

In Owlbear Rodeo, add the extension from `https://gtarne2.github.io/roundtable-5e-tracker/manifest.json`. On the DM dashboard, click **Open map**. Open your profile in Owlbear and pick your room; it links by itself. The first time, also click **Invite Players** in Owlbear, which gives Roundtable the room's link, for the projector and the players' **Map** button. **Projector window** then opens the same room as the players see it, in a window of its own to drag to the projector or cast to a TV (browser menu, **Cast, save, and share**, **Cast**). The first time, accept **Projector**'s request to join in Owlbear. If the map can't link itself, open **Link by hand**: open the extension in Owlbear, open its bridge window and enter the code. The DM adds the encounter to the map from the extension; hidden enemies stay hidden and unnamed until revealed, and enemy tokens never show HP. Players with the extension loaded can place spell templates from the cast dialog (they move gently, and each screen can set how strongly or turn it off), see who is inside, and send area damage to the DM's queue. Drag a box around several tokens and right-click for **Damage them all**. The token whose turn it is gets a yellow ring and a downed row gets a red ring. Under **HP on tokens** in the extension, the DM can turn on an orange **Bloodied** ring for enemies at half HP or less and HP bars under player tokens; both are off by default and neither shows numbers. A player's sheet portrait (with a crop editor) becomes their token, otherwise a class icon; **Art…** in the extension sets art for a creature type or class.

Supported cantrips show their dice at your character's level. Choose a slot in the cast dialog to
preview supported damage, healing, or projectile counts. Class features can use imported counters
and shared pools such as Ki or Sorcery Points.

The launcher remembers your file selections and stays in the Windows notification area. After editing
the character in its own app, open **⚙ → Session → Refresh character** and review the changes before applying
them. Use the launcher to edit the content file list. **Session** also exports and restores tracker
backups. To move an existing tracker session to another character file, open that copy and restore the backup there.

### Table screen

If your table uses paper maps or no map, press **Table screen** on the DM dashboard, drag the new window to a TV or projector and press **F**. It shows the round, whose turn it is, who is next and everyone's conditions. Hidden enemies read only "DM turn", and no HP numbers appear.

A smart TV can open the same screen in its own web browser, with no cable. Press **Room → Smart TV** on the DM dashboard, turn it on, and type the address it shows into the TV's browser with the remote. The TV has to be on the same Wi-Fi, and any device on that Wi-Fi can open the page while it is on. Roku devices have no web browser.

### Listen to the table

The DM dashboard can hear the damage as people say it. Turn on **Settings → This screen → Listen to the table** and press **Download it** once (about 600 MB, free). Then press **Listen** and play the way you always do: “I attack Goblin 2.” “Does a 17 hit?” “It hits.” “8 damage.” About a second later **8 to Goblin 2?** shows above the turn order, and **Deal it** or the space bar applies it. You don't need the name: “the big guy”, “the hurt one” or “the same guy as before” works too, and with a linked Owlbear map so does “the guy right in front of me” or “the one next to Selene”. If more than one creature fits, it asks. A monster's hit on a player, healing (“I heal Eggwig for 9”) and temporary HP (“everyone in range gets 8 temp HP”) work the same way, and “8 plus 7 damage” is added up. Spells and abilities go in the fight log by themselves, even when the name isn't quite right, with an Undo. “The goblin is prone” offers the condition, “Goblin 1 fails, Goblin 2 saves” fills in an area spell's saves, and “I'm done” offers **Next Turn**. The player sees their own spells on their sheet, where the space bar casts it: the action, the slot and the area on the map.

Everything runs on the DM's computer. Nothing said is sent anywhere, and listening saves nothing unless you press **Missed it**. If people chat during turns, press **Teach** for the DM and each player: once it knows both voices, it hears only the DM and the player whose turn it is. A voice sample stays on that computer until **Forget**. If it keeps missing a character's name, press the name under **Names** and say one line. When it gets something wrong, **Missed it** keeps the last 20 seconds of words (not the sound) on that computer, and you can save them as a file for a bug report.

### Record the session

For a recap from [Saga20](https://saga20.com) or a similar tool, turn on **Settings → This screen → Record the session**. **Record**, at the top of the dashboard, saves everything said at the table as one MP3 in your **Music** folder, under **Roundtable recordings**: about 43 MB an hour, and nothing to download. Ask everyone first. When the evening is over, press it again, then **Stop and save**, and upload the file yourself. If the page closes or the computer crashes, what was said is kept and the same file goes on. With **Listen for damage and abilities during fights** ticked, listening turns itself on for each fight and off again after it.

## Play on a Mac

The DM and players can each use a Mac with `Roundtable 5e Tracker.app`, and mix with Windows PCs in one room. [Download the latest Mac build](https://github.com/gtarne2/roundtable-5e-tracker/releases/download/dev-build-mac/Roundtable-5e-Tracker-Mac.zip), made by GitHub Actions from `dev`. It is unsigned, so the first launch needs one extra step. See [Roundtable for Mac](docs/mac-player.md).

## Generate a sheet from the command line

From the repository root, generate a local HTML sheet and open it in a browser.

```powershell
cargo run --bin combat-sheet -- tests/fixtures/combat-sheet.dnd5e tests/fixtures/combat-sheet.xml > target/combat-sheet.html
```

Use your own save and content XML paths to preview your character. Supply multiple content files in Aurora load order, with overrides last.

Use **Layout** to reorder or hide combat sections and override missing or conditional stats. Pin a stat or combat option to keep a copy above the action groups. **Full sheet** opens your character’s background, personality, and lore. The browser saves preferences for each character in that preview.

Select **Use scroll** or **Use item** to record one unit spent. The sheet immediately updates the quantity on the action row and its favorites copies.

Select **Cast** on a concentration spell or use its scroll. The header shows the active spell and remaining duration. Use **Manage** to advance in-game time, or **Damage** to enter damage after reductions and choose the rules for the save DC. Record the result of each prompted Constitution save.

Expand a card in the **Companions** sidebar to adjust HP, track charges, add a condition, or inspect attacks and abilities. Add an imported template or a custom companion from either the sidebar or the **Companions** page. Collapse the sidebar for more room in Combat.

Use **Initiative** in the **Encounter** panel to set the order. **Next Turn** advances to the next participant. Without other initiative entries, each click advances one round. **Undo** reverses the last combat change shown in the panel. The HP card holds **Set HP**, **Damage**, and **Rest**. Damage uses temporary HP first. Long rests heal to known maximum HP and clear temporary HP. For a short rest, enter the healing you rolled. The preview saves progress locally.

Use **End Encounter** to pause initiative while keeping HP, resources, companions, concentration, and effects. **Start Encounter** begins again at round one with the same roster. Use **Undo** to return to the previous turn and round.

Choose an action tab or search across visible groups. Selecting a row opens its details beside the list on desktop and within the row on narrow screens. Drag the desktop divider to resize the panes, or use **Hide details** to widen the action list. Select an ability tile to inspect its check and saving throw. **Attack** records your latest weapon attack for the encounter. **Character** opens the full sheet and **Layout** opens display preferences.

Open **Roll Bonuses** below the ability tiles to search skills, saves, ability checks, attack and spell rolls, initiative, and tool proficiencies. Expand a roll to see its available components.

**Character** puts skills, saves, passive scores, and exploration information together. In Combat, select **Skills** to show the list in the details pane. Use **Find on sheet** or press `/` to look up a feature, spell, check, or item from any page.

During exploration or roleplay, use **Character**, **Companions**, **Inventory**, or **Journal**. Add dated Journal entries with links to sheet references or encounter activity. Your original journal and notes stay available below them. In Combat, **Activity** shows the current log and **More → Rosters and archive** holds saved rosters and previous encounters.

Use **Pin to Quick Actions** in the inspector or **Pin action** in the strip to add a direct execution shortcut. The star keeps an option in **Favorites** for browsing. Use **Organize favorites** on that tab to reorder your pins. The strip also offers cannon creation and activation for imported variants. Use the × next to a shortcut to unpin it.

Use **Traits** to find features and **Track uses or effect** to set up a counter or toggle. Create a shared pool such as Ki in **Manage resources**, then choose it and set the cost on each ability. **Tracked abilities** also holds custom imbuements and known Artificer infusions. During a long rest, you can review prepared spells and switch which imbuements and infusions are active. **Bonus Action** lists supported ongoing actions, such as Heat Metal and active Eldritch Cannons.

Expand a tracked ability by selecting its name. In **Add** or **Edit**, search for a spell, feature, item, or ongoing effect to link, and enter any custom description or notes.

On **Features & Traits**, choose **Organize groups** to collect and reorder the features you use together. Moxie has a shared counter in Resources. Spending points, using a limited feature, and recording a failed save update the shared pool and the individual feature counters. **Set up Moxie** lets you enter a maximum when it is missing from the import.

Open an item in **Inventory** to follow its linked attacks. Use **Table notes** on an item or attack to add a reminder or choose which gear a saved attack uses.

In **Inventory**, edit copper, silver, electrum, gold, and platinum in **Currency**. Pending edits persist when you reload. For an Aurora character, choose **Export Aurora copy** to download an updated `.dnd5e` file, then open it in Aurora.

In **Active effects**, add a condition or effect such as **Berserk**, choose its target, and set when it ends. Include a mechanical note such as **Advantage on Strength checks**. For start or end of turn, choose whose turn to follow and how many matching boundaries to count. Use **Advance game time** for elapsed time outside initiative. Edit an effect to adjust its remaining duration, or use **End effect** to end it manually.

To try the cannon variants and a ranger companion, generate the companion playtest sheet.

```powershell
cargo run --bin combat-sheet -- tests/fixtures/companions.dnd5e tests/fixtures/companions.xml > target/companions.html
```

## License and credits

Roundtable: 5e Tracker's own code is released under the [MIT License](LICENSE). Third-party material keeps its own terms:

- Monster stat blocks come from the System Reference Document 5.1 and 5.2.1 by Wizards of the Coast LLC, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/legalcode). See the [2014 notices](content/monster-packs/SRD-5.1-NOTICES.txt) and [2024 notices](content/monster-packs/SRD-5.2.1-NOTICES.txt).
- Some icons are by Lorc and Delapouite from [game-icons.net](https://game-icons.net), under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). See [third-party assets](docs/third-party-assets.md).
- The speech recognizer behind **Listen to the table** is NVIDIA's [Parakeet TDT 0.6B v2](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), run by [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). [VoxLock](https://github.com/arbazsiddiqui/voxlock) keeps the voices apart. Both are under Apache 2.0. They are downloaded only when a DM asks for them.
- Rust libraries and the Owlbear Rodeo SDK are listed with their licenses in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt), which ships in every package.

The tracker does not include any book text beyond the SRD. Monsters you import from 5etools files, and characters and content from Aurora or another app, stay on your own computer.

Roundtable: 5e Tracker is an unofficial fan tool. It is not affiliated with, endorsed or sponsored by Wizards of the Coast, or by the makers of Aurora, D&D Beyond, Foundry VTT, Fight Club 5e, Fantasy Grounds or Owlbear Rodeo. Dungeons & Dragons and D&D are trademarks of Wizards of the Coast LLC. Those names belong to their respective owners.
