import { createHandler } from './handler.ts'

Deno.serve(
  createHandler({
    token: Deno.env.get('FIXNOTE_OVERVIEW_PROJECT_TOKEN'),
    project: Deno.env.get('POSTHOG_PROJECT_ID'),
  }),
)
