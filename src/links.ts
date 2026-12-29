/** Tekst pocięty na przemian: zwykły kawałek, adres, zwykły… Kropka czy nawias za adresem do niego nie należą. */
export const splitLinks = (text: string): string[] => text.split(/(https?:\/\/[^\s"'`<>]*[^\s"'`<>.,;:!?()[\]{}])/i);
