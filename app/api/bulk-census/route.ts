import { NextResponse } from "next/server"
import { getSupabaseServerClient } from "@/lib/supabase-server"

const SCHEMA = "MyanmarClaimSystem"

type CensusRow = {
  name?: string
  nrc?: string
  dob?: string
  gender?: string
}

type Member = {
  id: number
  client_name: string
  date_of_birth: string | null
  gender: string | null
  historical_member_id: string | null
}

function normalizeName(value: string) {
  return value.trim().replace(/\s+/g, " ").toUpperCase()
}

export async function POST(req: Request) {
  try {
    const supabase = await getSupabaseServerClient()

    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase is not configured." },
        { status: 500 }
      )
    }

    const { data: { user }, error: authError } =
      await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json(
        { error: "Not authenticated." },
        { status: 401 }
      )
    }

    const body = await req.json()
    const rows: CensusRow[] = Array.isArray(body?.rows)
      ? body.rows
      : []

    if (rows.length === 0) {
      return NextResponse.json(
        { error: "No census records were provided." },
        { status: 400 }
      )
    }

    const results = []

    for (const row of rows) {
      const name = String(row.name ?? "").trim()
      const nrc = String(row.nrc ?? "").trim()
      const dob = String(row.dob ?? "").trim()
      const gender = String(row.gender ?? "").trim()

      const base = { name, nrc, dob, gender }

      // The current real dataset has no verified NRC field.
      // Do not silently ignore NRC or claim that there is no history.
      if (nrc) {
        results.push({
          ...base,
          status: "Review required",
          reason: "NRC matching is unavailable in the current historical database.",
          claims: [],
        })
        continue
      }

      if (!name) {
        results.push({
          ...base,
          status: "No history",
          claims: [],
        })
        continue
      }

      // Search the real permanent member registry.
      let memberQuery = supabase
        .schema(SCHEMA)
        .from("mcs_members")
        .select("id,client_name,date_of_birth,gender,historical_member_id")
        .eq("normalized_name", normalizeName(name))
        .limit(2)

      if (dob) {
        memberQuery = memberQuery.eq("date_of_birth", dob)
      }

      if (gender) {
        memberQuery = memberQuery.ilike("gender", gender)
      }

      const { data: members, error: memberError } =
        await memberQuery

      if (memberError) {
        throw new Error(memberError.message)
      }

      const matchedMembers = (members ?? []) as Member[]

      if (matchedMembers.length === 0) {
        results.push({
          ...base,
          status: "No history",
          claims: [],
        })
        continue
      }

      // Do not combine two different permanent members.
      if (matchedMembers.length > 1) {
        results.push({
          ...base,
          status: "Review required",
          reason: "Multiple members match. Provide DOB to identify the correct member.",
          claims: [],
        })
        continue
      }

      const member = matchedMembers[0]

      // Retrieve all claims belonging to this permanent Member ID.
      const claims: Record<string, unknown>[] = []
      const PAGE_SIZE = 500

      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error } = await supabase
          .schema(SCHEMA)
          .from("mcs_claims")
          .select(
            "id,member_id,claim_no,client_name,claim_status,claim_type,incident_date,discharge_date,description"
          )
          .eq("member_id", member.id)
          .order("id")
          .range(offset, offset + PAGE_SIZE - 1)

        if (error) {
          throw new Error(error.message)
        }

        const page = data ?? []

        claims.push(
          ...page.map(claim => ({
            ...claim,
            date_of_birth: member.date_of_birth,
            gender: member.gender,
            historical_member_id: member.historical_member_id,
          }))
        )

        if (page.length < PAGE_SIZE) break
      }

      results.push({
        ...base,
        memberId: member.id,
        status: claims.length > 0 ? "Matched" : "No history",
        claims,
      })
    }

    return NextResponse.json({ results })

  } catch (error) {
    console.error("Bulk census error:", error)

    return NextResponse.json(
      { error: "Unable to process census records." },
      { status: 500 }
    )
  }
}