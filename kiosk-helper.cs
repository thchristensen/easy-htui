// Brings the dashboard back from games and other programs. kiosk.js runs this through
// PowerShell, and it stops when the kiosk's browser does.
//
// - Home on a remote control, claimed only while the kiosk is not in front
// - View + Menu (Share + Options) held on an Xbox or PlayStation controller
// - a program closing and leaving nothing but the desktop
//
// It never sees any other key. Kept to C# 5, which is what Windows PowerShell compiles.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public class KioskHelper : NativeWindow {
    const int HoldMs = 700, HomeKey = 0xAC, HotKeyId = 1;
    const int WM_INPUT_DEVICE_CHANGE = 0xFE, WM_INPUT = 0xFF, WM_HOTKEY = 0x312;

    [StructLayout(LayoutKind.Sequential)] struct RawDevice { public ushort Page, Usage; public uint Flags; public IntPtr Target; }
    [StructLayout(LayoutKind.Sequential)] struct XInputState { public uint Packet; public ushort Buttons; public byte LeftTrigger, RightTrigger; public short LX, LY, RX, RY; }
    delegate bool EnumProc(IntPtr window, IntPtr data);

    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr window, int id);
    [DllImport("user32.dll")] static extern bool RegisterRawInputDevices(RawDevice[] devices, uint count, uint size);
    [DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr input, uint command, byte[] data, ref uint size, uint headerSize);
    [DllImport("user32.dll")] static extern uint GetRawInputDeviceInfo(IntPtr device, uint command, byte[] data, ref uint size);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int length);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);
    [DllImport("xinput1_4.dll")] static extern int XInputGetState(int index, out XInputState state);

    readonly int browserId;
    readonly Process browser;
    readonly Timer timer = new Timer();
    readonly Dictionary<IntPtr, int[]> devices = new Dictionary<IntPtr, int[]>();   // maker and product of each controller
    readonly HashSet<IntPtr> holding = new HashSet<IntPtr>();                       // PlayStation controllers with both buttons down
    readonly DateTime[] nextXInputCheck = new DateTime[4];
    DateTime? heldSince;
    DateTime? desktopSince;
    bool holdUsed, hasHotKey;
    IntPtr lastProgram;

    // Runs until the browser closes
    public static void Run(int browserId) {
        new KioskHelper(browserId);
        Application.Run();
    }

    KioskHelper(int browserId) {
        this.browserId = browserId;
        browser = Process.GetProcessById(browserId);
        CreateHandle(new CreateParams());
        // Joysticks and gamepads, also in the background, with news of unplugged ones
        RawDevice[] kinds = {
            new RawDevice { Page = 1, Usage = 4, Flags = 0x2100, Target = Handle },
            new RawDevice { Page = 1, Usage = 5, Flags = 0x2100, Target = Handle }
        };
        RegisterRawInputDevices(kinds, 2, (uint)Marshal.SizeOf(typeof(RawDevice)));
        timer.Interval = 50;
        timer.Tick += delegate { Tick(); };
        timer.Start();
    }

    void Tick() {
        if (browser.HasExited) {
            timer.Stop();
            Application.ExitThread();
            return;
        }
        IntPtr front = GetForegroundWindow();
        bool kioskInFront = ProcessOf(front) == browserId;

        // In the kiosk, the dashboard and the extension handle Home themselves
        if (kioskInFront && hasHotKey) {
            UnregisterHotKey(Handle, HotKeyId);
            hasHotKey = false;
        } else if (!kioskInFront && !hasHotKey) {
            hasHotKey = RegisterHotKey(Handle, HotKeyId, 0x4000, HomeKey);
        }

        if (holding.Count > 0 || IsXboxHolding()) {
            if (heldSince == null) heldSince = DateTime.Now;
            // A hold that started in the kiosk is for the page
            if (kioskInFront) holdUsed = true;
            if (!holdUsed && (DateTime.Now - heldSince.Value).TotalMilliseconds >= HoldMs) {
                holdUsed = true;
                BringToFront(browserId);
            }
        } else {
            heldSince = null;
            holdUsed = false;
        }

        ReturnWhenProgramCloses(front, kioskInFront);
    }

    // Windows usually goes back to the kiosk by itself, but not always
    void ReturnWhenProgramCloses(IntPtr front, bool kioskInFront) {
        if (kioskInFront) {
            lastProgram = IntPtr.Zero;
            desktopSince = null;
        } else if (!IsDesktop(front)) {
            lastProgram = front;
            desktopSince = null;
        } else if (lastProgram != IntPtr.Zero && !IsWindow(lastProgram)) {
            // Games often close one window just before opening the next
            if (desktopSince == null) desktopSince = DateTime.Now;
            if ((DateTime.Now - desktopSince.Value).TotalSeconds < 3) return;
            lastProgram = IntPtr.Zero;
            desktopSince = null;
            IntPtr kiosk = FindWindow(browserId);
            if (kiosk != IntPtr.Zero && !IsIconic(kiosk)) BringToFront(browserId);
        }
    }

    protected override void WndProc(ref Message message) {
        if (message.Msg == WM_HOTKEY) {
            BringToFront(browserId);
        } else if (message.Msg == WM_INPUT) {
            ReadController(message.LParam);
        } else if (message.Msg == WM_INPUT_DEVICE_CHANGE && message.WParam.ToInt32() == 2) {
            devices.Remove(message.LParam);
            holding.Remove(message.LParam);
        }
        base.WndProc(ref message);
    }

    // ── Controllers ─────────────────────────────────────────────────────────

    bool IsXboxHolding() {
        for (int i = 0; i < 4; i++) {
            if (DateTime.Now < nextXInputCheck[i]) continue;
            XInputState state;
            // Looking for controllers that aren't there is slow, so do it less often
            if (XInputGetState(i, out state) != 0) nextXInputCheck[i] = DateTime.Now.AddSeconds(2);
            else if ((state.Buttons & 0x30) == 0x30) return true;
        }
        return false;
    }

    void ReadController(IntPtr input) {
        uint header = (uint)(8 + 2 * IntPtr.Size), size = 0;
        GetRawInputData(input, 0x10000003, null, ref size, header);
        byte[] data = new byte[size];
        if (size < header + 8 || GetRawInputData(input, 0x10000003, data, ref size, header) != size) return;
        IntPtr device = IntPtr.Size == 8 ? new IntPtr(BitConverter.ToInt64(data, 8)) : new IntPtr(BitConverter.ToInt32(data, 8));

        int[] id;
        if (!devices.TryGetValue(device, out id)) {
            byte[] info = new byte[32];
            BitConverter.GetBytes(32).CopyTo(info, 0);
            uint infoSize = 32;
            GetRawInputDeviceInfo(device, 0x2000000b, info, ref infoSize);
            devices[device] = id = new[] { BitConverter.ToInt32(info, 8), BitConverter.ToInt32(info, 12) };
        }

        int length = BitConverter.ToInt32(data, (int)header);
        byte[] report = new byte[length];
        Array.Copy(data, (int)header + 8, report, 0, Math.Min(length, data.Length - (int)header - 8));
        bool? held = IsPlayStationHolding(id[0], id[1], report);
        if (held == true) holding.Add(device);
        else if (held == false) holding.Remove(device);
    }

    // Whether Share and Options are both down, or null if this isn't a report with buttons in
    // it. Where they are depends on the controller, and on how it is connected.
    public static bool? IsPlayStationHolding(int maker, int product, byte[] report) {
        if (maker != 0x054C || report.Length < 7) return null;
        bool dualShock4 = product == 0x05C4 || product == 0x09CC || product == 0x0BA0;
        bool dualSense = product == 0x0CE6 || product == 0x0DF2;
        int at;
        if (dualShock4 && report[0] == 0x01) at = 6;
        else if (dualShock4 && report[0] == 0x11) at = 8;
        else if (dualSense && report[0] == 0x01) at = report.Length == 64 ? 9 : 6; // USB, or simple Bluetooth
        else if (dualSense && report[0] == 0x31) at = 10;
        else return null;
        return at < report.Length ? (bool?)((report[at] & 0x30) == 0x30) : null;
    }

    // ── Windows ─────────────────────────────────────────────────────────────

    static int ProcessOf(IntPtr window) {
        uint id;
        GetWindowThreadProcessId(window, out id);
        return (int)id;
    }

    static string ClassOf(IntPtr window) {
        StringBuilder name = new StringBuilder(64);
        GetClassName(window, name, name.Capacity);
        return name.ToString();
    }

    static bool IsDesktop(IntPtr window) {
        if (window == IntPtr.Zero) return true;
        string name = ClassOf(window);
        return name == "Progman" || name == "WorkerW" || name == "Shell_TrayWnd";
    }

    static IntPtr FindWindow(int processId) {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate(IntPtr window, IntPtr data) {
            if (ProcessOf(window) != processId || !IsWindowVisible(window) || ClassOf(window) != "Chrome_WidgetWin_1") return true;
            found = window;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    public static bool BringToFront(int processId) {
        IntPtr kiosk = FindWindow(processId);
        if (kiosk == IntPtr.Zero) return false;
        for (int attempt = 0; attempt < 5; attempt++) {
            IntPtr front = GetForegroundWindow();
            if (front == kiosk) return true;
            // Some full-screen programs stay on top of everything, or won't give way
            bool alwaysOnTop = (GetWindowLong(front, -20) & 8) != 0;
            if (!IsDesktop(front) && (alwaysOnTop || attempt > 0)) ShowWindowAsync(front, 6);
            if (IsIconic(kiosk)) ShowWindowAsync(kiosk, 9);
            // Windows only lets the program with the latest input change windows, so
            // "move" the mouse by nothing first
            mouse_event(1, 0, 0, 0, UIntPtr.Zero);
            SetForegroundWindow(kiosk);
            System.Threading.Thread.Sleep(100);
        }
        return GetForegroundWindow() == kiosk;
    }
}
