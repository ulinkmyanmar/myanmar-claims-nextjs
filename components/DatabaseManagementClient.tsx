"use client"

import { useEffect, useRef, useState } from 'react'
import {
  Upload,
  CheckCircle2,
} from 'lucide-react'


export default function DatabaseManagementClient() {
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [fileName, setFileName] = useState('')
  const [databaseStats, setDatabaseStats] = useState({
    totalMembers: 0,
    totalClaims: 0,
  })

  const [version, setVersion] = useState('')
  const [coverageDate, setCoverageDate] = useState('')

  const [validated, setValidated] = useState(false)
  const [preview, setPreview] = useState(false)
  const [message, setMessage] = useState('')
  const [syncResult, setSyncResult] = useState<any>(null)
  const [comparisonFilter, setComparisonFilter] = useState('ALL')
  const [selectedClaim, setSelectedClaim] = useState<any>(null)
  const [memberChoices, setMemberChoices] = useState<Record<string, { action: 'EXISTING' | 'CREATE_NEW'; memberId: string | null }>>({})

  type SyncHistoryItem = {
    version: string
    coverageDate: string
    status: "Active" | "Archived"
    method: string
    updatedBy: string
    updatedOn: string
  }

  const [syncHistory, setSyncHistory] = useState<SyncHistoryItem[]>([])

  // 1. 组件挂载时自动从数据库拉取持久化的历史记录
  useEffect(() => {
    async function fetchHistory() {
      try {
        const res = await fetch('/api/database-sync/history', { cache: 'no-store' })
        const data = await res.json()
        if (data.history && data.history.length > 0) {
          const formattedHistory = data.history.map((item: any) => ({
            version: item.version || 'New Snapshot',
            coverageDate: item.coverage_date || item.coverageDate || '-',
            status: (item.status || 'Active') as "Active" | "Archived",
            method: item.method || 'Controlled sync / upsert',
            updatedBy: item.updated_by || item.updatedBy || 'Admin Myanmar',
            updatedOn: item.createddatetime
              ? new Date(item.createddatetime).toLocaleDateString('en-GB', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              }).replace(/ /g, '-')
              : 'Recently',
          }))
          setSyncHistory(formattedHistory)
        }
      } catch (e) {
        console.error('Failed to fetch sync history from database', e)
      }
    }

    fetchHistory()

    async function fetchDatabaseStats() {
      try {
        const response = await fetch('/api/dashboard/stats', {
          cache: 'no-store',
        })

        if (!response.ok) {
          throw new Error('Failed to load database statistics')
        }

        const data = await response.json()

        setDatabaseStats({
          totalMembers: data.totalMembers ?? 0,
          totalClaims: data.totalClaims ?? 0,
        })
      } catch (error) {
        console.error('Database statistics error:', error)
      }
    }

    fetchDatabaseStats()
  }, [])

  function chooseFile() {
    fileInputRef.current?.click()
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return

    setFileName(file.name)
    setSyncResult(null)
    setSelectedClaim(null)
    setMemberChoices({})
    setValidated(false)
    setPreview(false)
    setMessage('')
  }

  function clearForm() {
    setFileName('')
    setVersion('')
    setCoverageDate('')
    setValidated(false)
    setPreview(false)
    setMessage('')
    setSyncResult(null)
    setSelectedClaim(null)
    setMemberChoices({})

    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  // 2. 验证并解析 Excel 文件
  async function validatePreview() {
    if (!fileName || !fileInputRef.current?.files?.[0]) {
      setMessage('Please select a claims snapshot file first.')
      return
    }

    if (!version.trim()) {
      setMessage('Please enter the new snapshot version.')
      return
    }

    if (!coverageDate) {
      setMessage('Please enter the claims coverage date.')
      return
    }

    try {
      setValidated(false)
      setPreview(false)
      setMessage('Parsing and validating Excel file...')
      const file = fileInputRef.current.files[0]
      const formData = new FormData()
      formData.append('file', file)
      formData.append('version', version)
      formData.append('coverageDate', coverageDate)

      const response = await fetch('/api/database-sync/preview', {
        method: 'POST',
        body: formData,
      })

      const responseText = await response.text()
      let result: any = {}

      try {
        result = JSON.parse(responseText)
      } catch (err) {
        setMessage(`Server returned non-JSON response (Status ${response.status}).`)
        setValidated(false)
        setPreview(false)
        return
      }

      if (!response.ok) {
        setMessage(result.error || 'Failed to parse preview data.')
        setValidated(false)
        setPreview(false)
        return
      }

      setSyncResult(result)
      setMemberChoices(Object.fromEntries((result.memberGroups || [])
        .filter((g: any) => g.existingMemberId && !g.conflict)
        .map((g: any) => [g.groupKey, { action: 'EXISTING', memberId: String(g.existingMemberId) }])))
      setSelectedClaim(null)
      setComparisonFilter('ALL')
      setValidated(true)
      setPreview(true)
      setMessage('Preview validated successfully. Review the comparison below before confirming synchronization.')
    } catch (err: any) {
      console.error(err)
      setMessage(err.message || 'An error occurred during file parsing.')
      setValidated(false)
      setPreview(false)
    }
  }

  // 3. 确认同步并提交到系统存储/数据库
  const [confirming, setConfirming] = useState(false)
  const submitting = useRef(false)

  function confirmationBlock(): string {
    if (confirming)
      return 'Synchronization in progress.'

    if (process.env.NEXT_PUBLIC_ENABLE_CLAIMS_SYNC !== 'true')
      return 'Confirmation is disabled in this environment.'

    if (!validated || !preview || !syncResult ||
      !version.trim() || !coverageDate)
      return 'Validate and preview the uploaded snapshot first.'

    if (syncResult.duplicates > 0)
      return 'Resolve duplicate claims in Excel and validate again.'

    const changes =
      syncResult.newRecords + syncResult.updatedRecords

    if (changes === 0)
      return 'Nothing to synchronize. No new or changed claims.'

    const groups = syncResult.memberGroups
    const rows = syncResult.parsedRecords

    if (
      !Array.isArray(groups) ||
      !groups.length ||
      !Array.isArray(rows) ||
      rows.length !== changes ||
      rows.some(row =>
        !['NEW_RECORD', 'EXISTING_UPDATE'].includes(row._status)
      )
    ) {
      return 'Incomplete comparison. Validate the file again.'
    }

    if (
      syncResult.memberConflicts > 0 ||
      groups.some(g => g.conflict)
    ) {
      return 'Resolve member conflicts before confirming.'
    }

    for (const group of groups) {
      const choice = memberChoices[group.groupKey]

      if (choice?.action === 'EXISTING') {
        if (
          !/^[1-9]\d*$/.test(choice.memberId || '') ||
          (group.existingMemberId &&
            String(group.existingMemberId) !== choice.memberId)
        ) {
          return 'Enter a valid permanent Member ID for each existing member.'
        }
      } else if (
        choice?.action !== 'CREATE_NEW' ||
        group.existingMemberId
      ) {
        return 'Choose an action for every unlinked member before confirming.'
      }
    }

    return ''
  }

  const blockedReason = confirmationBlock()

  async function confirmSync() {
    if (blockedReason || submitting.current) return

    submitting.current = true
    setConfirming(true)

    try {
      setMessage('Synchronizing data to live database...')

      // Submit the complete preview so the server can independently verify
      // unchanged rows, stale values, and duplicates before any write.
      const safeRecords = (syncResult.parsedRecords || []).map((row: any) => ({
        claimNo: String(row.claimNo ?? ''),
        groupKey: String(row.groupKey ?? ''),
        clientName: String(row.clientName ?? ''),
        historicalMemberId: String(row.historicalMemberId ?? ''),
        memberNormalizedName: String(row.memberNormalizedName ?? ''),
        memberNameVariations: String(row.memberNameVariations ?? ''),
        memberHonorificAdjustedName: String(row.memberHonorificAdjustedName ?? ''),
        memberNameWithoutSpaces: String(row.memberNameWithoutSpaces ?? ''),
        memberTokenSortedName: String(row.memberTokenSortedName ?? ''),
        dateOfBirth: row.dateOfBirth ?? null,
        gender: String(row.gender ?? ''),
        incidentDate: row.incidentDate ?? null,
        dischargeDate: row.dischargeDate ?? null,
        description: String(row.description ?? ''),
        _status: row._status,
        _existingValues: row._existingValues,
      }))

      const response = await fetch('/api/database-sync/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          version: version.trim(),
          coverageDate,
          records: safeRecords,
          memberResolutions: (syncResult.memberGroups || []).map((g: any) => ({
            groupKey: g.groupKey,
            action: memberChoices[g.groupKey]?.action,
            memberId: memberChoices[g.groupKey]?.memberId ?? null,
          })),
        }),
      })

      const responseText = await response.text()
      let resData: any = {}

      try {
        resData = JSON.parse(responseText)
      } catch (e) {
        console.error('Non-JSON response from server:', responseText)
        setMessage(`Server returned non-JSON error (Status ${response.status}). Please check server logs.`)
        return
      }

      if (!response.ok) {
        setMessage(resData.error || 'Failed to sync database.')
        return
      }

      const formattedCoverageDate = new Date(`${coverageDate}T00:00:00`)
        .toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })
        .replace(/ /g, '-')

      const updatedOn = new Date()
        .toLocaleDateString('en-GB', {
          timeZone: 'Asia/Singapore',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })
        .replace(/ /g, '-')

      // 同步更新前端历史列表显示
      setSyncHistory((previous) => {
        const archived = previous.map((item) => ({
          ...item,
          status: item.status === 'Active' ? ('Archived' as const) : item.status,
        }))

        return [
          {
            version: version.trim(),
            coverageDate: formattedCoverageDate,
            status: 'Active',
            method: 'Controlled sync / upsert',
            updatedBy: 'Admin Myanmar',
            updatedOn,
          },
          ...archived,
        ]
      })

      setValidated(false)
      setPreview(false)
      setMessage(
        `Synchronization complete: ${resData.insertedCount ?? 0} inserted, ${resData.updatedCount ?? 0} updated, ${resData.unchangedCount ?? 0} unchanged.`
      )
    } catch (err: any) {
      console.error(err)
      setMessage(err.message || 'Failed to sync database.')
    } finally {
      submitting.current = false
      setConfirming(false)
    }
  }

  return (
    <section className="grid gap-6">
      {/* Page heading */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-4xl font-bold">
            Historical database synchronization
          </h1>
          <p className="mt-2 max-w-4xl text-lg text-muted">
            Upload the latest full slim/indexed claims snapshot, validate it in staging, then synchronize the live historical database.
          </p>
        </div>

      </div>

      {/* Current snapshot */}
      <div className="card">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold">
              Current historical claims snapshot
            </h2>
            <p className="mt-2 text-muted">
              This active dataset is used by member searches and Phase 2 census checking.
            </p>
          </div>

          <span className="pill pill-green">Active</span>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <InfoCard
            label="Database version"
            value={syncHistory.find(item => item.status === 'Active')?.version ?? 'Loading...'}
          />

          <InfoCard
            label="Claims covered through"
            value={syncHistory.find(item => item.status === 'Active')?.coverageDate ?? 'Loading...'}
          />

          <InfoCard
            label="Source"
            value="Slim/indexed snapshot import"
          />

          <InfoCard
            label="Records in database"
            value={`${databaseStats.totalMembers.toLocaleString()} members / ${databaseStats.totalClaims.toLocaleString()} claims`}
          />
        </div>
      </div>

      {/* Upload section */}
      <div className="card">
        <h2 className="text-2xl font-bold">Upload new full claims snapshot</h2>
        <p className="mt-2 text-muted">
          The uploaded file should contain the complete historical snapshot, including the newest approved claims.
        </p>

        {/* Upload box */}
        <div
          className="mt-6 cursor-pointer rounded-3xl border-2 border-dashed border-blue-200 bg-blue-50/40 p-12 text-center transition hover:bg-blue-50"
          onClick={chooseFile}
        >
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-50 text-brand">
            <Upload size={30} />
          </div>

          <h3 className="mt-5 text-2xl font-bold">
            Select latest slim/indexed claims file
          </h3>
          <p className="mt-2 text-muted">
            Use the processed full claims-history file, not an insurer census file.
          </p>

          <button
            type="button"
            className="btn mt-6"
            onClick={(event) => {
              event.stopPropagation()
              chooseFile()
            }}
          >
            Choose claims snapshot
          </button>

          <p className="mt-2 text-sm text-muted">
            Supported format: .xlsx | Maximum upload size: 4.0 to 4.4 MB
          </p>

          <p className="mt-3 text-muted">
            {fileName ? fileName : 'No file selected'}
          </p>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={handleFileChange}
          />
        </div>

        {/* Selected Excel file */}
        {fileName && (
          <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-4">
            <p className="text-xs font-semibold text-blue-700">
              SELECTED CLAIMS SNAPSHOT
            </p>
            <p className="mt-1 break-all font-semibold text-blue-900">
              {fileName}
            </p>
          </div>
        )}

        {/* Form */}
        <div className="mt-6 grid gap-5 border-t border-line pt-6 md:grid-cols-2">
          <div>
            <label className="mb-2 block font-semibold">
              New snapshot version *
            </label>
            <input
              type="text"
              value={version}
              onChange={(event) => { setVersion(event.target.value); setValidated(false); setPreview(false); setSyncResult(null) }}
              placeholder="e.g., Claims History 2022–Dec 2026"
              className="w-full rounded-xl border border-line bg-white px-4 py-4 outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="mb-2 block font-semibold">
              Claims covered through *
            </label>
            <input
              type="date"
              value={coverageDate}
              onChange={(event) => { setCoverageDate(event.target.value); setValidated(false); setPreview(false); setSyncResult(null) }}
              className="w-full rounded-xl border border-line bg-white px-4 py-4 outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {/* Message */}
        {message && (
          <div
            className={
              message.toLowerCase().includes('success') || message.toLowerCase().includes('completed') || message.toLowerCase().includes('synchronization complete')
                ? 'mt-5 rounded-xl border border-green-200 bg-green-50 p-4 text-green-800'
                : 'mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-800'
            }
          >
            {message.toLowerCase().includes('success') || message.toLowerCase().includes('completed') || message.toLowerCase().includes('synchronization complete') ? (
              <CheckCircle2 className="mr-2 inline" size={18} />
            ) : null}
            {message}
          </div>
        )}

        {/* Buttons */}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <button type="button" className="btn-secondary" onClick={clearForm}>
            Clear
          </button>

          <button
            type="button"
            className="btn-secondary"
            onClick={validatePreview}
          >
            Validate & preview sync
          </button>

          <button
            type="button"
            className="btn disabled:cursor-not-allowed disabled:opacity-40"
            disabled={Boolean(blockedReason)}
            onClick={confirmSync}
          >
            Confirm sync & activate
          </button>
        </div>
        {preview && (
          <p
            className="mt-3 text-right text-sm text-amber-800"
            role="status"
          >
            {blockedReason ||
              'Ready for confirmation. Review the preview before proceeding.'}
          </p>
        )}
      </div>

      {/* Synchronization preview */}
      {preview && (syncResult?.missingClaimsCount ?? 0) > 0 && (
        <div
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900"
          role="alert"
        >
          <p className="font-semibold">
            Warning: {syncResult.missingClaimsCount} existing claim(s)
            are missing from the uploaded Excel.
          </p>

          <p className="mt-2 text-sm">
            Missing claim numbers:{" "}
            {(syncResult.missingClaimExamples ?? []).join(", ")}
          </p>

          <p className="mt-2 text-sm">
            These claims will not be deleted automatically.
            Please verify whether their absence is intentional.
          </p>
        </div>
      )}
      {preview && (
        <div className="card">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-bold">Synchronization preview</h2>
              <p className="mt-2 text-muted">
                Staging comparison for the uploaded snapshot file.
              </p>
            </div>

            <span className="pill pill-gray">Preview only</span>
          </div>

          <div className="mt-6 rounded-2xl border border-line bg-stone-50 p-5">
            <p className="text-sm text-muted">FILE</p>
            <p className="font-bold">{fileName}</p>
          </div>

          <div className="mt-5 grid gap-4 md:grid-cols-5">
            <PreviewCard
              label="Existing records"
              value={`${syncResult?.existingRecords ?? 0} claims`}
            />
            <PreviewCard
              label="New claims"
              value={`+${syncResult?.newRecords ?? 0}`}
            />
            <PreviewCard
              label="Updated records"
              value={`${syncResult?.updatedRecords ?? 0}`}
            />
            <PreviewCard
              label="Unchanged records"
              value={`${syncResult?.unchangedRecords ?? 0}`}
            />
            <PreviewCard
              label="Duplicates blocked"
              value={`${syncResult?.duplicates ?? 0}`}
            />
          </div>

        </div>
      )}

      {/* Member identity decisions are explicit and are independently rechecked in SQL. */}
      {preview && Array.isArray(syncResult?.memberGroups) && (
        <div className="card">
          <h2 className="text-2xl font-bold">Permanent Member ID matching</h2>
          <p className="mt-2 text-muted">Claim-number links are automatic. For groups with no existing claim, choose an existing Member ID or explicitly create a new member. Do not rely on matching names alone.</p>
          <div className="mt-4 max-h-[400px] overflow-auto rounded-xl border border-line">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="sticky top-0 z-10 bg-stone-50"><tr><th className="p-3">Excel group</th><th className="p-3">Member</th><th className="p-3">Claims</th><th className="p-3">Existing link</th><th className="p-3">Resolution</th></tr></thead>
              <tbody>
                {syncResult.memberGroups.map((g: any) => (
                  <tr key={g.groupKey} className="border-t border-line">
                    <td className="p-3">{g.groupKey}</td>
                    <td className="p-3">{g.clientName}</td>
                    <td className="p-3">{g.claimCount}</td>
                    <td className="p-3">{g.existingMemberId ? String(g.existingMemberId).padStart(6, '0') : 'No claim link'}</td>
                    <td className="p-3">
                      {g.conflict ? <span className="text-red-700">Blocked: {g.conflict}</span>
                        : g.existingMemberId ? <span>Verified existing Member ID {String(g.existingMemberId).padStart(6, '0')}</span>
                          : <div className="flex flex-wrap items-center gap-2">
                            <select className="rounded border p-2" value={memberChoices[g.groupKey]?.action ?? ''}
                              onChange={e => setMemberChoices(prev => ({ ...prev, [g.groupKey]: { action: e.target.value as 'EXISTING' | 'CREATE_NEW', memberId: null } }))}>
                              <option value="">Choose action</option><option value="EXISTING">Link existing member</option><option value="CREATE_NEW">Create new member</option>
                            </select>
                            {memberChoices[g.groupKey]?.action === 'EXISTING' && <input className="w-36 rounded border p-2" placeholder="Member ID e.g. 29"
                              inputMode="numeric" value={memberChoices[g.groupKey]?.memberId ?? ''}
                              onChange={e => setMemberChoices(prev => ({ ...prev, [g.groupKey]: { action: 'EXISTING', memberId: e.target.value.replace(/^0+(?=\d)/, '') } }))} />}
                            {memberChoices[g.groupKey]?.action === 'CREATE_NEW' && <span className="text-amber-800">Creates a distinct permanent member on confirmation</span>}
                          </div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Read-only comparison table from the Part 1 preview API response */}
      {preview && Array.isArray(syncResult?.parsedRecords) && (
        <div className="card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-2xl font-bold">Claim comparison preview</h2>
              <p className="mt-2 text-muted">
                Review uploaded claims before synchronization. This table does not modify the database.
              </p>
            </div>
            <label className="flex items-center gap-2 text-sm font-semibold">
              Status
              <select
                className="rounded-xl border border-line bg-white px-3 py-2"
                value={comparisonFilter}
                onChange={(event) => setComparisonFilter(event.target.value)}
              >
                <option value="ALL">All</option>
                <option value="NEW_RECORD">New</option>
                <option value="EXISTING_UPDATE">Updated</option>
                <option value="UNCHANGED">Unchanged</option>
                <option value="DUPLICATE">Duplicate</option>
              </select>
            </label>
          </div>
          <p className="mt-3 text-sm text-muted">
            {syncResult.parsedRecords.filter((row: any) =>
              comparisonFilter === 'ALL' || row._status === comparisonFilter
            ).length} of {syncResult.parsedRecords.length} uploaded rows shown
          </p>
          <div className="mt-4 max-h-[560px] overflow-auto rounded-xl border border-line">
            <table className="w-full min-w-[1160px] text-left text-sm">
              <thead className="sticky top-0 bg-stone-50">
                <tr>
                  <th className="p-3">Claim No</th>
                  <th className="p-3">Client Name</th>
                  <th className="p-3">DOB</th>
                  <th className="p-3">Gender</th>
                  <th className="p-3">Incident Date</th>
                  <th className="p-3">Description</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Changed Fields</th>
                  <th className="p-3">Details</th>
                </tr>
              </thead>
              <tbody>
                {syncResult.parsedRecords
                  .filter((row: any) => comparisonFilter === 'ALL' || row._status === comparisonFilter)
                  .map((row: any, index: number) => (
                    <tr key={`${row.claimNo ?? 'unknown'}-${index}`} className="border-t border-line align-top">
                      <td className="p-3 font-semibold">{String(row.claimNo ?? '—')}</td>
                      <td className="p-3">{String(row.clientName ?? '—')}</td>
                      <td className="p-3">{String(row.dateOfBirth ?? '—')}</td>
                      <td className="p-3">{String(row.gender ?? '—')}</td>
                      <td className="p-3">{String(row.incidentDate ?? '—')}</td>
                      <td className="max-w-[280px] p-3 break-words">{String(row.description ?? '—')}</td>
                      <td className="p-3 font-semibold">{
                        ({
                          NEW_RECORD: 'New',
                          EXISTING_UPDATE: 'Updated',
                          UNCHANGED: 'Unchanged',
                          DUPLICATE: 'Duplicate',
                        } as Record<string, string>)[row._status] ?? String(row._status ?? '—')
                      }</td>
                      <td className="p-3">{
                        Array.isArray(row._changedFields) && row._changedFields.length > 0
                          ? row._changedFields.join(', ')
                          : '—'
                      }</td>
                      <td className="p-3">
                        <button type="button" className="text-brand font-semibold underline" onClick={() => setSelectedClaim(row)}>
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-sm text-muted">
            Comparison covers client name, date of birth, gender, incident date, and description only.
            Claim number is the record identifier. No data is changed by this preview.
          </p>
        </div>
      )}

      {/* Compare old vs uploaded values; entirely read-only */}
      {selectedClaim && (
        <div className="card" role="region" aria-label="Claim comparison details">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold">Claim Details: {String(selectedClaim.claimNo ?? '—')}</h2>
              <p className="mt-2 text-sm text-muted">Existing database values vs uploaded Excel. Only the five mapped fields are compared.</p>
            </div>
            <button type="button" className="btn-secondary" onClick={() => setSelectedClaim(null)}>Close</button>
          </div>
          {selectedClaim._status === 'DUPLICATE' && (
            <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
              Duplicate claim number: this row is blocked. It may match multiple uploaded rows or existing database records.
            </p>
          )}
          {!selectedClaim._existingValues && (
            <p className="mt-4 text-muted">No unique existing database record is available for comparison.</p>
          )}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[650px] text-sm">
              <thead><tr>
                <th className="p-3 text-left">Field</th>
                <th className="p-3 text-left">Existing Supabase</th>
                <th className="p-3 text-left">Uploaded Excel</th>
                <th className="p-3 text-left">Result</th>
              </tr></thead>
              <tbody>
                {([
                  ['client_name', 'Client Name', 'clientName'],
                  ['date_of_birth', 'Date of Birth', 'dateOfBirth'],
                  ['gender', 'Gender', 'gender'],
                  ['incident_date', 'Incident Date', 'incidentDate'],
                  ['discharge_date', 'Discharge Date', 'dischargeDate'],
                  ['description', 'Description / Diagnosis', 'description'],
                ] as const).map(([field, label, key]) => {
                  const changed = Array.isArray(selectedClaim._changedFields) && selectedClaim._changedFields.includes(field)
                  return (
                    <tr key={field} className={`border-t border-line ${changed ? 'bg-amber-50' : ''}`}>
                      <td className="p-3 font-semibold">{label}</td>
                      <td className="p-3 break-words">{selectedClaim._existingValues ? String(selectedClaim._existingValues[field] ?? '—') : '—'}</td>
                      <td className="p-3 break-words">{String(selectedClaim[key] ?? '—')}</td>
                      <td className="p-3">{selectedClaim._status === 'DUPLICATE' ? 'Review duplicate' : !selectedClaim._existingValues ? 'New record' : changed ? 'Changed' : 'Same'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Synchronization history */}
      <div className="card">
        <h2 className="text-2xl font-bold">Database synchronization history</h2>
        <p className="mt-2 text-muted">
          Audit history for activated historical snapshots.
        </p>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th>Version</th>
                <th>Claims covered through</th>
                <th>Status</th>
                <th>Method</th>
                <th>Updated by</th>
                <th>Updated on</th>
              </tr>
            </thead>
            <tbody>
              {syncHistory.map((item, index) => (
                <tr key={`${item.version}-${index}`}>
                  <td>{item.version}</td>
                  <td>{item.coverageDate}</td>
                  <td>
                    <span
                      className={
                        item.status === 'Active'
                          ? 'pill pill-green'
                          : 'pill pill-gray'
                      }
                    >
                      {item.status}
                    </span>
                  </td>
                  <td>{item.method}</td>
                  <td>{item.updatedBy}</td>
                  <td>{item.updatedOn}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}

/* -----------------------------------------
   Small reusable components
----------------------------------------- */

function InfoCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-line bg-stone-50 p-5">
      <p className="text-sm uppercase text-muted">{label}</p>
      <p className="mt-2 break-all font-bold">{value}</p>
    </div>
  )
}

function PreviewCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-5">
      <p className="text-sm uppercase text-muted">{label}</p>
      <p className="mt-2 text-xl font-bold">{value}</p>
    </div>
  )
}
