using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;

namespace JmTranslate.App;

/// <summary>
/// Oculta las ventanas de la app al compartir pantalla o grabar (Zoom, Teams, Meet, OBS…).
/// Usa SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE): tú sigues viendo la ventana,
/// pero no aparece en la captura. Requiere Windows 10 2004 o posterior.
/// Se aplica a todas las ventanas de la app, incluidas las que se abren después (Frases).
/// </summary>
internal static class CaptureGuard
{
    private const uint WdaNone = 0x00, WdaExcludeFromCapture = 0x11;

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetWindowDisplayAffinity(IntPtr hWnd, uint affinity);

    public static bool Enabled { get; private set; }

    /// <summary>Se llama una vez al arrancar: toda ventana que se cargue hereda el estado actual.</summary>
    public static void Install(bool enabled)
    {
        Enabled = enabled;
        EventManager.RegisterClassHandler(typeof(Window), FrameworkElement.LoadedEvent,
            new RoutedEventHandler((s, _) => { if (s is Window w) Apply(w); }));
    }

    /// <summary>Cambia el modo y lo aplica a las ventanas ya abiertas. Devuelve false si Windows no lo admite.</summary>
    public static bool Set(bool enabled)
    {
        Enabled = enabled;
        var ok = true;
        foreach (Window w in Application.Current.Windows) ok &= Apply(w);
        return ok;
    }

    private static bool Apply(Window w)
    {
        var hwnd = new WindowInteropHelper(w).Handle;
        return hwnd != IntPtr.Zero && SetWindowDisplayAffinity(hwnd, Enabled ? WdaExcludeFromCapture : WdaNone);
    }
}
