using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows;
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
    T Get<T>(string name) where T : FrameworkElement { return (T)window.FindName(name); }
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
        advanced.Click += delegate {
            bool open = options.Visibility != Visibility.Visible;
            options.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
            advanced.Content = (open ? "⌃" : "⌄") + "   Opcje zaawansowane";
            if (open) Get<Button>("Browse").Focus();
        };
        Get<Button>("Browse").Click += delegate {
            using (var dialog = new System.Windows.Forms.FolderBrowserDialog()) {
                dialog.Description = "Wybierz folder nadrzędny dla Koordo";
                if (dialog.ShowDialog() != System.Windows.Forms.DialogResult.OK) return;
                var dir = new DirectoryInfo(dialog.SelectedPath);
                string target = dir.Name.Equals("koordo", StringComparison.OrdinalIgnoreCase)
                    ? dir.FullName : Path.Combine(dir.FullName, "koordo");
                if (target.Length > 220 || target.StartsWith(@"\\"))
                    MessageBox.Show(window, "Wybierz krótszą ścieżkę na dysku lokalnym.", "Koordo");
                else Folder.Text = target;
            }
        };
        Heading("Zainstaluj Koordo", "Twoje centrum pracy z agentami AI.");
        Primary.Content = "Zainstaluj";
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
            Heading("Instalowanie Koordo", "Przygotowywanie instalacji…");
            Progress(10, "Sprawdzanie składników systemu…");
        };
        var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(100) };
        timer.Tick += delegate {
            if (parent.HasExited) {
                timer.Stop();
                bool failed = busy;
                busy = false;
                if (failed) MessageBox.Show(window, "Instalacja nie została ukończona.", "Koordo");
                window.Close();
            } else if (busy) {
                if (Directory.Exists(Path.Combine(Root, "done"))) {
                    installed = true;
                    busy = false;
                    result = 0;
                    Get<Button>("CloseButton").IsEnabled = true;
                    Get<StackPanel>("Progress").Visibility = Visibility.Collapsed;
                    Get<CheckBox>("Shortcut").Visibility = Primary.Visibility = Visibility.Visible;
                    Heading("Koordo jest gotowe", "Instalacja zakończona pomyślnie.");
                    Primary.Content = "Uruchom Koordo  →";
                    Primary.Focus();
                } else if (Directory.Exists(Path.Combine(Root, "register"))) Progress(85, "Rejestrowanie aplikacji…");
                else if (Directory.Exists(Path.Combine(Root, "copy"))) Progress(40, "Kopiowanie plików…");
            }
        };
        timer.Start();
        Primary.Focus();
        window.ShowDialog();
        return result;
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
