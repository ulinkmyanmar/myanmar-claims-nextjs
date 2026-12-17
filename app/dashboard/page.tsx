import Link from 'next/link'
import { Search, Database, Users, FileText, Clock } from 'lucide-react'

import AppShell from '@/components/AppShell'
import { getSupabaseServerClient } from '@/lib/supabase-server'

async function getDashboardStats() {
  const supabase = await getSupabaseServerClient()

  if (!supabase) {
    throw new Error('Supabase is not configured.')
  }

  // Count real members directly from the member registry.
  const { count: totalMembers, error: membersError } = await supabase
    .schema('MyanmarClaimSystem')
    .from('mcs_members')
    .select('id', { count: 'exact', head: true })

  if (membersError) {
    throw new Error(`Members count failed: ${membersError.message}`)
  }

  // Count real claims directly.
  const { count: totalClaims, error: claimsError } = await supabase
    .schema('MyanmarClaimSystem')
    .from('mcs_claims')
    .select('id', { count: 'exact', head: true })

  if (claimsError) {
    throw new Error(`Claims count failed: ${claimsError.message}`)
  }

  // Initial real-data import information.
  // Replace with actual sync history once the new sync process is ready.
  return {
    fileName: 'Slim_Claims_Matching_Reference_2022_2026_June.xlsx',
    updatedAt: 'Initial Import',
    totalMembers: totalMembers ?? 0,
    totalClaims: totalClaims ?? 0,
  }
}

export default async function Dashboard() {
  const stats = await getDashboardStats()

  return (
    <AppShell>
      <section className="grid gap-6">
        {/* Page heading */}
        <div>
          <h1 className="text-3xl font-bold">Welcome, Myanmar Admin</h1>
          <p className="mt-2 text-muted">
            Search the current historical claims snapshot, or manage the periodic slim/indexed database replacement.
          </p>
        </div>

        {/* Current claims snapshot banner */}
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <p className="text-amber-900">
            <strong>Current claims snapshot:</strong> Last uploaded snapshot file:{' '}
            <strong>{stats.fileName}</strong> (Updated on <strong>{stats.updatedAt}</strong>).
          </p>
        </div>

        {/* Main actions */}
        <div className="grid gap-5 md:grid-cols-2">
          {/* Search Member */}
          <Link
            href="/search"
            className="card block transition hover:-translate-y-0.5 hover:shadow-md"
          >
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-brand">
              <Search size={26} />
            </div>

            <h2 className="text-xl font-bold">Search Member Claims History</h2>
            <p className="mt-2 text-muted">
              Search by name, NRC / National ID, date of birth, gender, or any partial combination.
            </p>

            <div className="mt-5 font-bold text-brand">Start search →</div>
          </Link>

          {/* Database Management */}
          <Link
            href="/database-management"
            className="card block transition hover:-translate-y-0.5 hover:shadow-md"
          >
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-brand">
              <Database size={26} />
            </div>

            <h2 className="text-xl font-bold">Historical Database Management</h2>
            <p className="mt-2 text-muted">
              Replace the current claims snapshot when a new slim/indexed claims file is prepared.
            </p>

            <div className="mt-5 font-bold text-brand">Manage database →</div>
          </Link>
        </div>

        {/* Dashboard statistics */}
        <div className="grid gap-5 md:grid-cols-3">
          {/* 1. 最新更新文件名称及日期时间 */}
          <div className="card">
            <div className="flex items-start justify-between">
              <div className="overflow-hidden">
                <p className="text-sm text-muted">Latest Uploaded File</p>
                <p className="mt-2 truncate font-bold text-lg" title={stats.fileName}>
                  {stats.fileName}
                </p>
              </div>

              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-brand ml-2">
                <Clock size={22} />
              </div>
            </div>

            <p className="mt-5 text-sm text-muted">
              Updated at: <span className="font-semibold text-stone-700">{stats.updatedAt}</span>
            </p>
          </div>

          {/* 2. Members of Account (成员数量) */}
          <div className="card">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-muted">Members of Account</p>
                <p className="mt-2 text-4xl font-bold">{stats.totalMembers}</p>
              </div>

              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-brand">
                <Users size={22} />
              </div>
            </div>

            <p className="mt-5 text-sm text-muted">Unique members in active database.</p>
          </div>

          {/* 3. Number of Claims (理赔数量) */}
          <div className="card">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-muted">Number of Claims</p>
                <p className="mt-2 text-4xl font-bold">{stats.totalClaims}</p>
              </div>

              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-brand">
                <FileText size={22} />
              </div>
            </div>

            <p className="mt-5 text-sm text-muted">Total claims recorded in system.</p>
          </div>
        </div>
      </section>
    </AppShell>
  )
}
