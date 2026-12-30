// Kroki na karcie Firebase, których inaczej trzeba szukać w konsoli: aplikacja, baza, logowanie Google i reguły.
import { invoke } from './invoke.ts';
import { useEffect, useRef, useState } from 'react';
import { Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Menu, type MenuState, under } from './Menu.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Setup = { app: string | null; database: string | null; rules: boolean };
type Step = 'app' | 'database' | 'google' | 'rules';

const REGIONS = () => [
  ['europe-central2', t('Warsaw', 'Warszawa', 'Varsovia')],
  ['europe-west3', t('Frankfurt', 'Frankfurt', 'Fráncfort')],
  ['eur3', t('Europe, several regions', 'Europa, kilka regionów', 'Europa, varias regiones')],
  ['nam5', t('USA, several regions', 'USA, kilka regionów', 'EE. UU., varias regiones')],
  ['southamerica-east1', 'São Paulo'],
  ['asia-northeast1', t('Tokyo', 'Tokio', 'Tokio')],
];

/** `project` jest kluczem w karcie, więc po zmianie projektu wszystko zaczyna się od nowa. */
export function FirebaseSetup({ folder, project }: { folder: string; project: string }) {
  const [setup, setSetup] = useState<Setup>();
  const [region, setRegion] = useState('');
  const [doing, setDoing] = useState<Step>();
  // tego CLI nie potrafi odczytać z projektu, więc pamiętamy tylko to, co zrobiono na tej karcie
  const [done, setDone] = useState<Step[]>([]);
  const [error, setError] = useState('');
  const [menu, setMenu] = useState<MenuState>();
  const alive = useRef(true);
  const load = async () => {
    setError('');
    try {
      const next = await invoke<Setup>('firebase_setup', { folder });
      if (alive.current) setSetup(next);
    } catch (e) {
      if (alive.current) setError(String(e));
    }
  };
  useEffect(() => {
    alive.current = true;
    void load();
    return () => void (alive.current = false);
  }, []);

  const run = async (step: Step) => {
    setDoing(step);
    setError('');
    try {
      await invoke('firebase_prepare', { folder, step, location: step === 'database' ? region : null });
      if (!alive.current) return;
      setDone((all) => [...all, step]);
      if (step === 'app' || step === 'database') await load();
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      if (alive.current) setDoing(undefined);
    }
  };
  const button = (step: Step, label: string, blocked = false) => (
    <button className={doing === step ? 'action spinning' : 'action'} aria-busy={doing === step} disabled={!!doing || blocked} onClick={() => void run(step)}>{label}</button>
  );
  const create = t('Create', 'Utwórz', 'Crear');
  const regions = REGIONS();
  const place = (id: string) => {
    const name = regions.find(([key]) => key === id)?.[1];
    return name ? `${name} (${id})` : id;
  };
  const chosen = region ? place(region) : t('Choose a region', 'Wybierz region', 'Elige una región');
  const google = t('Google sign-in', 'Logowanie przez Google', 'Acceso con Google');
  const url = `https://console.firebase.google.com/project/${project}`;

  if (!setup) return error ? (
    <SupabaseStep pending icon={icons.alert} title={t('App in Firebase', 'Aplikacja w Firebase', 'App en Firebase')} detail={<span role="alert">{error}</span>}>
      <button className="action" onClick={() => void load()}>{t('Try again', 'Ponów', 'Reintentar')}</button>
    </SupabaseStep>
  ) : <Row state="now" text={t('Checking the project…', 'Sprawdzam projekt…', 'Comprobando el proyecto…')} />;
  return (
    <>
      <div className="firebase-summary" role="status">
        {setup.app === null && !setup.database
          ? t('Project connected. No web app or Firestore database yet.', 'Projekt połączony. Brakuje aplikacji internetowej i bazy Firestore.', 'Proyecto conectado. Faltan la app web y la base de datos Firestore.')
          : setup.app === null
            ? t('Project connected. No web app yet.', 'Projekt połączony. Brakuje aplikacji internetowej.', 'Proyecto conectado. Falta la app web.')
            : !setup.database
              ? t('Web app registered. No Firestore database yet.', 'Aplikacja zarejestrowana. Brakuje bazy Firestore.', 'App registrada. Falta la base de datos Firestore.')
              : t('Web app registered. Firestore database found.', 'Aplikacja zarejestrowana. Baza Firestore istnieje.', 'App registrada. Se encontró la base de datos Firestore.')}
      </div>
      <SupabaseStep pending={setup.app === null} icon={icons.plus} title={t('Web app', 'Aplikacja internetowa', 'App web')}
        detail={setup.app ?? t('Gives your site its Firebase settings', 'Daje stronie ustawienia Firebase', 'Da a tu sitio los ajustes de Firebase')}>
        {setup.app === null && button('app', create)}
      </SupabaseStep>
      <SupabaseStep pending={!setup.database} icon={icons.plus} title={t('Firestore database', 'Baza Firestore', 'Base de datos Firestore')}
        detail={setup.database ? place(setup.database) : <>
          <span className="fields">
            <button className="pick" aria-label={`${t('Region', 'Region', 'Región')}: ${chosen}`} aria-haspopup="listbox" disabled={!!doing}
              onClick={(e) => setMenu({ ...under(e.currentTarget), list: true, items: () => regions.map(([id]) => ({ label: place(id), checked: id === region, onClick: () => setRegion(id) })) })}>
              <span>{chosen}</span>
              <span className="arrow">⌄</span>
            </button>
          </span>
          <span>{doing === 'database' ? t('Google is creating the database…', 'Google zakłada bazę…', 'Google está creando la base de datos…') : t('The region cannot be changed later', 'Regionu nie da się potem zmienić', 'La región no se puede cambiar después')}</span>
        </>}>
        {!setup.database && button('database', create, !region)}
      </SupabaseStep>
      <SupabaseStep pending={!done.includes('google')} icon={icons.person} title={google}
        detail={done.includes('google')
          ? t('On. To test on this computer, add localhost to the authorized domains', 'Włączone. Do testów na tym komputerze dodaj localhost do autoryzowanych domen', 'Activado. Para probar en este equipo, añade localhost a los dominios autorizados')
          : setup.app === null ? t('Create the web app first', 'Najpierw utwórz aplikację', 'Primero crea la app web')
          : t('Optional. Your account e-mail will be shown as the contact', 'Opcjonalne. E-mail konta będzie widoczny jako kontakt', 'Opcional. El correo de tu cuenta se mostrará como contacto')}>
        <Web url={`${url}/authentication/${done.includes('google') ? 'settings' : 'providers'}`} />
        {!done.includes('google') && button('google', t('Enable', 'Włącz', 'Activar'), setup.app === null)}
      </SupabaseStep>
      {setup.rules && (
        <SupabaseStep pending={!done.includes('rules')} icon={icons.shield} title={t('Database rules', 'Reguły bazy', 'Reglas de la base de datos')}
          detail={done.includes('rules') ? t('Published', 'Wgrane', 'Publicadas')
            : !setup.database ? t('Create the database first', 'Najpierw utwórz bazę', 'Primero crea la base de datos')
            : t('The file from this project will replace the current rules', 'Plik z projektu zastąpi obecne reguły', 'El archivo del proyecto reemplazará las reglas actuales')}>
          <Web url={`${url}/firestore/rules`} />
          {button('rules', done.includes('rules') ? t('Publish again', 'Wgraj ponownie', 'Publicar otra vez') : t('Publish', 'Wgraj', 'Publicar'), !setup.database)}
        </SupabaseStep>
      )}
      {error && <pre role="alert">{error}</pre>}
      {menu && <Menu menu={menu} close={() => setMenu(undefined)} />}
    </>
  );
}
