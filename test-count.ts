import { createClient } from '@supabase/supabase-js'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

async function test() {
  console.log("Checking exact count...")
  const start = Date.now()
  const { count: exactCount, error: err1 } = await supabase.from('activity_logs').select('*', { count: 'exact', head: true })
  console.log("Exact:", exactCount, "Time:", Date.now() - start, "ms", "Error:", err1)

  console.log("Checking estimated count...")
  const start2 = Date.now()
  const { count: estCount, error: err2 } = await supabase.from('activity_logs').select('*', { count: 'estimated', head: true })
  console.log("Estimated:", estCount, "Time:", Date.now() - start2, "ms", "Error:", err2)
}

test()
