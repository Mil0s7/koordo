import type { Memory } from '../memory.ts';
import type { Look } from '../mentions.ts';
import type { Findings, ReviewReport } from '../reviewReport.ts';

export type Tool = 'claude' | 'codex' | 'opencode' | 'agy' | 'qwen' | 'cursor' | 'ollama' | 'llamacpp';

/** Zainstalowany program agenta; `newer` to wersja do pobrania. */
export type Cli = { tool: Tool; current: string; newer: string | null; npm: boolean };
export type CliUpdate = { tool: Tool; finished: Promise<void> };
export const TOOLS: Tool[] = ['claude', 'codex', 'opencode', 'agy', 'qwen', 'cursor', 'ollama', 'llamacpp'];
export const TITLES: Record<Tool, string> = { claude: 'Claude', codex: 'ChatGPT', opencode: 'OpenCode', agy: 'Antigravity', qwen: 'Qwen Code', cursor: 'Cursor', ollama: 'Ollama', llamacpp: 'llama.cpp' };
/** Znak przy agencie: jego program, a w OpenCode twórca wybranego modelu. */
export type Logo = Tool | 'zai' | 'deepseek' | 'kimi' | 'minimax' | 'grok' | 'gemini' | 'mistral' | 'mimo' | 'meta' | 'nvidia' | 'hunyuan' | 'longcat' | 'stepfun';
const MAKERS: [RegExp, Logo][] = [
  [/^(chat)?glm/, 'zai'], [/^deepseek/, 'deepseek'], [/^(qwen|qwq)/, 'qwen'], [/^kimi/, 'kimi'], [/^minimax/, 'minimax'], [/^claude/, 'claude'],
  [/^(gpt|codex|o\d)/, 'codex'], [/^grok/, 'grok'], [/^gemini/, 'gemini'], [/^(mistral|devstral|codestral|magistral|ministral)/, 'mistral'], [/^mimo/, 'mimo'],
  [/^(llama|muse)/, 'meta'], [/^nemotron/, 'nvidia'], [/^(hunyuan|hy\d)/, 'hunyuan'], [/^longcat/, 'longcat'], [/^step-?\d/, 'stepfun'],
];
/** Nieznany albo niewybrany model zostawia znak OpenCode. */
export const logoOf = ({ tool, model = '' }: { tool: Tool; model?: string }): Logo => {
  if (tool !== 'opencode') return tool;
  // „dostawca/twórca/model”, a w Bedrock „us.anthropic.claude-…”
  const name = model.toLowerCase().split('/').pop()!.replace(/^([a-z]+\.)+/, '');
  return MAKERS.find(([pattern]) => pattern.test(name))?.[1] ?? tool;
};
export type Role = { name: string; instructions: string };

/** `was`: usunięta rola agenta, do której wróci po jej przywróceniu; tylko do zamknięcia programu. */
export type Agent = { name: string; tool: Tool; model: string; effort: string; role: string; was?: string;
  /** może uruchamiać własnych podagentów */
  subagents?: boolean;
  /** tylko na czas jednego uruchomienia: program działa jak zwykłe CLI, bez zasad zespołu */
  solo?: boolean;
  /** czym uruchamiać lokalny model albo model planu OpenCode Go; bez wyboru OpenCode */
  runner?: 'qwen' | null };

/** Lokalny model i model planu OpenCode Go działają przez OpenCode albo Qwen Code. */
export const picksRunner = ({ tool, model }: Pick<Agent, 'tool' | 'model'>) =>
  tool === 'ollama' || tool === 'llamacpp' || (tool === 'opencode' && model.startsWith('opencode-go/'));

/** Program, który naprawdę rusza (`Agent::engine` w engine.rs). */
export const engineOf = (agent: Pick<Agent, 'tool' | 'runner' | 'model'>): Tool =>
  picksRunner(agent) ? (agent.runner === 'qwen' ? 'qwen' : 'opencode') : agent.tool;

/** Antigravity i Cursor nie mają wyłącznika podagentów, więc nie ma czego przełączać. */
export const canSwitchSubagents = (tool: Tool) => tool !== 'agy' && tool !== 'cursor';

