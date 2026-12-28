// The prompts go through the real composer and service detection in App.
export const flows = {
  checkout: {
    title: 'Zakup kursu',
    prompt: 'Połącz Stripe, Neon i Resend. Po testowym zakupie kursu zapisz dostęp i wyślij potwierdzenie.',
    services: ['stripe','neon','resend'],
    steps: [
      ['stripe','Sprawdzam płatność testową P-204 za kurs „Kolor”'],
      ['neon','Szukam zamówienia P-204 i konta kursanta'],
      ['neon','Zapisuję dostęp K-18 do kursu „Kolor”'],
      ['resend','Wysyłam potwierdzenie z odnośnikiem do kursu K-18'],
    ],
    result: 'Płatność **P-204** potwierdzona. Dostęp **K-18** jest aktywny. Resend przyjął wiadomość z linkiem do kursu.',
  },
  booking: {
    title: 'Rezerwacja wizyty',
    prompt: 'Połącz Supabase i Stripe. Sprawdź wolny termin wizyty, pobierz status zaliczki testowej i zapisz rezerwację.',
    services: ['supabase','stripe'],
    steps: [
      ['supabase','Sprawdzam dostępność terminu T-12 o 14:30'],
      ['stripe','Sprawdzam status zaliczki dla T-12 w trybie testowym'],
      ['supabase','Przypisuję potwierdzenie Z-42 do terminu T-12'],
      ['supabase','Sprawdzam, czy termin zniknął z listy wolnych wizyt'],
    ],
    result: 'Wizyta **14:30** jest zarezerwowana. Potwierdzenie zaliczki **Z-42** zapisane przy terminie **T-12**.',
  },
  pricing: {
    title: 'Cennik w aplikacji',
    prompt: 'Połącz Stripe i 21st.dev. Zbuduj cennik na podstawie aktywnych planów testowych.',
    services: ['stripe','magic'],
    steps: [
      ['stripe','Pobieram plany Start i Studio w trybie testowym'],
      ['magic','Wybieram układ dwóch kart z porównaniem funkcji'],
      ['magic','Wstawiam ceny ze Stripe i wyróżniam plan Studio'],
      ['stripe','Sprawdzam zgodność identyfikatorów cen z przyciskami'],
    ],
    result: 'Cennik zawiera dwa plany z testowego katalogu Stripe. **Start** i **Studio** mają osobne przyciski wyboru.',
  },
  retry: {
    title: 'Ponowne logowanie',
    prompt: 'Połącz Neon i Resend. Znajdź ostatni raport i wyślij go właścicielowi projektu.',
    services: ['neon','resend'], failOnce:'resend',
    steps: [
      ['neon','Pobieram ostatni raport R-07 i adres właściciela'],
      ['resend','Przygotowuję wiadomość z raportem R-07'],
      ['resend','Sprawdzam status wysyłki M-38'],
      ['neon','Zapisuję identyfikator M-38 przy raporcie R-07'],
    ],
    result: 'Po ponownym logowaniu raport **R-07** został wysłany raz. Identyfikator wysyłki **M-38** jest zapisany w Neon.',
  },
  skip: {
    title: 'Bez wysyłki',
    prompt: 'Połącz Neon, Stripe i Resend. Sprawdź status płatności testowych dla zamówień i wyślij zestawienie.',
    services:['neon','stripe','resend'], skip:'resend',
    steps: [
      ['neon','Pobieram trzy zamówienia z dzisiejszego zestawienia'],
      ['stripe','Sprawdzam status trzech płatności testowych'],
      ['neon','Zapisuję raport z jedną nieopłaconą pozycją'],
    ],
    result: 'Zestawienie gotowe. **2 z 3** zamówień opłacono. Zamówienie **P-205** czeka na płatność. Pominięto Resend, więc raport pozostał w bazie.',
  },
};
