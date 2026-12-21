import { createClient } from 'npm:@supabase/supabase-js@2'
import { type CleanupStore, handle } from './handler.ts'

// Service role: it removes other accounts' files.
const db = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false } },
)
const bucket = () => db.storage.from('attachments')
const PAGE = 1000

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const store: CleanupStore = {
  async verifyTicket(ticket) {
    if (!UUID_RE.test(ticket)) return false
    const { data, error } = await db.rpc('consume_cron_ticket', {
      p_job: 'storage-cleanup',
      p_ticket: ticket,
    })
    if (error) {
      console.error('consume_cron_ticket failed', error.message)
      return false
    }
    return data === true
  },
  async claim() {
    const { data, error } = await db.rpc('claim_cleanup')
    if (error) throw error
    return data === true
  },
  async due() {
    const { data, error } = await db.rpc('files_due')
    if (error) throw error
    return (data as string[] | null) ?? []
  },
  async list(userId) {
    const paths: string[] = []
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await bucket().list(userId, { limit: PAGE, offset })
      if (error) throw error
      // Protected passages follow their notes' retention. Only list actual top-level files.
      paths.push(...data.filter((f) => f.id).map((f) => `${userId}/${f.name}`))
      if (data.length < PAGE) return paths
    }
  },
  async remove(paths) {
    const { error } = await bucket().remove(paths)
    if (error) throw error
  },
}

Deno.serve((req) => handle(req, store))
