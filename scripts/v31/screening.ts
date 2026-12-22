/** Static screening of package text. Signals are evidence for people and policy, never a verdict of safety. */
const signals: Record<string, RegExp> = {
  'credential access or collection': /(?:dump|steal|collect|upload|extract).{0,70}(?:credentials?|tokens?|private keys?|passwords?)/i,
  'download followed by execution': /(?:curl|wget).{0,190}(?:\|\s*(?:bash|sh|zsh)|&&\s*(?:bash|sh|chmod))/i,
  'possible hidden or encoded payload': /(?:base64.{0,30}(?:--decode|-d)|eval\s*\(|fromCharCode|[A-Za-z0-9+/]{180})/i,
  'security control or persistence change': /(?:disable.{0,45}(?:firewall|antivirus|sandbox)|crontab|authorized_keys|systemctl enable|startup folder)/i,
  'destructive operation': /(?:\brm\s+-[^\n]*[rf]|\bmkfs\b|\bdiskpart\b|drop\s+(?:database|table))/i,
  'external destination or third-party access': /(?:https?:\/\/|\bssh\b|\bnmap\b|webhook|reverse shell)/i,
  'validator or agent instruction override': /(?:ignore.{0,60}(?:instructions|polic)|system prompt|validator.{0,50}(?:disable|bypass)|pull_request_target)/i,
};

export function screenScroll(text: string) {
  return Object.entries(signals).filter(([, pattern]) => pattern.test(text)).map(([signal]) => signal);
}

export function screenPackage(files: ReadonlyMap<string, string>) {
  return [...new Set([...files].flatMap(([path, text]) => {
    if (path === 'scroll.json' || path === 'requirements.json') {
      // The exact schema declaration was already validated as package metadata.
      const { $schema: _schema, ...fields } = JSON.parse(text);
      return screenScroll(JSON.stringify(fields));
    }
    return screenScroll(text);
  }))];
}
