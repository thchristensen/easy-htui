# Guided test for a remote control: asks for each button in turn, then shows what
# Windows received. Results are saved to logs\remote-test.txt.
param([int]$SecondsPerButton = 8, [int]$Presses = 5, [string[]]$Buttons = @('Up', 'Down', 'Left', 'Right', 'OK', 'Back', 'Home', 'Menu', 'Volume up', 'Volume down', 'Mute'))

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public class RemoteTest : Form {
    [StructLayout(LayoutKind.Sequential)] struct RawDevice { public ushort Page, Usage; public uint Flags; public IntPtr Target; }
    [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterRawInputDevices(RawDevice[] devices, uint count, uint size);
    [DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr input, uint command, byte[] data, ref uint size, uint headerSize);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint GetRawInputDeviceInfo(IntPtr device, uint command, StringBuilder data, ref uint size);

    readonly int Presses;
    readonly string[] buttons;
    readonly int seconds;
    readonly Label title = new Label(), detail = new Label();
    readonly Timer timer = new Timer();
    readonly HashSet<string> held = new HashSet<string>();
    readonly StringBuilder timeline = new StringBuilder(); // every press (v) and release (^), in ms
    readonly StringBuilder report = new StringBuilder();
    Dictionary<string, int> signals = new Dictionary<string, int>();
    List<string> order = new List<string>();
    int step = -1;
    bool lostFocus;
    public static bool AllowSimulated;
    DateTime stepEnds = DateTime.Now.AddSeconds(5);
    public string Report { get { return report.ToString(); } }

    public RemoteTest(string[] buttons, int seconds, int presses) {
        Presses = presses;
        this.buttons = buttons;
        this.seconds = seconds;
        Text = "Easy HTUI remote test";
        BackColor = Color.FromArgb(15, 19, 29);
        ForeColor = Color.White;
        TopMost = true;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(900, 480);
        title.Font = new Font("Segoe UI", 30);
        title.SetBounds(30, 30, 840, 70);
        detail.Font = new Font("Segoe UI", 15);
        detail.SetBounds(30, 110, 840, 350);
        Controls.Add(title);
        Controls.Add(detail);
        timer.Interval = 100;
        timer.Tick += delegate { Tick(); };
        timer.Start();
    }

    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);
        // Keyboard, mouse, media and system buttons, even if a button opens another window
        ushort[,] kinds = { { 1, 6 }, { 1, 2 }, { 12, 1 }, { 1, 0x80 } };
        RawDevice[] devices = new RawDevice[4];
        for (int i = 0; i < 4; i++) devices[i] = new RawDevice { Page = kinds[i, 0], Usage = kinds[i, 1], Flags = 0x100, Target = Handle };
        if (!RegisterRawInputDevices(devices, 4, (uint)Marshal.SizeOf(typeof(RawDevice)))) throw new Exception("Could not listen for buttons");
    }

    // Stop buttons from doing anything in this window
    protected override bool ProcessCmdKey(ref Message message, Keys key) { return key != (Keys.Alt | Keys.F4); }

    protected override void WndProc(ref Message message) {
        if (message.Msg == 0xFF) Read(message.LParam);
        base.WndProc(ref message);
    }

    static string DeviceName(IntPtr device) {
        uint size = 512;
        StringBuilder name = new StringBuilder(512);
        GetRawInputDeviceInfo(device, 0x20000007, name, ref size);
        string upper = name.ToString().ToUpperInvariant();
        if (upper.Contains("620A")) return "Bluetooth remote";
        if (upper.Contains("VID_248A")) return "USB receiver 248A";
        if (upper.Contains("VID_1915")) return "USB receiver 1915";
        string[] parts = upper.Split('#');
        return parts.Length > 1 ? parts[1] : "unknown device";
    }

    void Read(IntPtr handle) {
        if (step < 0 || step >= buttons.Length) return;
        long now = (long)(DateTime.Now - stepEnds.AddSeconds(-seconds)).TotalMilliseconds;
        uint header = (uint)(8 + 2 * IntPtr.Size), size = 0;
        GetRawInputData(handle, 0x10000003, null, ref size, header);
        byte[] data = new byte[size];
        if (size == 0 || GetRawInputData(handle, 0x10000003, data, ref size, header) != size) return;
        int type = BitConverter.ToInt32(data, 0), at = (int)header;
        IntPtr device = IntPtr.Size == 8 ? new IntPtr(BitConverter.ToInt64(data, 8)) : new IntPtr(BitConverter.ToInt32(data, 8));
        if (type == 1 && device == IntPtr.Zero && !AllowSimulated) return; // Windows repeats media buttons as keys
        string from = "  [" + DeviceName(device) + "]";

        if (type == 1) {
            int flags = BitConverter.ToUInt16(data, at + 2), key = BitConverter.ToUInt16(data, at + 6);
            if (key == 0xFF) return;
            // Don't record what is being typed if another program is in use
            bool typing = key >= 0x30 && key <= 0x5A && Form.ActiveForm != this;
            string name = (typing ? "letter or digit" : "key " + (Keys)key + " (0x" + key.ToString("X2") + ")") + from;
            bool released = (flags & 1) != 0;
            if (timeline.Length < 1500) timeline.Append((released ? " ^" : " v") + now);
            if (released) held.Remove(name);
            else if (held.Add(name)) Add(name);
            else Add("(repeat, or a press whose release was lost) " + name);
        } else if (type == 0) {
            int buttonFlags = BitConverter.ToUInt16(data, at + 4);
            if ((buttonFlags & 1) != 0) Add("left click" + from);
            if ((buttonFlags & 4) != 0) Add("right click" + from);
            if ((buttonFlags & 16) != 0) Add("middle click" + from);
            if ((buttonFlags & 0x140) != 0) Add("mouse side button" + from);
            if ((buttonFlags & 0x400) != 0) Add("mouse wheel" + from);
        } else {
            int length = BitConverter.ToInt32(data, at), count = BitConverter.ToInt32(data, at + 4);
            for (int i = 0; i < count; i++) {
                bool pressed = false;
                for (int b = 1; b < length; b++) if (data[at + 8 + i * length + b] != 0) pressed = true;
                if (timeline.Length < 1500) timeline.Append((pressed ? " v" : " ^") + now);
                if (pressed) Add("media " + BitConverter.ToString(data, at + 8 + i * length, length) + from);
            }
        }
    }

    void Add(string signal) {
        if (!signals.ContainsKey(signal)) { signals[signal] = 0; order.Add(signal); }
        signals[signal]++;
    }

    string Lines() {
        StringBuilder text = new StringBuilder();
        foreach (string signal in order) text.AppendLine("    " + signals[signal] + " x " + signal);
        return text.ToString();
    }

    void Tick() {
        if (step >= buttons.Length) return;
        if (Form.ActiveForm != this) { if (step >= 0) lostFocus = true; Activate(); }
        double left = (stepEnds - DateTime.Now).TotalSeconds;
        if (left <= 0) {
            if (step >= 0) {
                report.AppendLine(buttons[step] + ":" + (lostFocus ? "  (another window took over)" : ""));
                report.Append(order.Count == 0 ? "    nothing received\r\n" : Lines());
                if (timeline.Length > 0) report.AppendLine("    timing:" + timeline);
            }
            step++;
            signals = new Dictionary<string, int>();
            order = new List<string>();
            held.Clear();
            timeline.Length = 0;
            lostFocus = false;
            stepEnds = DateTime.Now.AddSeconds(seconds);
            if (step >= buttons.Length) { timer.Stop(); DialogResult = DialogResult.OK; Close(); return; }
            left = seconds;
        }
        if (step < 0) {
            title.Text = "Get your remote ready";
            detail.Text = "Click this window once and turn pointer mode off. You'll be asked to press each button " + Presses + " times.\nNo such button? Just wait.\n\nStarting in " + Math.Ceiling(left);
        } else {
            title.Text = "Press " + buttons[step] + " " + Presses + " times";
            detail.Text = "Button " + (step + 1) + " of " + buttons.Length + "  -  next in " + Math.Ceiling(left) + "\n\n" + (order.Count == 0 ? "Nothing received yet" : Lines());
        }
    }
}
'@

[RemoteTest]::AllowSimulated = [bool]$env:HTUI_TEST_SIMULATED
$test = New-Object RemoteTest -ArgumentList $Buttons, $SecondsPerButton, $Presses
$finished = $test.ShowDialog() -eq 'OK'
$report = $test.Report
if (-not $finished) { $report += "(stopped early)`r`n" }
$logs = Join-Path $PSScriptRoot 'logs'
New-Item -ItemType Directory -Force $logs | Out-Null
$report | Out-File (Join-Path $logs 'remote-test.txt') -Encoding utf8
$report
"Saved to $logs\remote-test.txt"
