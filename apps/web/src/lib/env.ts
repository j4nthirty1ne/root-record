export const GATEWAY_URL: string = import.meta.env.VITE_GATEWAY_URL || 'http://127.0.0.1:4000';
export const INST_URL: string = import.meta.env.VITE_INSTITUTIONS_URL || 'http://127.0.0.1:4100';
export const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL || '';
export const SUPABASE_ANON_KEY: string = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

/** True when this page is shown inside the presenter's split view. */
export const IS_EMBEDDED = typeof window !== 'undefined' && window.self !== window.top;