export type Config = { folder: string; roles: Role[]; agents: Agent[]; mcp: string[];
  /** foldery spoza projektu, które wyłączyłeś w panelu (klucze z `folderKey`) */
  closed?: string[] };

/** `builtin`: włączony, dopóki w `config.mcp` nie ma „!nazwa”. */
export type McpServer = { name: string; target: string; builtin?: boolean; auto?: boolean; editor?: boolean; cloud_project?: string; site?: string;
  /** z ustawień innego programu na tym komputerze (jego nazwa); wyłączony, dopóki go nie włączysz */
  found?: string };
export type Skill = { name: string; description: string; project: boolean };
export type Model = { id: string; label: string; efforts: string[] };

/** `missing`: programu nie ma na tym komputerze, więc nie ma też do czego się logować. */
export type Account = { loggedIn: boolean; missing?: boolean; models: Model[]; /** plan ChatGPT, np. „free” */ plan?: string };

/** brak wpisu = jeszcze sprawdzam */
export type Accounts = Partial<Record<Tool, Account>>;

/** Programy, których szuka Koordo. Ollama i llama.cpp działają przez OpenCode. */
export type Program = 'git' | 'gh' | 'glab' | 'node' | 'python' | 'rust' | 'roblox' | 'blender' | 'comfyui' | Exclude<Tool, 'ollama' | 'llamacpp'>;

/** Pomocnik, którego agent uruchomił sam w swojej turze. */
export type Subagent = { id: string; title: string; type?: string; state: 'working' | 'done' | 'failed'; step?: string; started: number; ended?: number };
export type Worktree = { name: string; branch: string | null };

/** Tokeny jednej pracy; `input` to wejście spoza pamięci podręcznej. */
export type Tokens = { input: number; read: number; write: number; output: number };
// Kopie wpisu zachowują znacznik, a historia w JSON go pomija.
export const livePost = Symbol('livePost');
export type Post = { tokens?: Tokens; solo?: Solo; asked?: string[]; author: string; color: string; text: string; tool?: Tool; model?: string; time: string; took?: number; filed?: string; steps?: string[]; subagents?: Subagent[]; images?: string[];
  [livePost]?: object;
  created?: number;
  worktree?: Worktree;
  /** wygląd wspomnianych agentów sprzed zmiany zespołu; bez niego obowiązuje obecny zespół */
  cast?: Look[];
  review?: ReviewReport;
  /** błąd agenta: to samo zlecenie do ponowienia jednym kliknięciem */
  retry?: Order;
  /** `retry` to zlecenie naprawy, więc przycisk nazywa się „Napraw”, nie „Ponów” */
  fix?: boolean;
  /** przycisk „Wznów” dla wszystkiego, co przerwało zamknięcie programu */
  resume?: boolean;
  /** wiadomość, na którą odpowiadasz; osobno od treści, więc nie otwiera kart ani folderów */
  reply?: Reply };
export type Reply = { author: string; text: string };

/** Rzecz odłożona na kanał: pomysł, zadanie albo pytanie do Ciebie. */
export type Kind = 'idea' | 'task' | 'decision';
export type Note = { id: string; kind: Kind; text: string; by: string; options?: string[]; answer?: string; done?: boolean; verified?: boolean; fileAnswer?: boolean;
  /** jedno zdanie programisty o tym, co powstało; trafia do PROGRESS.md */
  result?: string;
  /** zadanie programisty, które stoi na tym pytaniu; odpowiedź je wznawia */
  job?: Job };

export type Chat = { live?: string;
  tokens?: Tokens;
  lastProgressAt?: number;
  lastCommentAt?: number;
  worktree?: Worktree;
  orderPost?: number;
  session?: string;
  run?: number;
  steps: string[];
  /** obrazy wygenerowane w tej pracy; po niej zostają przy odpowiedzi */
  images?: string[];
  subagents?: Subagent[];
  started: number;
  /** kto zlecił bieżącą pracę i do kogo wróci raport */
  boss?: string;
  /** to, co agent dostał na starcie, żeby po błędzie dało się to ponowić */
  last?: Order;
  /** wpis z #pomysły lub #budowa, nad którym ta praca się toczy (przechodzi na zlecenia i zadanie) */
  note?: string;
  /** ile zleceń może jeszcze paść */
  left?: number;
  /** ostatnia odpowiedź, czyli treść raportu */
  said?: string;
  failed?: boolean;
  ordered?: boolean;
  /** praca programisty, którą po zakończeniu sprawdza koordo i recenzent */
  job?: Job;
};

