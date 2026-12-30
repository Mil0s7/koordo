// Only fixed codes leave this classifier, never the matched text.
export function failureReason(message: string) {
  const text = message.length <= 4096 ? message : message.slice(0, 2048) + '\n' + message.slice(-2048);
  if (/already has an active writer/i.test(text)) return 'session_busy';
  if (/model_not_found|model.{0,90}(?:not found|not available|unavailable|does not exist|not supported)|no access to (?:the )?model|nie ma modelu|no tiene ningún modelo/i.test(text)) return 'model';
  if (/\b429\b|rate[_ ]limit|usage limit|hit your .{0,20}limit|quota exceeded|insufficient_quota|too many requests|out of credits|credit balance|limit reached/i.test(text)) return 'limit';
  if (/\b401\b|unauthorized|not logged|not signed in|unauthenticated|invalid api key|authentication_error|zaloguj|inicia sesión/i.test(text)) return 'auth';
  if (/\b403\b|forbidden|permission denied|access denied|brak uprawnień/i.test(text)) return 'permission';
  if (/timeout|timed out|ETIMEDOUT|not confirmed within 5 minutes|nie zostało zatwierdzone w ciągu 5 minut|no se confirmó en 5 minutos/i.test(text)) return 'timeout';
  if (/network|\bdns\b|ECONN|ENOTFOUND|failed to fetch/i.test(text)) return 'network';
  if (/overloaded|internal server error|service unavailable/i.test(text)) return 'service';
  if (/could not start|nie udało się uruchomić|no se pudo iniciar|ended with an error|zakończył się błędem|terminó con un error|exit code|kod wyjścia|código de salida/i.test(text)) return 'cli';
  return 'error';
}
