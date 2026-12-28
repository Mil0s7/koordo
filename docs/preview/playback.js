// Drives the real controls. Only the Tauri replies and agent events are simulated.
function playFlow(flow) {
  const names = { magic:'21st.dev', stripe:'Stripe', supabase:'Supabase', neon:'Neon', resend:'Resend' };
  const labels = ['Zlecenie', ...flow.services.map(s => names[s]), 'Praca agenta', 'Wynik'];
  let paused = false, emit, failed = false, stopped = false;
  const report = (index, text, done = false) => parent.postMessage({
    type:'progress', id, labels, index, text, done, paused
  }, '*');
  let last;
  function show(index, text, done) {
    last = [index,text,done];
    report(...last);
  }
  window.addEventListener('message', e => {
    if (e.source !== parent || e.data?.type !== 'toggle') return;
    paused = !paused;
    if (last) report(...last);
  });
  const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
  async function wait(ms) {
    let remaining = ms;
    while (paused || remaining > 0) {
      await sleep(50);
      if (!paused) remaining -= 50;
    }
  }
  async function until(find) {
    for (let n=0; n<80; n++) {
      await wait(50);
      const value = find();
      if (value) return value;
    }
    throw Error('Nie znaleziono kolejnego kroku. Uruchom scenę od początku.');
  }
  function card(service) {
    return document.querySelector('[data-card="' + service + '"]');
  }
  async function run() {
    show(0,'Przygotowuję zlecenie dla Leona.');
    const input = await until(() => document.querySelector('.composer textarea'));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input, flow.prompt);
    input.dispatchEvent(new Event('input',{bubbles:true}));
    await wait(1600);
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter', bubbles:true,cancelable:true}));
    for (const [i,service] of flow.services.entries()) {
      const title = names[service];
      const focus = () => card(service)?.scrollIntoView({block:'center',behavior:'smooth'});
      await until(() => card(service) || connections.has(service));
      if (connections.has(service)) continue;
      focus();
      if (service === flow.skip) {
        show(i+1, 'Zamykam kartę ' + title + '. Zadanie ruszy bez tej usługi.');
        await wait(2100);
        card(service)?.querySelector('.title button')?.click();
        continue;
      }
      show(i+1, 'Łączę ' + title + '. Zadanie nadal czeka w kolejce.');
      await wait(1450);
      const click = async label => {
        const button = await until(() => connections.has(service) ||
          [...(card(service)?.querySelectorAll('button.action') || [])]
            .find(b => !b.disabled && b.textContent.trim() === label));
        if (button !== true) button.click();
      };
      if (service === 'supabase') {
        await click('Użyj tego');
        await wait(1100);
        await click('Połącz');
      } else {
        await click('Zaloguj');
        if (flow.failOnce === service) {
          await until(() => card(service)?.querySelector('pre') || connections.has(service));
          show(i+1, 'Sesja wygasła. Ponawiam logowanie tylko do ' + title + '.');
          await wait(2100);
          await click('Zaloguj');
        }
      }
      await until(() => connections.has(service));
      show(i+1, title + ' połączone. Narzędzia są dostępne dla agenta.');
      focus();
      await wait(1000);
    }
    await until(() => emit);
    const messages = document.querySelector('.messages');
    messages.scrollTop = messages.scrollHeight;
    for (const [i,[service,text]] of flow.steps.entries()) {
      if (stopped || !connections.has(service)) throw Error('Przerwano zadanie. Uruchom scenę od początku.');
      show(labels.length-2, (i+1) + '/' + flow.steps.length + ' · ' + names[service] + ' · ' + text);
      emit('activity', 'koordo_' + service + ': ' + text);
      await wait(1700);
    }
    if (stopped) throw Error('Przerwano zadanie.');
    emit('text', flow.result);
    emit('done');
    show(labels.length-1, flow.skip ? 'Zakończono bez wysyłki.' : 'Zadanie zakończone. Rozwiń kroki w czacie.', true);
  }
  run().catch(error => show(last[0], error.message, true));
  return {
    send(callback) { if (emit) return false; emit = callback; return true; },
    stop() { stopped = true; },
    async login(service) {
      await sleep(750);
      if (flow.failOnce === service && !failed) {
        failed = true;
        throw 'Sesja wygasła. Zaloguj się ponownie.';
      }
    },
  };
}