export type Job = { task: string; author: string; boss?: string; left: number; round: number; review?: boolean;
  findings?: Findings; checks?: ReviewReport['checks'];
  /** wybrana głębokość recenzji */
  light?: boolean;
  /** lekką recenzję wybrał program, więc po poprawkach ocenia rozmiar od nowa */
  autoLight?: boolean; said?: string; marks?: string; note?: string;
  /** od kiedy liczyć zmiany, gdy to wznowiona praca: także te sprzed przerwania */
  since?: number;
  /** zlecenia z jednej odpowiedzi koordynatora: programiści pracują naraz, a sprawdzenia idą raz */
  batch?: number; notes?: string[];
  /** krótka nazwa od koordynatora, na kanał i do pamięci */
  title?: string;
  /** fakty o projekcie z tej pracy; do pamięci trafią dopiero po scaleniu */
  learned?: string[];
  /** sprawdzenia nie ruszyły: od kiedy liczyć zmiany, gdy klikniesz „Sprawdź teraz” */
  unchecked?: number;
  /** recenzja już przeszła i praca czeka tylko na sprawdzenia; uwagi z niej */
  approved?: string };

export type Verified = { files: string[]; checks: { name: string; ok: boolean; output: string }[]; note?: string | null;
  /** ile wierszy zmieniono; brak, gdy nie da się policzyć */
  lines?: number | null;
  /** dodane i usunięte wiersze każdego z `files`; brak przy pliku binarnym albo usuniętym */
  counts?: ([number, number] | null)[];
  /** treść zmienionych wierszy; brak, gdy zmiana jest duża albo nie da się jej przeczytać */
  changed?: string | null };

/** Obecność tego ustawienia oznacza tryb Solo. */
export type Solo = { choice?: Pick<Agent, 'name' | 'tool' | 'model' | 'effort'> };
/** Zlecenie czekające, aż adresat będzie wolny. */
export type Order = { solo?: Solo; from: string; to: string; text: string; left: number; report?: boolean; job?: Job; note?: string; title?: string;
  awaitingMerge?: boolean;
  withoutBrowser?: boolean;
  /** pomoc, o którą poprosił agent solo: bez sprawdzeń i recenzji, a wynik wraca do niego w tym trybie */
  helps?: Solo;
  /** Twoja wiadomość czekająca, aż adresat skończy */
  mine?: boolean; images?: string[]; reply?: Reply;
  /** usługi, które najpierw trzeba połączyć na karcie; `linked`: już połączone w trakcie czekania */
  login?: Login[]; linked?: Login[];
  /** rola adresata w chwili zlecenia: po zmianie zespołu wiadomo, komu przekazać to samo zadanie */
  role?: string; batch?: number;
  /** wznowiona po przerwaniu: ma już dopisek „kontynuuj” i jest na czacie */
  resumed?: boolean };

