using System.Windows;

namespace JmTranslate.App;

/// <summary>
/// Copiloto IA para preguntas que no están en el banco:
///  · Junta lo que dice el entrevistador y, cuando deja de hablar (~1 s), pide a la IA una respuesta.
///  · Muestra la respuesta en inglés sencillo (grande) y su traducción (debajo), para que la leas tú.
///  · Si el banco ya tiene una respuesta muy parecida, no se consulta a la IA.
/// La IA corre en el servicio local (tools/copilot.py), que llama a la API de Claude.
/// </summary>
public partial class MainWindow
{
    private const double CopilotPauseSeconds = 1.0;
    private const int CopilotMinWords = 4;

    private volatile bool _copilotOn = true;
    private readonly List<string> _copilotContext = new();   // últimas frases del entrevistador
    private string _copilotPending = "";                     // lo que dijeron desde la última respuesta
    private DateTime _copilotDue = DateTime.MaxValue;
    private int _copilotRequest;                             // descarta respuestas viejas
    private DateTime _copilotShownAt;

    private void InitCopilot()
    {
        CopilotCheck.IsChecked = _copilotOn = _settings.Copilot;
        CopilotCheck.Click += (_, _) =>
        {
            _copilotOn = CopilotCheck.IsChecked == true;
            if (!_copilotOn) { CancelCopilot(); CopilotBorder.Visibility = Visibility.Collapsed; }
        };
    }

    /// <summary>Cada frase reconocida del entrevistador.</summary>
    private void CopilotOnUtterance(string text)
    {
        if (!_copilotOn || _muted || string.IsNullOrWhiteSpace(text)) return;
        _copilotPending = (_copilotPending + " " + text).Trim();
        _copilotDue = DateTime.Now.AddSeconds(CopilotPauseSeconds);
    }

    /// <summary>El banco encontró una respuesta clara: no hace falta la IA para esta pregunta.</summary>
    private void CancelCopilot()
    {
        _copilotPending = "";
        _copilotDue = DateTime.MaxValue;
    }

    /// <summary>Lo llama el temporizador de sugerencias (cada 120 ms).</summary>
    private void CopilotTick()
    {
        if (CopilotBorder.Visibility == Visibility.Visible && DateTime.Now - _copilotShownAt > TimeSpan.FromSeconds(90))
            CopilotBorder.Visibility = Visibility.Collapsed;

        if (_copilotPending.Length == 0 || DateTime.Now < _copilotDue) return;
        if (_listen?.Snapshot().State == Activity.Hearing) { _copilotDue = DateTime.Now.AddSeconds(0.3); return; }

        var question = _copilotPending;
        CancelCopilot();
        if (question.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length < CopilotMinWords) { Remember(question); return; }
        _ = AskCopilotAsync(question);
    }

    private void Remember(string text)
    {
        _copilotContext.Add(text);
        if (_copilotContext.Count > 8) _copilotContext.RemoveAt(0);
    }

    private async Task AskCopilotAsync(string question)
    {
        var id = ++_copilotRequest;
        var context = _copilotContext.ToList();
        Remember(question);

        CopilotHint.Text = "Copiloto pensando…";
        CopilotEn.Text = "";
        CopilotEs.Text = "";
        CopilotBorder.Visibility = Visibility.Visible;
        _copilotShownAt = DateTime.Now;
        try
        {
            var (en, es, hint, ms) = await _mt.CopilotAsync(question, context);
            if (id != _copilotRequest) return; // ya llegó otra pregunta
            CopilotHint.Text = (hint.Length > 0 ? $"Preguntaron: {hint}" : "Respuesta sugerida") + $"   ·   {ms / 1000.0:F1} s";
            CopilotEn.Text = en;
            CopilotEs.Text = es;
            _copilotShownAt = DateTime.Now;
        }
        catch (Exception ex)
        {
            if (id != _copilotRequest) return;
            CopilotHint.Text = "Copiloto no disponible";
            CopilotEn.Text = "";
            CopilotEs.Text = ex.Message;
        }
    }
}
