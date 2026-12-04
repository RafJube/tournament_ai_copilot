// WF05 / nœud "Parse" : extrait le JSON de la réponse du modèle. L'application le re-valide STRICTEMENT
// (schéma, limites du sport, faisabilité) : ce nœud ne décide de rien. Il tolère seulement ce qui ne change pas le sens
// (balises ```json, texte avant ou après, virgule en trop avant } ou ]) et, quand il échoue, dit POURQUOI (visible de
// l'administrateur seulement) :
//   no_json   : la réponse ne contient pas d'objet JSON ;
//   truncated : l'objet n'est pas fermé, le plus souvent le modèle a atteint sa limite de jetons ;
//   syntax    : le JSON est mal formé (message de l'analyseur et extrait autour de l'erreur).
const raw = $input.first().json.output;
const text = typeof raw === 'string' ? raw : '';
const fail = (reason, extra) => [{ json: { error: 'invalid_output', reason, length: text.length, end: text.slice(-60), ...extra } }];
const start = text.indexOf('{');
if (start === -1) return fail('no_json');

// the FIRST complete top-level object (braces outside strings), so that text after it, even with braces, is ignored
let depth = 0, inString = false, escaped = false, stop = -1;
for (let i = start; i < text.length; i++) {
  const ch = text[i];
  if (inString) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') inString = false; continue; }
  if (ch === '"') inString = true;
  else if (ch === '{') depth++;
  else if (ch === '}') { depth--; if (depth === 0) { stop = i; break; } }
}
if (stop === -1) return fail('truncated');
// a raw line break or tab INSIDE a string is invalid JSON (models do write them): turned into a space, the meaning is unchanged
let slice = '';
{
  let inStr = false, esc = false;
  for (const ch of text.slice(start, stop + 1)) {
    if (inStr) {
      if (esc) { esc = false; slice += ch; continue; }
      if (ch === '\\') { esc = true; slice += ch; continue; }
      if (ch === '"') { inStr = false; slice += ch; continue; }
      slice += ch === '\n' || ch === '\r' || ch === '\t' ? ' ' : ch;
    } else {
      if (ch === '"') inStr = true;
      slice += ch;
    }
  }
}
slice = slice.replace(/,(\s*[}\]])/g, '$1');
try {
  const parsed = JSON.parse(slice);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return fail('no_json');
  return [{ json: parsed }];
} catch (e) {
  const message = String(e && e.message ? e.message : e).slice(0, 120);
  const at = /position (\d+)/.exec(message);
  const position = at ? Number(at[1]) : null;
  return fail('syntax', { message, near: position === null ? undefined : slice.slice(Math.max(0, position - 40), position + 40) });
}