export type Project = { solo?: Solo; memory?: Memory;
  /** nazwa rozmowy wpisana ręcznie */
  title?: string;
  /** nazwa rozmowy z jej pierwszej wiadomości */
  topic?: string;
  config: Config; channel: string; posts: Post[]; notes: Note[]; selected: string; chats: Record<string, Chat>; queue: Order[];
  /** po ponownym uruchomieniu nic nie rusza samo, dopóki nie klikniesz „Wznów” */
  paused?: boolean;
  /** zadanie się skończyło i jego branch czeka na scalenie; wartość to opis commita */
  merge?: string;
  manualBranch?: string;
  mergePreview?: import('../projectMerge.ts').MergePreview;
  mergeChecks?: 'merging' | 'checking';
  /** koordo właśnie sprawdza pracę programisty */
  checking?: { run: number; since: number; job: Job;
    /** sprawdzenie włączyłeś Ty, więc skrypty projektu wolno uruchomić */
    trusted?: boolean };
  /** praca, której kodu nikt nie uruchomił: nie scala się sama, czeka na „Sprawdź teraz” albo „Scal” */
  unproven?: Job;
  /** praca równoległa w toku: od kiedy liczyć zmiany i co już skończone */
  batch?: { id: number; since: number; run: number; failed?: boolean; jobs: Job[] };
  /** recenzja czekająca, aż wybierzesz jej głębokość (tryb „pytaj”) */
  asking?: Order;
  /** przed recenzją koordo pyta, zamiast puszczać ją samo */
  ask?: boolean;
  /** nowe zlecenie od zespołu zaczyna u programisty nową rozmowę, bez historii poprzednich zadań */
  fresh?: boolean;
  /** wysłany commit, którego testy na GitHubie jeszcze trwają */
  ci?: { sha: string; since: number; restored?: boolean };
  /** ile razy z rzędu testy na GitHubie nie przeszły */
  ciFails?: number;
  /** hosting, który sam wdraża po pushu (widać to po jego wyniku na GitHubie) */
  auto?: Host;
  /** co po udanej pracy można jeszcze wysłać; z tego powstaje karta z przyciskami */
  ready?: ('github' | 'cloud')[];
  /** opisy niewysłanych zmian, po jednym na zadanie */
  commits?: Commit[] };

/** `script`: całe polecenie; `ready`: strona ma adres albo okno aplikacji już wstało. */
export type Server = { folder: string; kind: 'site' | 'app' | 'console' | 'game'; script: string; running: boolean; installing: boolean; ready: boolean; url: string | null; error: string | null; log: string };
export type State = { projects: Project[]; current: number };

/** To, co przeżywa zamknięcie programu, osobno dla każdego folderu. */
export type Commit = { task: string; text: string };

export type Saved = { solo?: Solo; posts: Post[]; notes?: Note[]; sessions: Record<string, string>; selected: string; commits?: Commit[]; auto?: Host | boolean; ask?: boolean; fresh?: boolean;
  /** agenci, którzy pracowali w chwili zapisu: po przeładowaniu lub zamknięciu okna ich praca jest przerwana */
  running?: Record<string, Order>;
  /** karta recenzji czekająca na Twój wybór */
  asking?: Order } & Partial<Pick<Project, 'title' | 'topic' | 'memory' | 'merge' | 'queue' | 'checking' | 'unproven' | 'batch' | 'ci' | 'ciFails' | 'ready'>>;
export type History = Record<string, Saved>;

export type AgentEvent =
  | { run: number; kind: 'worktree'; data: Worktree }
  | { run: number; kind: 'session' | 'text' | 'activity' | 'live' | 'error' | 'note' | 'image'; data: string }
  | { run: number; kind: 'sub'; data: Partial<Omit<Subagent, 'started' | 'ended'>> & { id: string } }
  | { run: number; kind: 'usage'; data: Tokens }
  | { run: number; kind: 'done' };
export const ROLE_COLORS = ['#c27c0e', '#9b59b6', '#3498db', '#e91e63', '#1abc9c'];
export const MUTED = '#94959c';
export const RED = '#da3e44';
export const YELLOW = '#ca9654';

/** Tak w historii podpisane są Twoje wiadomości, w każdym języku. */
export const ME = 'Ty';

/** Usługi, które dają agentom narzędzia dopiero po połączeniu, więc praca na nie czeka. Hosting tu nie należy: wdraża się go po pracy. */
export type Login = 'gcloud' | 'amplify' | 'supabase' | 'resend' | 'stripe' | 'magic' | 'neon' | 'firebase' | 'forgegui' | 'higgsfield';
export type SentryIssue = { id?: string; firstSeen?: string; title: string; culprit: string; count: string; userCount: number; lastSeen: string; permalink: string; level: string; project?: string };

/** Ile zleceń może paść po jednej Twojej wiadomości. */
export const HANDOFFS = 6;
export type ReviewChoice = 'light' | 'deep' | 'skip';
export type Host = 'Cloudflare' | 'Vercel' | 'Netlify';
export type Ci = { state: 'none' | 'waiting' | 'running' | 'passed' | 'failed'; name: string; url: string; log: string; host?: Host | '' };
