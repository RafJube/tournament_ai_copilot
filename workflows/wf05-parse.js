// WF05 / nœud "Parse" : extrait le JSON de la réponse du modèle. L'application le re-valide STRICTEMENT
// (schéma, limites du sport, faisabilité) : ce nœud ne répare rien et ne décide de rien.
const raw = $input.first().json.output;
const text = typeof raw === 'string' ? raw : '';
const start = text.indexOf('{');
const end = text.lastIndexOf('}');
if (start === -1 || end <= start) return [{ json: { error: 'invalid_output' } }];
try {
  const parsed = JSON.parse(text.slice(start, end + 1));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [{ json: { error: 'invalid_output' } }];
  return [{ json: parsed }];
} catch (e) {
  return [{ json: { error: 'invalid_output' } }];
}
