// Konta jednego agenta w ustawieniach: kto jest zalogowany i na którym koncie agent pracuje.
import { t } from './i18n.ts';
import { TITLES, type Tool } from './state.ts';

export type Login = { slot: number; email: string | null; active: boolean };
/** `max` 1: ten agent nie obsługuje kolejnych kont. */
export type LoginList = { max: number; logins: Login[] };

export function Logins({ tool, list, disabled, busy, choose, remove }: { tool: Tool; list: LoginList; disabled: boolean; busy: boolean; choose: (slot: number) => void; remove: (slot: number) => void }) {
  return (
    <fieldset className="logins">
      <legend>{t(`Accounts ${list.logins.length} of ${list.max}`, `Konta ${list.logins.length} z ${list.max}`, `Cuentas ${list.logins.length} de ${list.max}`)}</legend>
      {list.logins.map(({ slot, email, active }) => {
        const name = email ?? t(`Account ${slot}`, `Konto ${slot}`, `Cuenta ${slot}`);
        return (
          <div key={slot}>
            <label>
              <input type="radio" name={`login-${tool}`} checked={active} disabled={disabled} onChange={() => choose(slot)} />
              <span>{name}</span>
            </label>
            {/* pierwszego używa też sam program poza Koordo, więc tu się go nie wylogowuje */}
            {slot > 1 && (
              <button type="button" className="act" disabled={disabled || busy} aria-label={`${t('Sign out', 'Wyloguj', 'Cerrar sesión')}: ${name}`} title={busy ? t('Wait until the agents finish.', 'Poczekaj, aż agenci skończą.', 'Espera a que terminen los agentes.') : undefined} onClick={() => remove(slot)}>
                {t('Sign out', 'Wyloguj', 'Cerrar sesión')}
              </button>
            )}
          </div>
        );
      })}
      <small>{t(`${TITLES[tool]} uses the selected account from its next task and keeps its conversations.`, `${TITLES[tool]} użyje wybranego konta od następnego zadania i zachowa rozmowy.`, `${TITLES[tool]} usará la cuenta elegida desde la próxima tarea y conservará las conversaciones.`)}</small>
    </fieldset>
  );
}
