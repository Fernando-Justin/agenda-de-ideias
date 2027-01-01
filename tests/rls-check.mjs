// Prova de RLS como visitante anônimo (preparado, não roda sozinho
// no projeto de ninguém). Uso, com a chave ANON pública do projeto:
//   VITE_SUPABASE_URL=... VITE_SUPABASE_ANON_KEY=... node tests/rls-check.mjs
// Esperado: anônimo não lê nenhuma linha de categories nem de ideas.
// Nunca use a service_role aqui: ela ignora o RLS e invalidaria a prova.
const url = process.env.VITE_SUPABASE_URL;
const anonKey = process.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  console.log('Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY (chave anon pública).');
  process.exit(2);
}
if (/service_role/i.test(anonKey)) {
  console.error('Pare: isso parece a service_role. Use só a chave anon pública.');
  process.exit(2);
}

let failed = false;
for (const table of ['categories', 'ideas']) {
  const response = await fetch(`${url}/rest/v1/${table}?select=id&limit=5`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
  });
  const body = await response.text();
  let rows = null;
  try { rows = JSON.parse(body); } catch { /* corpo não JSON */ }
  const leaked = Array.isArray(rows) && rows.length > 0;
  console.log(`${table}: HTTP ${response.status}, linhas visíveis ao anônimo: ${
    Array.isArray(rows) ? rows.length : 'resposta sem lista'}`);
  if (leaked) failed = true;
}

if (failed) {
  console.error('FALHOU: visitante anônimo enxerga dados. Confira o RLS com supabase/verificar-rls.sql.');
  process.exit(1);
}
console.log('OK: anônimo não enxerga assuntos nem ideias.');
console.log('Complete a prova no app: dono vê os dados, outra conta não vê os do dono.');
