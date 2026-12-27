import { config } from 'zod';

// The page's Content Security Policy refuses `new Function`, which zod tries as its first schema is made: import this before any schema.
config({ jitless: true });
