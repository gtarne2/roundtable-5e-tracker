using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

// Version details for the file's Properties page. An unsigned exe with blank details looks more
// like throwaway malware to antivirus heuristics, so the launcher says what it is.
[assembly: AssemblyTitle("Roundtable: 5e Tracker")]
[assembly: AssemblyDescription("Launcher for the Roundtable 5e combat sheet and LAN party room")]
[assembly: AssemblyProduct("Roundtable: 5e Tracker")]
[assembly: AssemblyCompany("Roundtable")]
[assembly: AssemblyCopyright("Personal project")]
[assembly: AssemblyVersion("0.1.0.0")]
[assembly: AssemblyFileVersion("0.1.0.0")]

internal sealed class TrackerLauncher : Form
{
    private static readonly string tracker = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "combat-sheet.exe");
    private readonly string appData = Path.Combine(
        Environment.GetEnvironmentVariable("LOCALAPPDATA") ??
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Aurora Combat Tracker"); // old name kept so saved settings carry over
    private readonly TextBox character = new TextBox { ReadOnly = true, TabStop = false };
    private readonly ListBox content = new ListBox
    {
        FormattingEnabled = true,
        HorizontalScrollbar = true,
        IntegralHeight = false
    };
    // 5etools bestiary files and folders a DM room loads into its monster library on start.
    private readonly ListBox bestiary = new ListBox
    {
        FormattingEnabled = true,
        HorizontalScrollbar = true,
        IntegralHeight = false
    };
    private readonly Button bestiaryRemove = new Button { Text = "Remove" };
    private readonly Button remove = new Button { Text = "Remove" };
    private readonly Button up = new Button { Text = "Move up" };
    private readonly Button down = new Button { Text = "Move down" };
    // R157: characters typed into the browser form.
    private readonly Button make = new Button { Text = "New character..." };
    private readonly Button edit = new Button { Text = "Edit...", Visible = false };
    private CharacterForm newForm;
    private CharacterForm editForm;
    private readonly Button open = new Button { Text = "Open Combat Sheet" };
    private readonly Button practice = new Button { Text = "Try a practice fight" };
    private readonly Label status = new Label();
    private readonly Panel selection = new Panel { Dock = DockStyle.Top, Height = 517 };
    private string characterPath;
    private string editing;
    private RefreshBridge bridge;
    private PartySession party;
    // A DM room kept running while this PC also opens a player sheet, for testing both sides
    // on one machine. Its dashboard bridge stays with it.
    private PartySession hostedParty;
    private RefreshBridge hostedBridge;
    // The practice fight and Plan fights (R263) have their own pair, so one can start and end
    // beside a real session. Opening the other takes its place: a plan is saved as it is made.
    private PartySession asideParty;
    private RefreshBridge asideBridge;
    private readonly Stopwatch lifecycleTick = Stopwatch.StartNew();
    private readonly Stopwatch hostProbe = new Stopwatch();
    private bool checkingHost;
    private bool quitting;
    private readonly NotifyIcon tray = new NotifyIcon { Text = "Roundtable: 5e Tracker" };
    private string SettingsPath { get { return Path.Combine(appData, "last-import.txt"); } }
    private string BestiaryPath { get { return Path.Combine(appData, "bestiary-sources.txt"); } }

    [STAThread]
    private static void Main()
    {
        string name;
        using (var user = WindowsIdentity.GetCurrent())
            name = @"Local\AuroraCombatTracker-" + user.User.Value;
        using (var activate = new EventWaitHandle(false, EventResetMode.AutoReset, name + "-activate"))
        using (var instance = new Mutex(false, name))
        {
            bool ownsInstance;
            try { ownsInstance = instance.WaitOne(0); }
            catch (AbandonedMutexException) { ownsInstance = true; }
            if (!ownsInstance)
            {
                var other = OtherCopy();
                if (other != null)
                    MessageBox.Show("Another copy of Roundtable is still open, so this one can't start. It runs from:\n\n" +
                        other + "\n\nTo use this copy, close that one first. If its icon is by the clock, right-click it and choose Quit Roundtable. Then open this one again. " +
                        "Your room comes back with Start session.",
                        "Roundtable: 5e Tracker", MessageBoxButtons.OK, MessageBoxIcon.Information);
                activate.Set();
                return;
            }
            try
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var launcher = new TrackerLauncher(activate))
                    Application.Run(launcher);
            }
            finally { instance.ReleaseMutex(); }
        }
    }

    // The folder of a running copy that isn't this one, such as last week's download. Opening a new
    // version beside it would otherwise quietly bring the old one forward.
    private static string OtherCopy()
    {
        using (var self = Process.GetCurrentProcess())
        {
            var path = Application.ExecutablePath;
            foreach (var process in Process.GetProcessesByName(self.ProcessName))
                using (process)
                {
                    if (process.Id == self.Id || process.SessionId != self.SessionId) continue;
                    try
                    {
                        var running = process.MainModule.FileName;
                        if (!string.Equals(running, path, StringComparison.OrdinalIgnoreCase)) return Path.GetDirectoryName(running);
                    }
                    catch (System.ComponentModel.Win32Exception) { }
                    catch (InvalidOperationException) { }
                }
        }
        return null;
    }

    private TrackerLauncher(EventWaitHandle activate)
    {
        Text = "Roundtable: 5e Tracker";
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("roundtable.ico"))
            Icon = new Icon(stream);
        // The tray takes the drawing made for its own size rather than a shrunken large one.
        tray.Icon = new Icon(Icon, SystemInformation.SmallIconSize);
        ClientSize = new Size(640, 592);
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96, 96);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;

        var browse = new Button { Text = "Browse..." };
        var add = new Button { Text = "Add files..." };
        var folder = new Button { Text = "Add folder..." };
        Controls.Add(selection);
        // R170: the two ways into a game come first. Everything below them is set up once.
        // R263: planning is the DM's third, for the days between games.
        var host = PartyButton("Start session", "session", 16, 12, 196, 38);
        var plan = new Button { Text = "Plan fights" };
        Place(selection, plan, 222, 12, 196, 38);
        plan.Click += async delegate { await OpenPlan(); };
        var join = PartyButton("Join a party", "join", 428, 12, 196, 38);
        host.Font = plan.Font = join.Font = new Font(Font.FontFamily, 11, FontStyle.Bold);
        Place(selection, new Label { Text = "Run the game as DM." }, 16, 54, 196, 20);
        Place(selection, new Label { Text = "Maps and enemies, ready early." }, 222, 54, 200, 20);
        Place(selection, new Label { Text = "Play with the DM's invitation." }, 428, 54, 196, 20);
        // R250: Start session asks nothing. These two keep the questions for whoever needs them.
        PartyButton("New DM room...", "dm", 16, 76, 146, 26);
        PartyButton("DM network...", "resume-dm", 169, 76, 146, 26);
        PartyButton("Rejoin last party", "resume", 325, 76, 146, 26);
        PartyButton("Host as a player", "host", 478, 76, 146, 26);
        Place(selection, new Label { Text = "Character from Aurora, D&&D Beyond (PDF), Foundry VTT, Fight Club 5e or Fantasy Grounds" }, 16, 118, 608, 22);
        Place(selection, character, 16, 143, 510, 25);
        Place(selection, browse, 536, 141, 88, 26);
        Place(selection, new Label { Text = "No character file? Type your character in from a paper sheet." }, 16, 179, 372, 22);
        Place(selection, edit, 394, 174, 106, 26);
        Place(selection, make, 506, 174, 118, 26);
        Place(selection, new Label { Text = "Aurora content XML (optional). Put overrides last." }, 16, 212, 608, 22);
        Place(selection, content, 16, 237, 510, 150);
        Place(selection, add, 536, 237, 88, 26);
        Place(selection, folder, 536, 268, 88, 26);
        Place(selection, remove, 536, 299, 88, 26);
        Place(selection, up, 536, 330, 88, 26);
        Place(selection, down, 536, 361, 88, 26);
        var bestiaryFiles = new Button { Text = "Add files..." };
        var bestiaryFolder = new Button { Text = "Add folder..." };
        Place(selection, new Label { Text = "5etools bestiary JSON (optional). Loaded into the monster library when you host as DM." }, 16, 396, 608, 22);
        Place(selection, bestiary, 16, 421, 510, 88);
        Place(selection, bestiaryFiles, 536, 421, 88, 26);
        Place(selection, bestiaryFolder, 536, 452, 88, 26);
        Place(selection, bestiaryRemove, 536, 483, 88, 26);
        Place(this, status, 16, 522, 608, 22);
        Place(this, open, 452, 548, 172, 30);
        Place(this, practice, 16, 548, 150, 30);
        Place(this, new Label { Text = "New here? No files needed." }, 174, 555, 274, 22);
        practice.Click += async delegate { await OpenPractice(); };
        AcceptButton = open;
        var trayMenu = new ContextMenuStrip();
        trayMenu.Items.Add("Open launcher", null, delegate { ShowLauncher(); });
        trayMenu.Items.Add("Reopen current session", null, delegate {
            var session = bridge ?? asideBridge;
            if (session == null) return;
            try { OpenBrowser(session.PreviewPath); session.KeepAlive(); }
            catch (Exception error) {
                MessageBox.Show(error.Message, "Could not reopen session", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        });
        trayMenu.Items.Add("Reopen DM dashboard", null, delegate {
            if (hostedBridge == null) return;
            try { OpenBrowser(hostedBridge.PreviewPath); hostedBridge.KeepAlive(); }
            catch (Exception error) {
                MessageBox.Show(error.Message, "Could not reopen the DM dashboard", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        });
        trayMenu.Items.Add("Quit Roundtable", null, delegate {
            if (HostingAsDm && MessageBox.Show("This closes your game for the players too. Resume DM room brings it back next time.", "Quit Roundtable?",
                MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
            Quit();
        });
        tray.ContextMenuStrip = trayMenu;
        tray.DoubleClick += delegate { ShowLauncher(); };
        var lifecycle = new System.Windows.Forms.Timer { Interval = 1000 };
        lifecycle.Tick += async delegate { await CheckLifecycle(activate); };
        lifecycle.Start();
        // Closing the window leaves an open game or sheet running from the tray.
        FormClosing += delegate(object sender, FormClosingEventArgs args) {
            if (quitting || args.CloseReason != CloseReason.UserClosing || bridge == null && asideBridge == null) return;
            args.Cancel = true;
            Hide();
            tray.ShowBalloonTip(5000, "Roundtable is still running", "Your open pages keep working. Right-click here to quit.", ToolTipIcon.Info);
        };
        FormClosed += delegate {
            lifecycle.Dispose();
            if (bridge != null) bridge.Dispose();
            if (party != null) party.Dispose();
            DisposeHosted();
            if (newForm != null) newForm.Dispose();
            if (editForm != null) editForm.Dispose();
            DisposeAside();
            tray.Dispose();
            trayMenu.Dispose();
        };

        make.Click += async delegate { await MakeCharacter(null); };
        edit.Click += async delegate { await MakeCharacter(characterPath); };
        browse.Click += delegate { ChooseCharacter(); };
        bestiaryFiles.Click += delegate { AddBestiaryFiles(); };
        bestiaryFolder.Click += delegate { AddBestiaryFolder(); };
        bestiary.Format += delegate(object sender, ListControlConvertEventArgs args)
        {
            args.Value = DisplayPath((string)args.ListItem);
        };
        bestiary.SelectedIndexChanged += delegate { UpdateButtons(); };
        bestiaryRemove.Click += delegate { RemoveBestiary(); };
        add.Click += delegate { AddContent(); };
        folder.Click += delegate { AddContentFolder(); };
        content.Format += delegate(object sender, ListControlConvertEventArgs args)
        {
            args.Value = DisplayPath((string)args.ListItem);
        };
        content.SelectedIndexChanged += delegate { UpdateButtons(); };
        remove.Click += delegate
        {
            int index = content.SelectedIndex;
            content.Items.RemoveAt(index);
            content.SelectedIndex = Math.Min(index, content.Items.Count - 1);
            UpdateButtons();
        };
        up.Click += delegate { MoveContent(-1); };
        down.Click += delegate { MoveContent(1); };
        open.Click += async delegate { await OpenSheet(); };
        RestoreSelections();
        RestoreBestiary();
        UpdateButtons();
    }

    private void AddBestiaryFiles()
    {
        string directory = bestiary.SelectedItem as string;
        if (directory != null && !Directory.Exists(directory)) directory = Path.GetDirectoryName(directory);
        var existing = new HashSet<string>(bestiary.Items.Cast<string>(), StringComparer.OrdinalIgnoreCase);
        foreach (string path in ChooseFiles("Select 5etools bestiary JSON", "5etools bestiary (*.json)|*.json", directory, true))
            if (existing.Add(path))
                bestiary.SelectedIndex = bestiary.Items.Add(path);
        SaveBestiary();
    }

    private void AddBestiaryFolder()
    {
        using (var dialog = new FolderBrowserDialog
        {
            Description = "Select a folder of 5etools bestiary JSON, such as data\\bestiary. Subfolders are included.",
            SelectedPath = bestiary.SelectedItem as string ?? "",
            ShowNewFolderButton = false
        })
        {
            if (dialog.ShowDialog(this) != DialogResult.OK)
                return;
            int index = bestiary.Items.Cast<string>().ToList().FindIndex(
                path => StringComparer.OrdinalIgnoreCase.Equals(path, dialog.SelectedPath));
            bestiary.SelectedIndex = index >= 0 ? index : bestiary.Items.Add(dialog.SelectedPath);
        }
        SaveBestiary();
    }

    private void RemoveBestiary()
    {
        int index = bestiary.SelectedIndex;
        if (index < 0) return;
        bestiary.Items.RemoveAt(index);
        bestiary.SelectedIndex = Math.Min(index, bestiary.Items.Count - 1);
        SaveBestiary();
    }

    private void SaveBestiary()
    {
        try
        {
            Directory.CreateDirectory(appData);
            File.WriteAllLines(BestiaryPath, bestiary.Items.Cast<string>());
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private void RestoreBestiary()
    {
        string[] paths;
        try { paths = File.ReadAllLines(BestiaryPath); }
        catch (IOException) { return; }
        catch (UnauthorizedAccessException) { return; }
        foreach (string path in paths.Where(path => path.Length > 0))
            bestiary.Items.Add(path);
    }

    private void ShowLauncher()
    {
        Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    private async Task CheckLifecycle(EventWaitHandle activate)
    {
        // After sleep, let browsers renew their lease before evaluating idle shutdown.
        if (lifecycleTick.Elapsed >= TimeSpan.FromSeconds(30) && bridge != null) bridge.KeepAlive();
        if (lifecycleTick.Elapsed >= TimeSpan.FromSeconds(30) && hostedBridge != null) hostedBridge.KeepAlive();
        if (lifecycleTick.Elapsed >= TimeSpan.FromSeconds(30) && asideBridge != null) asideBridge.KeepAlive();
        lifecycleTick.Restart();
        if (activate.WaitOne(0)) ShowLauncher();
        if (!selection.Enabled) return;
        if (asideBridge != null)
        {
            if (!asideBridge.IsIdle) return;
            DisposeAside();
            if (!Visible && bridge == null) { Quit(); return; }
        }
        if (Visible || bridge == null || !bridge.IsIdle || checkingHost) return;

        var currentBridge = bridge;
        var currentParty = party;
        var currentHosted = hostedParty;
        if (currentHosted != null)
        {
            if (hostProbe.IsRunning && hostProbe.Elapsed < TimeSpan.FromSeconds(15)) return;
            hostProbe.Restart();
            checkingHost = true;
            try { if (await currentHosted.HasActiveRoom()) return; }
            finally { checkingHost = false; }
        }
        if (currentParty != null && currentParty.IsHosting)
        {
            if (hostProbe.IsRunning && hostProbe.Elapsed < TimeSpan.FromSeconds(15)) return;
            hostProbe.Restart();
            checkingHost = true;
            try { if (await currentParty.HasActiveRoom()) return; }
            finally { checkingHost = false; }
        }
        if (!IsDisposed && !Visible && selection.Enabled && currentBridge == bridge &&
            currentParty == party && currentBridge.IsIdle && asideBridge == null) Quit();
    }

    private bool HostingAsDm
    {
        get { return hostedParty != null || party != null && party.Role == "dm"; }
    }

    private void Quit()
    {
        quitting = true;
        Close();
    }

    private static void OpenBrowser(string path)
    {
        using (Process.Start(new ProcessStartInfo(path) { UseShellExecute = true })) { }
    }

    private Button PartyButton(string text, string mode, int x, int y, int width, int height)
    {
        var button = new Button { Text = text };
        Place(selection, button, x, y, width, height);
        button.Click += async delegate { if (HasCharacterFor(mode)) await OpenParty(mode); };
        return button;
    }

    private static bool ForDm(string mode) { return mode == "session" || mode == "dm" || mode == "resume-dm"; }

    // Playing needs a character, so a first-time player is asked for one on the way in.
    private bool HasCharacterFor(string mode)
    {
        if (ForDm(mode) || characterPath != null) return true;
        ChooseCharacter();
        if (characterPath == null)
        {
            status.Text = "Choose your character first. No file? Click New character... to type it in.";
            return false;
        }
        // An Aurora save usually needs its content too, and the sheet would open without it.
        // Asked once: the next press goes on without.
        if (content.Items.Count > 0 || !characterPath.EndsWith(".dnd5e", StringComparison.OrdinalIgnoreCase)) return true;
        status.Text = "Does it use Aurora content files? Add their folder above. If not, press the button again.";
        return false;
    }

    private static void Place(Control parent, Control control, int x, int y, int width, int height)
    {
        control.SetBounds(x, y, width, height);
        parent.Controls.Add(control);
    }

    // The importer reads the file itself to tell the apps apart.
    private const string CharacterFilter =
        "Character files (*.dnd5e;*.pdf;*.json;*.xml)|*.dnd5e;*.pdf;*.json;*.xml"
        + "|Aurora character (*.dnd5e)|*.dnd5e"
        + "|D&D Beyond or official character sheet (*.pdf)|*.pdf"
        + "|Foundry VTT export (*.json)|*.json"
        + "|Fight Club 5e or Fantasy Grounds export (*.xml)|*.xml";

    private void ChooseCharacter()
    {
        string directory = characterPath != null
            ? Path.GetDirectoryName(characterPath)
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "5e Character Builder");
        string[] paths = ChooseFiles("Select a character", CharacterFilter, directory);
        if (paths.Length == 0)
            return;
        SetCharacter(paths[0]);
        status.Text = "";
        UpdateButtons();
    }

    private string ContentDirectory()
    {
        string directory = null;
        if (content.SelectedItem != null)
        {
            string selected = (string)content.SelectedItem;
            directory = Directory.Exists(selected) ? selected : Path.GetDirectoryName(selected);
        }
        else if (characterPath != null)
        {
            directory = Path.GetDirectoryName(characterPath);
            string custom = Path.Combine(directory, "custom");
            if (Directory.Exists(custom))
                directory = custom;
        }

        return directory;
    }

    private void AddContent()
    {
        var existing = new HashSet<string>(content.Items.Cast<string>(), StringComparer.OrdinalIgnoreCase);
        foreach (string path in ChooseFiles("Select Aurora content XML", "Aurora content (*.xml)|*.xml", ContentDirectory(), true))
        {
            if (existing.Add(path))
                content.SelectedIndex = content.Items.Add(path);
        }
    }

    private void AddContentFolder()
    {
        using (var dialog = new FolderBrowserDialog
        {
            Description = "Select the parent folder containing your Aurora XML. Subfolders are included.",
            SelectedPath = ContentDirectory() ?? "",
            ShowNewFolderButton = false
        })
        {
            if (dialog.ShowDialog(this) != DialogResult.OK)
                return;
            int index = content.Items.Cast<string>().ToList().FindIndex(
                path => StringComparer.OrdinalIgnoreCase.Equals(path, dialog.SelectedPath));
            content.SelectedIndex = index >= 0 ? index : content.Items.Add(dialog.SelectedPath);
        }
    }

    private string[] ChooseFiles(string title, string filter, string directory, bool multiple = false)
    {
        using (var dialog = new OpenFileDialog
        {
            Title = title,
            Filter = filter,
            Multiselect = multiple,
            CheckFileExists = true,
            RestoreDirectory = true,
            InitialDirectory = Directory.Exists(directory) ? directory : ""
        })
        {
            return dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileNames : new string[0];
        }
    }

    private void MoveContent(int offset)
    {
        int index = content.SelectedIndex;
        object item = content.Items[index];
        content.Items.RemoveAt(index);
        content.Items.Insert(index + offset, item);
        content.SelectedIndex = index + offset;
    }

    private void UpdateButtons()
    {
        open.Enabled = selection.Enabled && characterPath != null;
        edit.Visible = CharacterForm.Made(characterPath);
        practice.Enabled = selection.Enabled;
        remove.Enabled = content.SelectedIndex >= 0;
        bestiaryRemove.Enabled = bestiary.SelectedIndex >= 0;
        up.Enabled = content.SelectedIndex > 0;
        down.Enabled = remove.Enabled && content.SelectedIndex < content.Items.Count - 1;
    }

    private static string DisplayPath(string path)
    {
        return Directory.Exists(path) ? "[Folder] " + path
            : Path.GetFileName(path) + "   (" + Path.GetDirectoryName(path) + ")";
    }

    private void SetCharacter(string path)
    {
        characterPath = path;
        character.Text = DisplayPath(path);
    }

    private void RestoreSelections()
    {
        string[] paths;
        try { paths = File.ReadAllLines(SettingsPath); }
        catch (IOException) { return; }
        catch (UnauthorizedAccessException) { return; }
        if (paths.Length == 0 || !File.Exists(paths[0]))
            return;
        SetCharacter(paths[0]);
        foreach (string path in paths.Skip(1).Where(path => path.Length > 0))
            content.Items.Add(path);
    }

    // Opens the form for a new character or for a file it made, then goes on as the player chose.
    private async Task MakeCharacter(string file)
    {
        make.Enabled = edit.Enabled = false;
        CharacterForm form = null;
        try
        {
            // The page that is still open keeps what was typed into it.
            var current = file == null ? newForm : editForm;
            if (current != null && current.IsOpen && (file == null || editing == file))
            {
                OpenBrowser(current.Url);
                return;
            }
            if (current != null) current.Dispose();
            form = await CharacterForm.Start(file, false);
            if (IsDisposed) { form.Dispose(); return; }
            if (file == null) newForm = form;
            else { editForm = form; editing = file; }
            OpenBrowser(form.Url);
            status.Text = "Fill in your character in the browser.";
        }
        catch (Exception error)
        {
            if (!IsDisposed) MessageBox.Show(this, error.Message, "Could not open the character form", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        finally { if (!IsDisposed) make.Enabled = edit.Enabled = true; }

        Dictionary<string, string> saved = null;
        try { saved = await form.Saved(); }
        catch (Exception) { } // The form was closed with the launcher, or replaced.
        if (IsDisposed || !selection.Enabled) return;
        status.Text = "";
        if (saved == null) return;
        SetCharacter(saved["saved"]);
        UpdateButtons();
        if (saved["then"] == "join")
        {
            ShowLauncher();
            await OpenParty("join");
        }
        else await OpenSheet();
    }

    // The open sheet's "Edit character". The sheet reads the file again when the player returns.
    private async Task EditFromSheet(string file)
    {
        if (editForm != null && editForm.IsOpen && editing == file)
        {
            OpenBrowser(editForm.Url);
            return;
        }
        if (editForm != null) editForm.Dispose();
        editForm = await CharacterForm.Start(file, true);
        editing = file;
        OpenBrowser(editForm.Url);
    }

    // R250: a session that is still running only needs its dashboard back.
    private async Task<bool> ReopenDashboard()
    {
        bool beside = hostedParty != null;
        var session = beside ? hostedParty : party;
        var dashboard = beside ? hostedBridge : bridge;
        if (session == null || session.Role != "dm" || dashboard == null || !await session.HasActiveRoom()) return false;
        OpenBrowser(dashboard.PreviewPath);
        dashboard.KeepAlive();
        Hide();
        return true;
    }

    private async Task OpenParty(string mode)
    {
        PartySession candidate = null;
        RefreshBridge lobbyBridge = null;
        try {
            if (mode == "session" && await ReopenDashboard()) return;
            var paths = bestiary.Items.Cast<string>().ToArray();
            var options = mode == "session" ? PartySession.Session(paths) : PartySession.Choose(this, mode, characterPath, paths);
            if (options == null) return;
            // Resuming a host reuses its LAN port and creates a fresh sheet capability.
            if ((mode == "session" || mode.StartsWith("resume")) && party != null) {
                party.Dispose();
                party = null;
            }
            if (ForDm(mode))
            {
                DisposeHosted();
                // The session takes over the maps, and the port Owlbear looks for.
                if (asideParty != null && asideParty.Role == "plan") DisposeAside();
            }
            selection.Enabled = false;
            UpdateButtons();
            status.Text = "Connecting party...";
            candidate = await PartySession.Start(options);
            if (IsDisposed) return;
            if (candidate.Role == "dm") {
                var previews = Path.Combine(appData, "Previews");
                lobbyBridge = new RefreshBridge(previews, null);
                var lobby = candidate.WriteLobby(previews, lobbyBridge.Url);
                lobbyBridge.TrackLobby(lobby);
                OpenBrowser(lobby);
                if (bridge != null) bridge.Dispose();
                bridge = lobbyBridge;
                lobbyBridge = null;
                tray.Visible = true;
                Hide();
            } else {
                // Joining as a player keeps a DM room on this PC running beside the sheet.
                if (party != null && party.Role == "dm") {
                    DisposeHosted();
                    hostedParty = party;
                    hostedBridge = bridge;
                    party = null;
                    bridge = null;
                }
                if (!await OpenSheet(candidate)) return;
            }
            if (party != null) party.Dispose();
            party = candidate;
            candidate = null;
        } catch (Exception error) {
            if (!IsDisposed) MessageBox.Show(this, error.Message, "Could not open party", MessageBoxButtons.OK, MessageBoxIcon.Error);
        } finally {
            if (lobbyBridge != null) lobbyBridge.Dispose();
            if (candidate != null) candidate.Dispose();
            if (!IsDisposed) {
                selection.Enabled = true;
                UpdateButtons();
                status.Text = "";
            }
        }
    }

    // R156: one click, no character or network to choose. A room or sheet that is open keeps running.
    private Task OpenPractice()
    {
        return OpenAside(delegate { return PartySession.Practice(appData); }, "Setting up the fight...", "Could not open the practice fight");
    }

    // R263: the DM's maps and fights, without a room.
    private async Task OpenPlan()
    {
        if (asideParty != null && asideParty.Role == "plan" && !asideBridge.IsIdle)
        {
            OpenBrowser(asideBridge.PreviewPath);
            asideBridge.KeepAlive();
            Hide();
            return;
        }
        await OpenAside(delegate { return PartySession.Plan(bestiary.Items.Cast<string>().ToArray()); }, "Opening your maps...", "Could not open Plan fights");
    }

    private async Task OpenAside(Func<object> options, string doing, string failed)
    {
        PartySession candidate = null;
        RefreshBridge candidateBridge = null;
        try {
            selection.Enabled = false;
            UpdateButtons();
            status.Text = doing;
            DisposeAside();
            candidate = await PartySession.Start(options());
            if (IsDisposed) return;
            var previews = Path.Combine(appData, "Previews");
            candidateBridge = new RefreshBridge(previews, null);
            var lobby = candidate.WriteLobby(previews, candidateBridge.Url);
            candidateBridge.TrackLobby(lobby);
            OpenBrowser(lobby);
            asideParty = candidate;
            asideBridge = candidateBridge;
            candidate = null;
            candidateBridge = null;
            tray.Visible = true;
            Hide();
        } catch (Exception error) {
            if (!IsDisposed) MessageBox.Show(this, error.Message, failed, MessageBoxButtons.OK, MessageBoxIcon.Error);
        } finally {
            if (candidateBridge != null) candidateBridge.Dispose();
            if (candidate != null) candidate.Dispose();
            if (!IsDisposed) {
                selection.Enabled = true;
                UpdateButtons();
                status.Text = "";
            }
        }
    }

    private void DisposeAside()
    {
        if (asideBridge != null) asideBridge.Dispose();
        if (asideParty != null) asideParty.Dispose();
        asideBridge = null;
        asideParty = null;
    }

    private void DisposeHosted()
    {
        if (hostedBridge != null) hostedBridge.Dispose();
        if (hostedParty != null) hostedParty.Dispose();
        hostedBridge = null;
        hostedParty = null;
    }

    private async Task<bool> OpenSheet(PartySession attached = null)
    {
        selection.Enabled = false;
        UpdateButtons();
        status.Text = "Importing character...";
        string[] sources = new[] { characterPath }.Concat(content.Items.Cast<string>()).ToArray();
        RefreshBridge candidate = null;
        try
        {
            candidate = new RefreshBridge(Path.Combine(appData, "Previews"), directory => GeneratePreview(sources, directory), attached == null ? null : attached.Url);
            string source = sources[0];
            if (CharacterForm.Made(source)) candidate.Edit = () => EditFromSheet(source);
            string preview = await candidate.Open();
            if (IsDisposed)
                return false;
            OpenBrowser(preview);
            // A solo sheet on the DM's PC leaves the DM room running.
            if (attached == null && party != null && party.Role == "dm") {
                DisposeHosted();
                hostedParty = party;
                hostedBridge = bridge;
                party = null;
                bridge = null;
            }
            if (bridge != null) bridge.Dispose();
            bridge = candidate;
            candidate = null;
            bool remembered = false;
            try { File.WriteAllLines(SettingsPath, sources); remembered = true; }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            if (!remembered)
                MessageBox.Show(this, "The combat sheet opened, but the launcher could not remember these selections.",
                    "Selections not saved", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            status.Text = "";
            tray.Visible = true;
            Hide();
            if (attached == null && party != null) {
                party.Dispose();
                party = null;
            }
            return true;
        }
        catch (Exception error)
        {
            if (IsDisposed)
                return false;
            status.Text = "Check the selected files and try again.";
            MessageBox.Show(this, error.Message, "Could not open combat sheet", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return false;
        }
        finally
        {
            if (candidate != null) candidate.Dispose();
            if (!IsDisposed)
            {
                selection.Enabled = true;
                UpdateButtons();
            }
        }
    }

    internal static async Task<string> GeneratePreview(string[] sources, string previewDirectory)
    {
        if (!File.Exists(tracker))
            throw new FileNotFoundException("Extract combat-sheet.exe into the same folder as the launcher.");
        // Double trailing separators so they cannot escape the closing quote.
        string arguments = string.Join(" ", new[] { previewDirectory }.Concat(sources).Select(
            path => "\"" + path + new string('\\', path.Length - path.TrimEnd('\\').Length) + "\""));
        using (var process = Process.Start(new ProcessStartInfo(tracker, "--preview-dir " + arguments)
        {
            CreateNoWindow = true,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        }))
        {
            Task<string> output = process.StandardOutput.ReadToEndAsync();
            Task<string> errors = process.StandardError.ReadToEndAsync();
            await Task.WhenAll(output, errors);
            process.WaitForExit();
            if (process.ExitCode != 0)
                throw new InvalidOperationException(errors.Result.Trim());
            return output.Result.TrimEnd('\r', '\n');
        }
    }
}
