import { createClient } from '@supabase/supabase-js'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL.replace(/"/g, '').replace(/'/g, ''),
  process.env.SUPABASE_SERVICE_ROLE_KEY.replace(/"/g, '').replace(/'/g, '')
)

async function test() {
  const p1 = await supabase.from('activity_logs').select('id, created_at').order('created_at', { ascending: false }).order('id', { ascending: false }).range(0, 49)
  console.log("P1 Error:", p1.error?.message)
  console.log("P1 First ID:", p1.data?.[0]?.id)
}

test()
