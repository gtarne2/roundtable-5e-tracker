using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

// The browser form for typing in a character (R157). The party helper serves the page, says
// where it is, and then says which file it saved. Closing its input ends it.
internal sealed class CharacterForm : IDisposable
{
    private Process helper;
    internal string Url { get; private set; }
    internal bool IsOpen { get { return helper != null && !helper.HasExited; } }

    // Where new characters go: an ordinary folder the file dialogs show.
    internal static string Folder
    {
        get
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "Roundtable Characters");
        }
    }

    // The mark the form writes near the top of its files.
    internal static bool Made(string path)
    {
        if (path == null || !path.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) return false;
        try
        {
            using (var reader = new StreamReader(path, Encoding.UTF8))
            {
                var start = new char[200];
                return new string(start, 0, reader.ReadBlock(start, 0, start.Length)).Contains("\"roundtable-character\"");
            }
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    internal static async Task<CharacterForm> Start(string file, bool fromSheet)
    {
        var form = new CharacterForm { helper = new Process { StartInfo = new ProcessStartInfo(
            Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "aurora-party.exe"), "character") {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        }}};
        try
        {
            form.helper.Start();
            form.helper.StandardInput.WriteLine(PartySession.Ascii(new { file, folder = Folder, from_sheet = fromSheet }));
            form.helper.StandardInput.Flush();
            var errors = form.helper.StandardError.ReadToEndAsync();
            var ready = await form.Read(TimeSpan.FromSeconds(20));
            if (ready == null) throw new IOException((await errors).Trim());
            form.Url = ready["url"];
            return form;
        }
        catch { form.Dispose(); throw; }
    }

    // Null once the page has gone without saving.
    internal Task<Dictionary<string, string>> Saved() { return Read(null); }

    private async Task<Dictionary<string, string>> Read(TimeSpan? limit)
    {
        var line = helper.StandardOutput.ReadLineAsync();
        if (limit != null && await Task.WhenAny(line, Task.Delay(limit.Value)) != line)
            throw new IOException("The character form did not start.");
        var text = await line;
        return text == null ? null : new JavaScriptSerializer().Deserialize<Dictionary<string, string>>(text);
    }

    public void Dispose()
    {
        if (helper == null) return;
        try { helper.StandardInput.Close(); } catch (InvalidOperationException) { } catch (IOException) { }
        helper.Dispose();
        helper = null;
    }
}
