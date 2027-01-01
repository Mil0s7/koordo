using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

class Setup
{
    static readonly Assembly Assembly = Assembly.GetExecutingAssembly();
    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    readonly Window window = (Window)XamlReader.Load(Assembly.GetManifestResourceStream("view"));
    // Like the app, follow the system language and fall back to English.
    static string T(string en, string pl, string es)
    {
        string lang = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName;
        return lang == "pl" ? pl : lang == "es" ? es : en;
    }
    E Get<E>(string name) where E : FrameworkElement { return (E)window.FindName(name); }
    Button Primary { get { return Get<Button>("Primary"); } }
    TextBox Folder { get { return Get<TextBox>("Folder"); } }
    bool busy, installed;
    int result = 1;

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length != 2) return 1;
        try {
            return new Setup().Run(Process.GetProcessById(int.Parse(args[0])), args[1]);
        } catch (Exception e) {
            MessageBox.Show(e.Message, "Koordo");
            return 1;
        }
    }

    int Run(Process parent, string folder)
    {
        var logo = BitmapFrame.Create(Assembly.GetManifestResourceStream("logo"));
        window.Icon = logo;
        Get<Image>("Logo").Source = logo;
        Folder.Text = folder;
        Describe("CloseButton", T("Close", "Zamknij", "Cerrar"));
        Describe("Minimize", T("Minimize", "Minimalizuj", "Minimizar"));
        string location = T("Installation folder", "Folder instalacji", "Carpeta de instalación");
        Get<Label>("FolderLabel").Content = location;
        AutomationProperties.SetName(Folder, location);
        Get<Button>("Browse").Content = T("Change…", "Zmień…", "Cambiar…");
        Get<CheckBox>("Shortcut").Content = T("Create a desktop shortcut", "Utwórz skrót na pulpicie", "Crear un acceso directo en el escritorio");
        Get<DockPanel>("TitleBar").MouseLeftButtonDown += delegate { window.DragMove(); };
        Get<Button>("Minimize").Click += delegate { window.WindowState = WindowState.Minimized; };
        Get<Button>("CloseButton").Click += delegate { window.Close(); };
        window.KeyDown += (s,e) => { if (e.Key == Key.Escape) window.Close(); };
        window.Closing += (s,e) => {
            e.Cancel = busy;
            if (installed && Get<CheckBox>("Shortcut").IsChecked == true) result |= 4;
        };
        var options = Get<StackPanel>("Options");
        var advanced = Get<Button>("Advanced");
        string more = "   " + T("Advanced options", "Opcje zaawansowane", "Opciones avanzadas");
        advanced.Content = "⌄" + more;
        advanced.Click += delegate {
            bool open = options.Visibility != Visibility.Visible;
            options.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
            advanced.Content = (open ? "⌃" : "⌄") + more;
            if (open) Get<Button>("Browse").Focus();
        };
        Get<Button>("Browse").Click += delegate {
            using (var dialog = new System.Windows.Forms.FolderBrowserDialog()) {
                dialog.Description = T("Choose the parent folder for Koordo", "Wybierz folder nadrzędny dla Koordo", "Elige la carpeta principal para Koordo");
                if (dialog.ShowDialog() != System.Windows.Forms.DialogResult.OK) return;
                var dir = new DirectoryInfo(dialog.SelectedPath);
                string target = dir.Name.Equals("koordo", StringComparison.OrdinalIgnoreCase)
                    ? dir.FullName : Path.Combine(dir.FullName, "koordo");
                if (target.Length > 220 || target.StartsWith(@"\\"))
                    MessageBox.Show(window, T("Choose a shorter path on a local drive.", "Wybierz krótszą ścieżkę na dysku lokalnym.", "Elige una ruta más corta en un disco local."), "Koordo");
                else Folder.Text = target;
            }
        };
        Heading(T("Install Koordo", "Zainstaluj Koordo", "Instalar Koordo"), T("Your workspace for AI agents.", "Twoje centrum pracy z agentami AI.", "Tu espacio de trabajo con agentes de IA."));
        Primary.Content = T("Install", "Zainstaluj", "Instalar");
        Primary.Click += delegate {
            if (installed) { result |= 2; window.Close(); return; }
            if (busy) return;
            try {
                Directory.CreateDirectory(Folder.Text);
                File.WriteAllText(Path.Combine(Root, "selection.ini"), "[setup]\r\nfolder=" + Folder.Text + "\r\n", System.Text.Encoding.Unicode);
                File.Move(Path.Combine(Root, "selection.ini"), Path.Combine(Root, "ready.ini"));
            } catch (Exception e) {
                MessageBox.Show(window, e.Message, "Koordo");
                return;
            }
            busy = true;
            Get<Button>("CloseButton").IsEnabled = false;
            options.Visibility = advanced.Visibility = Primary.Visibility = Visibility.Collapsed;
            Get<StackPanel>("Progress").Visibility = Visibility.Visible;
            Heading(T("Installing Koordo", "Instalowanie Koordo", "Instalando Koordo"), "");
            Progress(10, T("Checking system components…", "Sprawdzanie składników systemu…", "Comprobando los componentes del sistema…"));
        };
        var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(100) };
        timer.Tick += delegate {
            if (parent.HasExited) {
                timer.Stop();
                bool failed = busy;
                busy = false;
                if (failed) MessageBox.Show(window, T("The installation was not completed.", "Instalacja nie została ukończona.", "La instalación no se ha completado."), "Koordo");
                window.Close();
            } else if (busy) {
                if (Directory.Exists(Path.Combine(Root, "done"))) {
                    installed = true;
                    busy = false;
                    result = 0;
                    Get<Button>("CloseButton").IsEnabled = true;
                    Get<StackPanel>("Progress").Visibility = Visibility.Collapsed;
                    Get<CheckBox>("Shortcut").Visibility = Primary.Visibility = Visibility.Visible;
                    Heading(T("Koordo is ready", "Koordo jest gotowe", "Koordo está listo"), T("Installation completed successfully.", "Instalacja zakończona pomyślnie.", "La instalación se ha completado correctamente."));
                    Primary.Content = T("Open Koordo", "Uruchom Koordo", "Abrir Koordo") + "  →";
                    Primary.Focus();
                } else if (Directory.Exists(Path.Combine(Root, "register"))) Progress(85, T("Registering the app…", "Rejestrowanie aplikacji…", "Registrando la aplicación…"));
                else if (Directory.Exists(Path.Combine(Root, "copy"))) Progress(40, T("Copying files…", "Kopiowanie plików…", "Copiando archivos…"));
            }
        };
        timer.Start();
        Primary.Focus();
        window.ShowDialog();
        return result;
    }

    void Describe(string name, string text)
    {
        var button = Get<Button>(name);
        button.ToolTip = text;
        AutomationProperties.SetName(button, text);
    }

    void Heading(string title, string status)
    {
        window.Title = Get<TextBlock>("Heading").Text = title;
        Get<TextBlock>("Status").Text = status;
        if (SystemParameters.ClientAreaAnimation)
            Get<Image>("Logo").BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(0.55, 1, TimeSpan.FromMilliseconds(240)));
    }

    void Progress(int value, string status)
    {
        Get<TextBlock>("Status").Text = status;
        Get<TextBlock>("Percent").Text = value + "%";
        Get<Border>("Fill").Width = 358 * value / 100.0;
    }
}
