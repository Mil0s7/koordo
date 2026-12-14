// Ustawienia powiadomień i ich dźwięk. Tony powstają w Web Audio, więc nie ma plików do dołączenia.
const get = (key: string) => localStorage.getItem(`koordo.${key}`);
const set = (key: string, value: string) => localStorage.setItem(`koordo.${key}`, value);

export const notifyOn = () => get('notify') !== 'off';
export const setNotify = (on: boolean) => set('notify', on ? 'on' : 'off');
export const soundOn = () => get('sound') !== 'off';
export const setSound = (on: boolean) => set('sound', on ? 'on' : 'off');

// [częstotliwość Hz, start s, głośność, długość s, fala]
type Note = [number, number, number, number, OscillatorType];
export const TONES = {
  glass: [[1046.5, 0, 0.16, 0.5, 'sine'], [1568, 0.1, 0.12, 0.8, 'sine']],
  steps: [[587.33, 0, 0.2, 0.25, 'triangle'], [739.99, 0.1, 0.2, 0.25, 'triangle'], [880, 0.2, 0.2, 0.6, 'triangle']],
  knock: [[220, 0, 0.4, 0.12, 'sine'], [220, 0.16, 0.4, 0.14, 'sine']],
  soft: [[392, 0, 0.22, 0.9, 'sine'], [523.25, 0.18, 0.18, 1.1, 'sine']],
} satisfies Record<string, Note[]>;
export type Tone = keyof typeof TONES;

export const tone = (): Tone => {
  const saved = get('tone');
  return saved && saved in TONES ? (saved as Tone) : 'glass';
};
export const setTone = (id: Tone) => set('tone', id);

let audio: AudioContext | undefined;

export function chime() {
  try {
    const c = (audio ??= new AudioContext());
    void c.resume();
    for (const [frequency, delay, level, length, type] of TONES[tone()] as Note[]) {
      const start = c.currentTime + delay;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(level, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
      osc.connect(gain).connect(c.destination);
      osc.start(start);
      osc.stop(start + length + 0.05);
    }
  } catch (error) {
    console.error(error); // brak urządzenia audio: zostaje baner i karta
  }
}
