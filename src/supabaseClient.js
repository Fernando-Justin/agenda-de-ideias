import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

// Só a chave anon/public vai para o navegador. A proteção real dos
// dados é o Row-Level Security no banco (ver supabase/schema.sql).
// Nunca coloque a service_role aqui.
export const supabaseConfigured = Boolean(url && anonKey);

export const supabase = supabaseConfigured ? createClient(url, anonKey) : null;
